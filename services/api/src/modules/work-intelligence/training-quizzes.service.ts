import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type {
  SaveQuizDto,
  SubmitQuizAttemptDto,
} from './dto/training-quizzes.dto';
import { TrainingAssignmentsService } from './training-assignments.service';
import { gradeAttempt, isPassing, percentOf } from './training-quiz-grading';

/*
 * DP-MASTER WP-12.S5. Quizzes and assessments with attempt history.
 *
 * One quiz per course, authored with training.manage. The correct answers never leave the
 * server for anyone but an author; a taker receives the prompts and options, submits chosen
 * option ids and is graded here. A quiz that anyone has attempted is frozen (a different quiz
 * would make the history mean something else), so it is archived and replaced instead. While a
 * course has an active quiz its assignment cannot be submitted until an attempt has passed.
 * Every attempt is kept: who, when, how many points, and which questions were right.
 */
const AUDIT = {
  SAVED: 'TRAINING_QUIZ_SAVED',
  ARCHIVED: 'TRAINING_QUIZ_ARCHIVED',
  RESTORED: 'TRAINING_QUIZ_RESTORED',
  ATTEMPTED: 'TRAINING_QUIZ_ATTEMPTED',
} as const;

const QUIZ_SELECT = {
  id: true,
  courseId: true,
  title: true,
  passPercent: true,
  maxAttempts: true,
  isArchived: true,
  questions: {
    orderBy: { position: 'asc' as const },
    select: {
      id: true,
      position: true,
      prompt: true,
      points: true,
      allowMultiple: true,
      options: {
        orderBy: { position: 'asc' as const },
        select: { id: true, position: true, text: true, isCorrect: true },
      },
    },
  },
  _count: { select: { attempts: true } },
} satisfies Prisma.TrainingQuizSelect;
type QuizRow = Prisma.TrainingQuizGetPayload<{ select: typeof QUIZ_SELECT }>;

const presentForAuthor = (q: QuizRow) => ({
  id: q.id,
  courseId: q.courseId,
  title: q.title,
  passPercent: q.passPercent,
  maxAttempts: q.maxAttempts,
  isArchived: q.isArchived,
  attemptCount: q._count.attempts,
  questions: q.questions.map((x) => ({
    id: x.id,
    prompt: x.prompt,
    points: x.points,
    allowMultiple: x.allowMultiple,
    options: x.options.map((o) => ({
      id: o.id,
      text: o.text,
      isCorrect: o.isCorrect,
    })),
  })),
});

const presentAttempt = (a: {
  id: string;
  attemptNo: number;
  score: number;
  maxScore: number;
  percent: number;
  passed: boolean;
  submittedAt: Date;
  results: Prisma.JsonValue;
}) => ({
  id: a.id,
  attemptNo: a.attemptNo,
  score: a.score,
  maxScore: a.maxScore,
  percent: a.percent,
  passed: a.passed,
  submittedAt: a.submittedAt.toISOString(),
  // Which questions were right, never which options were correct.
  results: (
    (a.results as Array<{ questionId: string; correct: boolean }>) ?? []
  ).map((r) => ({ questionId: r.questionId, correct: r.correct })),
});

@Injectable()
export class TrainingQuizzesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly assignments: TrainingAssignmentsService,
  ) {}

  // ---- authoring ----------------------------------------------------------------------

  async forCourse(user: AuthenticatedUser, courseId: string) {
    await this.courseOrThrow(user, courseId);
    const quiz = await this.prisma.trainingQuiz.findFirst({
      where: { tenantId: user.tenantId, courseId },
      select: QUIZ_SELECT,
    });
    return { quiz: quiz ? presentForAuthor(quiz) : null };
  }

  private async courseOrThrow(user: AuthenticatedUser, courseId: string) {
    const course = await this.prisma.trainingCourse.findFirst({
      where: { id: courseId, tenantId: user.tenantId },
      select: { id: true },
    });
    if (!course) throw new NotFoundException('Course not found.');
  }

  async save(user: AuthenticatedUser, courseId: string, dto: SaveQuizDto) {
    await this.courseOrThrow(user, courseId);
    for (const [i, q] of dto.questions.entries()) {
      const correct = q.options.filter((o) => o.isCorrect).length;
      if (correct < 1 || correct === q.options.length) {
        throw new BadRequestException({
          code: 'TRAINING_QUIZ_INVALID',
          message: `Question ${i + 1} needs at least one correct and one incorrect option.`,
          fieldErrors: { questions: [`Question ${i + 1} is not gradable.`] },
        });
      }
    }
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.trainingQuiz.findFirst({
        where: { tenantId: user.tenantId, courseId },
        select: { id: true, _count: { select: { attempts: true } } },
      });
      if (existing && existing._count.attempts > 0) {
        throw new ConflictException({
          code: 'TRAINING_QUIZ_HAS_ATTEMPTS',
          message:
            'This quiz has been attempted and can no longer change. Archive it and create another.',
        });
      }
      const data = {
        title: dto.title,
        passPercent: dto.passPercent,
        maxAttempts: dto.maxAttempts ?? null,
      };
      let id: string;
      if (existing) {
        id = existing.id;
        await tx.trainingQuiz.updateMany({
          where: { id, tenantId: user.tenantId },
          data: { ...data, updatedById: user.userId },
        });
        await tx.trainingQuizOption.deleteMany({
          where: { tenantId: user.tenantId, question: { quizId: id } },
        });
        await tx.trainingQuizQuestion.deleteMany({
          where: { tenantId: user.tenantId, quizId: id },
        });
      } else {
        const made = await tx.trainingQuiz.create({
          data: {
            tenantId: user.tenantId,
            courseId,
            ...data,
            createdById: user.userId,
            updatedById: user.userId,
          },
          select: { id: true },
        });
        id = made.id;
      }
      for (const [qi, q] of dto.questions.entries()) {
        await tx.trainingQuizQuestion.create({
          data: {
            tenantId: user.tenantId,
            quizId: id,
            position: qi,
            prompt: q.prompt,
            points: q.points ?? 1,
            allowMultiple: q.options.filter((o) => o.isCorrect).length > 1,
            options: {
              create: q.options.map((o, oi) => ({
                tenantId: user.tenantId,
                position: oi,
                text: o.text,
                isCorrect: o.isCorrect,
              })),
            },
          },
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.SAVED,
          entityType: 'TrainingQuiz',
          entityId: id,
          beforeSnapshot: existing ? { exists: true } : null,
          afterSnapshot: {
            title: dto.title,
            passPercent: dto.passPercent,
            questions: dto.questions.length,
          },
        },
        tx,
      );
      const row = await tx.trainingQuiz.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: QUIZ_SELECT,
      });
      return { quiz: presentForAuthor(row) };
    });
  }

  async setArchived(user: AuthenticatedUser, id: string, archived: boolean) {
    const row = await this.prisma.trainingQuiz.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { id: true, isArchived: true, courseId: true },
    });
    if (!row) throw new NotFoundException('Quiz not found.');
    if (row.isArchived !== archived) {
      await this.prisma.$transaction(async (tx) => {
        await tx.trainingQuiz.updateMany({
          where: { id, tenantId: user.tenantId },
          data: { isArchived: archived, updatedById: user.userId },
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: archived ? AUDIT.ARCHIVED : AUDIT.RESTORED,
            entityType: 'TrainingQuiz',
            entityId: id,
            beforeSnapshot: { isArchived: row.isArchived },
            afterSnapshot: { isArchived: archived },
          },
          tx,
        );
      });
    }
    return this.forCourse(user, row.courseId);
  }

  // ---- taking -------------------------------------------------------------------------

  /** The quiz as a taker sees it: prompts and options, no correct flags, plus their standing. */
  async forAssignment(user: AuthenticatedUser, assignmentId: string) {
    const a = await this.assignments.ownAssignment(user, assignmentId);
    const quiz = await this.activeQuiz(user.tenantId, a.courseId);
    if (!quiz) return { quiz: null };
    const attempts = await this.attemptsOf(user.tenantId, a.id);
    return {
      quiz: {
        id: quiz.id,
        title: quiz.title,
        passPercent: quiz.passPercent,
        maxAttempts: quiz.maxAttempts,
        attemptsUsed: attempts.length,
        passed: attempts.some((x) => x.passed),
        bestPercent: attempts.reduce((m, x) => Math.max(m, x.percent), 0),
        questions: quiz.questions.map((q) => ({
          id: q.id,
          prompt: q.prompt,
          points: q.points,
          allowMultiple: q.allowMultiple,
          options: q.options.map((o) => ({ id: o.id, text: o.text })),
        })),
      },
    };
  }

  async submitAttempt(
    user: AuthenticatedUser,
    assignmentId: string,
    dto: SubmitQuizAttemptDto,
  ) {
    const a = await this.assignments.ownAssignment(user, assignmentId);
    if (a.status !== 'ASSIGNED' && a.status !== 'IN_PROGRESS') {
      throw new ConflictException({
        code: 'TRAINING_INVALID_STATE',
        message: 'This assignment is no longer open.',
      });
    }
    const quiz = await this.activeQuiz(user.tenantId, a.courseId);
    if (!quiz) throw new NotFoundException('This course has no quiz.');

    const seen = new Set<string>();
    for (const ans of dto.answers) {
      const q = quiz.questions.find((x) => x.id === ans.questionId);
      const valid =
        q &&
        !seen.has(ans.questionId) &&
        ans.optionIds.every((id) => q.options.some((o) => o.id === id)) &&
        new Set(ans.optionIds).size === ans.optionIds.length;
      if (!valid) {
        throw new BadRequestException({
          code: 'TRAINING_QUIZ_ANSWER_INVALID',
          message: 'An answer does not belong to this quiz.',
        });
      }
      seen.add(ans.questionId);
    }

    const { graded, score, maxScore } = gradeAttempt(
      quiz.questions.map((q) => ({
        id: q.id,
        points: q.points,
        options: q.options.map((o) => ({ id: o.id, isCorrect: o.isCorrect })),
      })),
      dto.answers,
    );
    const passed = isPassing(score, maxScore, quiz.passPercent);
    const percent = percentOf(score, maxScore);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const prior = await tx.trainingQuizAttempt.findMany({
          where: { tenantId: user.tenantId, assignmentId: a.id },
          select: { attemptNo: true, passed: true },
        });
        if (prior.some((x) => x.passed)) {
          throw new ConflictException({
            code: 'TRAINING_QUIZ_ALREADY_PASSED',
            message: 'You have already passed this quiz.',
          });
        }
        if (quiz.maxAttempts !== null && prior.length >= quiz.maxAttempts) {
          throw new ConflictException({
            code: 'TRAINING_QUIZ_ATTEMPTS_EXHAUSTED',
            message: 'No attempts are left on this quiz.',
          });
        }
        const attemptNo = prior.length + 1;
        const row = await tx.trainingQuizAttempt.create({
          data: {
            tenantId: user.tenantId,
            quizId: quiz.id,
            assignmentId: a.id,
            employeeId: a.employeeId,
            attemptNo,
            score,
            maxScore,
            percent,
            passed,
            results: graded as unknown as Prisma.InputJsonValue,
          },
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.ATTEMPTED,
            entityType: 'TrainingQuizAttempt',
            entityId: row.id,
            beforeSnapshot: null,
            afterSnapshot: { attemptNo, score, maxScore, percent, passed },
          },
          tx,
        );
        return {
          ...presentAttempt(row),
          attemptsLeft:
            quiz.maxAttempts === null ? null : quiz.maxAttempts - attemptNo,
        };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'TRAINING_QUIZ_ATTEMPT_RACE',
          message: 'Another attempt was recorded at the same time; reload.',
        });
      }
      throw error;
    }
  }

  /** Attempt history of an assignment: its employee, or an assigner whose reach includes them. */
  async history(user: AuthenticatedUser, assignmentId: string) {
    const a = await this.assignments.visibleAssignment(user, assignmentId);
    const attempts = await this.attemptsOf(user.tenantId, a.id);
    return { items: attempts.map(presentAttempt) };
  }

  private async attemptsOf(tenantId: string, assignmentId: string) {
    return this.prisma.trainingQuizAttempt.findMany({
      where: { tenantId, assignmentId },
      orderBy: { attemptNo: 'asc' },
      select: {
        id: true,
        attemptNo: true,
        score: true,
        maxScore: true,
        percent: true,
        passed: true,
        submittedAt: true,
        results: true,
      },
    });
  }

  private activeQuiz(tenantId: string, courseId: string) {
    return this.prisma.trainingQuiz.findFirst({
      where: { tenantId, courseId, isArchived: false },
      select: QUIZ_SELECT,
    });
  }
}
