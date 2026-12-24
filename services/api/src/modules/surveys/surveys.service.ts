import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  audienceClauses,
  normalizeAudiences,
} from '../announcements/announcement-rules';
import {
  audienceLabels,
  audienceTargetsExist,
  resolveCaller,
  resolveRecipients,
} from '../announcements/audience-resolver';
import { NotificationsService } from '../notifications/notifications.service';
import {
  buildWiredWorkflowEvent,
  workflowTransitionId,
} from '../workflows/workflow-registry';
import type {
  CreateSurveyDto,
  ListManageSurveysDto,
  RespondDto,
  SettingsDto,
  UpdateSurveyDto,
} from './survey.dto';
import {
  DEFAULT_MIN_RESPONDENTS,
  RESPONSE_CAP,
  buildResults,
  canRemind,
  checkAnswers,
  effectiveThreshold,
  questionsProblem,
  statementFor,
  type AnswerMap,
  type Anonymity,
  type QuestionDef,
  type QuestionInput,
} from './survey-rules';

/*
 * DP-MASTER WP-13.S8. Surveys and pulse checks with anonymity thresholds. The promises, and their
 * limits, are written out in survey-rules.ts; the short version: in an ANONYMOUS survey an answer set
 * carries no user id and no timestamp and "once per person" is a separate participation row with no
 * reference to any answer; in a CONFIDENTIAL one answers are stored with their owner who alone can read
 * them back; in both, nobody (HR and managers included) can fetch an individual's answers, results
 * exist only after the survey is closed, and every number covers at least the minimum respondent count.
 */
type WiredEvent = ReturnType<typeof buildWiredWorkflowEvent>;

const AUDIT = {
  CREATED: 'SURVEY_CREATED',
  UPDATED: 'SURVEY_UPDATED',
  OPENED: 'SURVEY_OPENED',
  CLOSED: 'SURVEY_CLOSED',
  REMINDED: 'SURVEY_REMINDED',
  RESPONDED: 'SURVEY_RESPONDED',
  SETTINGS: 'SURVEY_SETTINGS_CHANGED',
} as const;

type AudienceRow = Prisma.SurveyAudienceGetPayload<{
  select: { type: true; targetId: true };
}>;

const SELECT = {
  id: true,
  title: true,
  description: true,
  kind: true,
  status: true,
  anonymity: true,
  collectDepartment: true,
  minRespondents: true,
  openedAt: true,
  closedAt: true,
  lastRemindedAt: true,
  createdAt: true,
  updatedAt: true,
  audiences: { select: { type: true, targetId: true } },
  questions: {
    select: {
      id: true,
      position: true,
      prompt: true,
      type: true,
      required: true,
      options: true,
    },
    orderBy: { position: 'asc' },
  },
} satisfies Prisma.SurveySelect;
type Row = Prisma.SurveyGetPayload<{ select: typeof SELECT }>;

const optionsOf = (value: Prisma.JsonValue | null): string[] | null =>
  Array.isArray(value) ? value.map(String) : null;

const defsOf = (row: Row): QuestionDef[] =>
  row.questions.map((q) => ({
    id: q.id,
    position: q.position,
    prompt: q.prompt,
    type: q.type,
    required: q.required,
    options: optionsOf(q.options),
  }));

@Injectable()
export class SurveysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private notFound() {
    return new NotFoundException({
      code: 'SURVEY_NOT_FOUND',
      message: 'Survey not found.',
    });
  }

  private conflict(message: string) {
    return new ConflictException({ code: 'SURVEY_STATE_CONFLICT', message });
  }

  /* ----------------------------- settings ----------------------------- */

  private async tenantMinimum(tenantId: string) {
    const row = await this.prisma.surveySettings.findFirst({
      where: { tenantId },
      select: { minRespondents: true },
    });
    return row?.minRespondents ?? DEFAULT_MIN_RESPONDENTS;
  }

  async getSettings(user: AuthenticatedUser) {
    return { minRespondents: await this.tenantMinimum(user.tenantId) };
  }

  async saveSettings(user: AuthenticatedUser, dto: SettingsDto) {
    const before = await this.tenantMinimum(user.tenantId);
    await this.prisma.$transaction(async (tx) => {
      await tx.surveySettings.upsert({
        where: { tenantId: user.tenantId },
        create: {
          tenantId: user.tenantId,
          minRespondents: dto.minRespondents,
          updatedById: user.userId,
        },
        update: {
          minRespondents: dto.minRespondents,
          updatedById: user.userId,
        },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.SETTINGS,
          entityType: 'SurveySettings',
          entityId: user.tenantId,
          beforeSnapshot: { minRespondents: before },
          afterSnapshot: { minRespondents: dto.minRespondents },
        },
        tx,
      );
    });
    return this.getSettings(user);
  }

  /* ------------------------------ shaping ----------------------------- */

  private async counts(row: Row, tenantId: string) {
    const [invited, participated] = await Promise.all([
      resolveRecipients(this.prisma, tenantId, row.audiences),
      this.prisma.surveyParticipation.count({
        where: { tenantId, surveyId: row.id },
      }),
    ]);
    return { invited: invited.length, participated };
  }

  private async shapeManage(
    user: AuthenticatedUser,
    row: Row,
    detail: boolean,
  ) {
    const threshold = effectiveThreshold(
      row.minRespondents,
      await this.tenantMinimum(user.tenantId),
    );
    const counts = await this.counts(row, user.tenantId);
    const hideParticipation =
      row.status === 'CLOSED' && counts.participated < threshold;
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      kind: row.kind,
      status: row.status,
      anonymity: row.anonymity,
      collectDepartment: row.collectDepartment,
      threshold,
      statement: statementFor(row.anonymity, threshold),
      openedAt: row.openedAt,
      closedAt: row.closedAt,
      lastRemindedAt: row.lastRemindedAt,
      updatedAt: row.updatedAt,
      invited: counts.invited,
      participated: hideParticipation ? null : counts.participated,
      belowThreshold: hideParticipation,
      audiences: await audienceLabels(
        this.prisma,
        user.tenantId,
        row.audiences,
      ),
      ...(detail
        ? {
            questions: row.questions.map((q) => ({
              id: q.id,
              position: q.position,
              prompt: q.prompt,
              type: q.type,
              required: q.required,
              options: optionsOf(q.options),
            })),
          }
        : { questionCount: row.questions.length }),
    };
  }

  async manageList(user: AuthenticatedUser, q: ListManageSurveysDto) {
    const rows = await this.prisma.survey.findMany({
      where: {
        tenantId: user.tenantId,
        ...(q.status ? { status: q.status } : {}),
      },
      select: SELECT,
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    return {
      items: await Promise.all(
        rows.map((r) => this.shapeManage(user, r, false)),
      ),
    };
  }

  async manageGet(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.survey.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!row) throw this.notFound();
    return this.shapeManage(user, row, true);
  }

  async audienceOptions(user: AuthenticatedUser) {
    const [departments, teams, roles] = await Promise.all([
      this.prisma.department.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.team.findMany({
        where: { tenantId: user.tenantId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.role.findMany({
        where: { tenantId: user.tenantId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 200,
      }),
    ]);
    return { departments, teams, roles };
  }

  /* ---------------------------- respondents --------------------------- */

  private async visibleToCaller(user: AuthenticatedUser) {
    const caller = await resolveCaller(this.prisma, user);
    return {
      caller,
      where: {
        tenantId: user.tenantId,
        status: 'OPEN',
        audiences: { some: { OR: audienceClauses(caller) } },
      } satisfies Prisma.SurveyWhereInput,
    };
  }

  private async respondentView(user: AuthenticatedUser, row: Row) {
    const threshold = effectiveThreshold(
      row.minRespondents,
      await this.tenantMinimum(user.tenantId),
    );
    const taken = await this.prisma.surveyParticipation.findFirst({
      where: { tenantId: user.tenantId, surveyId: row.id, userId: user.userId },
      select: { id: true },
    });
    let myAnswers: AnswerMap | null = null;
    if (taken && row.anonymity === 'CONFIDENTIAL') {
      const mine = await this.prisma.surveyResponse.findFirst({
        where: {
          tenantId: user.tenantId,
          surveyId: row.id,
          respondentUserId: user.userId,
        },
        select: { answers: true },
      });
      myAnswers = (mine?.answers as AnswerMap | undefined) ?? null;
    }
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      kind: row.kind,
      anonymity: row.anonymity,
      collectDepartment: row.collectDepartment,
      statement: statementFor(row.anonymity, threshold),
      responded: Boolean(taken),
      myAnswers,
      questions: defsOf(row).map((q) => ({
        id: q.id,
        position: q.position,
        prompt: q.prompt,
        type: q.type,
        required: q.required,
        options: q.options,
      })),
    };
  }

  /** The open surveys addressed to the caller and whether they have already taken part. */
  async mine(user: AuthenticatedUser) {
    const { where } = await this.visibleToCaller(user);
    const rows = await this.prisma.survey.findMany({
      where,
      select: SELECT,
      orderBy: { openedAt: 'desc' },
      take: 50,
    });
    const taken = await this.prisma.surveyParticipation.findMany({
      where: {
        tenantId: user.tenantId,
        userId: user.userId,
        surveyId: { in: rows.map((r) => r.id) },
      },
      select: { surveyId: true },
    });
    const done = new Set(taken.map((t) => t.surveyId));
    return {
      items: rows.map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description,
        kind: r.kind,
        anonymity: r.anonymity,
        questionCount: r.questions.length,
        openedAt: r.openedAt,
        responded: done.has(r.id),
      })),
    };
  }

  async get(user: AuthenticatedUser, id: string) {
    const { where } = await this.visibleToCaller(user);
    const row = await this.prisma.survey.findFirst({
      where: { id, ...where },
      select: SELECT,
    });
    if (!row) throw this.notFound();
    return this.respondentView(user, row);
  }

  async respond(user: AuthenticatedUser, id: string, dto: RespondDto) {
    const { caller, where } = await this.visibleToCaller(user);
    const row = await this.prisma.survey.findFirst({
      where: { id, ...where },
      select: SELECT,
    });
    if (!row) throw this.notFound();
    const checked = checkAnswers(defsOf(row), dto.answers);
    if (!checked.ok) {
      throw new BadRequestException({
        code: 'SURVEY_ANSWERS_INVALID',
        message: checked.message,
      });
    }
    await this.prisma.$transaction(async (tx) => {
      // The participation row is the once-per-person guard. It names the person and the survey and
      // nothing else, in day granularity, and never the response written below.
      const first = await tx.surveyParticipation.createMany({
        data: [
          {
            tenantId: user.tenantId,
            surveyId: id,
            userId: user.userId,
            participatedOn: new Date(new Date().toISOString().slice(0, 10)),
          },
        ],
        skipDuplicates: true,
      });
      if (first.count !== 1) {
        throw new ConflictException({
          code: 'SURVEY_ALREADY_RESPONDED',
          message: 'You have already answered this survey.',
        });
      }
      await tx.surveyResponse.create({
        data: {
          tenantId: user.tenantId,
          surveyId: id,
          respondentUserId:
            row.anonymity === 'CONFIDENTIAL' ? user.userId : null,
          departmentId: row.collectDepartment ? caller.departmentId : null,
          answers: checked.answers,
        },
        select: { id: true },
      });
      // Deliberately without the answers or the response id: it records that this person took part.
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.RESPONDED,
          entityType: 'Survey',
          entityId: id,
          beforeSnapshot: null,
          afterSnapshot: { responded: true },
        },
        tx,
      );
    });
    return { id, responded: true };
  }

  /* ------------------------------ authoring --------------------------- */

  private async checkAudiences(
    tenantId: string,
    audiences: ReturnType<typeof normalizeAudiences>,
  ) {
    if (!(await audienceTargetsExist(this.prisma, tenantId, audiences))) {
      throw new BadRequestException({
        code: 'SURVEY_AUDIENCE_TARGET_INVALID',
        message:
          'A department, team or role in the audience is missing or does not exist.',
      });
    }
  }

  private checkQuestions(
    questions: ReadonlyArray<QuestionInput>,
    kind: 'SURVEY' | 'PULSE',
  ) {
    const problem = questionsProblem(questions, kind);
    if (problem) {
      throw new BadRequestException({
        code: 'SURVEY_QUESTIONS_INVALID',
        message: problem,
      });
    }
  }

  private questionRows(
    tenantId: string,
    surveyId: string,
    questions: ReadonlyArray<QuestionInput>,
  ) {
    return questions.map((q, i) => ({
      tenantId,
      surveyId,
      position: i + 1,
      prompt: q.prompt.trim(),
      type: q.type,
      required: q.required ?? false,
      options:
        q.type === 'CHOICE'
          ? (q.options ?? []).map((o) => o.trim())
          : undefined,
    }));
  }

  async create(user: AuthenticatedUser, dto: CreateSurveyDto) {
    const audiences = normalizeAudiences(dto.audiences);
    await this.checkAudiences(user.tenantId, audiences);
    this.checkQuestions(dto.questions, dto.kind);
    const id = await this.prisma.$transaction(async (tx) => {
      const row = await tx.survey.create({
        data: {
          tenantId: user.tenantId,
          title: dto.title,
          description: dto.description || null,
          kind: dto.kind,
          anonymity: dto.anonymity,
          collectDepartment: dto.collectDepartment ?? false,
          createdById: user.userId,
          audiences: {
            create: audiences.map((a) => ({ tenantId: user.tenantId, ...a })),
          },
        },
        select: { id: true },
      });
      await tx.surveyQuestion.createMany({
        data: this.questionRows(user.tenantId, row.id, dto.questions),
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CREATED,
          entityType: 'Survey',
          entityId: row.id,
          beforeSnapshot: null,
          afterSnapshot: {
            title: dto.title,
            kind: dto.kind,
            anonymity: dto.anonymity,
            questions: dto.questions.length,
            audiences,
          },
        },
        tx,
      );
      return row.id;
    });
    return this.manageGet(user, id);
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateSurveyDto) {
    const existing = await this.prisma.survey.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!existing) throw this.notFound();
    if (existing.status !== 'DRAFT') {
      throw this.conflict('Only a draft can be changed.');
    }
    const audiences = dto.audiences ? normalizeAudiences(dto.audiences) : null;
    if (audiences) await this.checkAudiences(user.tenantId, audiences);
    const kind = dto.kind ?? existing.kind;
    const questions = dto.questions ?? null;
    if (questions) this.checkQuestions(questions, kind);
    else if (dto.kind) this.checkQuestions(defsOf(existing), kind);
    await this.prisma.$transaction(async (tx) => {
      const guard = await tx.survey.updateMany({
        where: { id, tenantId: user.tenantId, status: 'DRAFT' },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description || null }
            : {}),
          ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
          ...(dto.anonymity !== undefined ? { anonymity: dto.anonymity } : {}),
          ...(dto.collectDepartment !== undefined
            ? { collectDepartment: dto.collectDepartment }
            : {}),
          updatedById: user.userId,
        },
      });
      if (guard.count !== 1)
        throw this.conflict('Only a draft can be changed.');
      if (audiences) {
        await tx.surveyAudience.deleteMany({
          where: { tenantId: user.tenantId, surveyId: id },
        });
        await tx.surveyAudience.createMany({
          data: audiences.map((a) => ({
            tenantId: user.tenantId,
            surveyId: id,
            ...a,
          })),
        });
      }
      if (questions) {
        await tx.surveyQuestion.deleteMany({
          where: { tenantId: user.tenantId, surveyId: id },
        });
        await tx.surveyQuestion.createMany({
          data: this.questionRows(user.tenantId, id, questions),
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'Survey',
          entityId: id,
          beforeSnapshot: {
            title: existing.title,
            anonymity: existing.anonymity,
            questions: existing.questions.length,
          },
          afterSnapshot: {
            title: dto.title ?? existing.title,
            anonymity: dto.anonymity ?? existing.anonymity,
            questions: questions?.length ?? existing.questions.length,
          },
        },
        tx,
      );
    });
    return this.manageGet(user, id);
  }

  /* ----------------------------- life cycle --------------------------- */

  private eventFor(
    kind: 'OPENED' | 'REMINDER',
    tenantId: string,
    actorUserId: string,
    survey: { id: string; title: string },
    recipients: string[],
    discriminator: string | number,
  ): WiredEvent | null {
    if (!recipients.length) return null;
    return buildWiredWorkflowEvent(
      kind === 'OPENED' ? 'SURVEY_OPENED' : 'SURVEY_REMINDER',
      {
        tenantId,
        actorUserId,
        relatedEntityId: survey.id,
        transitionId: workflowTransitionId(
          kind === 'OPENED' ? 'open' : 'remind',
          `${survey.id}:${discriminator}`,
        ),
        metadata: {
          recipientUserIds: recipients,
          message:
            kind === 'OPENED'
              ? `A survey is open: ${survey.title}`
              : `Reminder: please answer ${survey.title}`,
          targetUrl: '/surveys',
        },
      },
    );
  }

  async open(user: AuthenticatedUser, id: string) {
    const existing = await this.prisma.survey.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!existing) throw this.notFound();
    if (existing.status !== 'DRAFT') {
      throw this.conflict('Only a draft can be opened.');
    }
    this.checkQuestions(defsOf(existing), existing.kind);
    const snapshot = await this.tenantMinimum(user.tenantId);
    const recipients = await resolveRecipients(
      this.prisma,
      user.tenantId,
      existing.audiences,
    );
    const now = new Date();
    const event = this.eventFor(
      'OPENED',
      user.tenantId,
      user.userId,
      existing,
      recipients,
      1,
    );
    let enqueued = false;
    await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.survey.updateMany({
        where: { id, tenantId: user.tenantId, status: 'DRAFT' },
        data: {
          status: 'OPEN',
          openedAt: now,
          minRespondents: snapshot,
          updatedById: user.userId,
        },
      });
      if (flipped.count !== 1)
        throw this.conflict('Only a draft can be opened.');
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.OPENED,
          entityType: 'Survey',
          entityId: id,
          beforeSnapshot: { status: 'DRAFT' },
          afterSnapshot: {
            status: 'OPEN',
            minRespondents: snapshot,
            invited: recipients.length,
          },
        },
        tx,
      );
      if (event) {
        enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
          tx,
          event,
        );
      }
    });
    if (event) {
      await this.notifications.emit({ ...event, workflowEnqueued: enqueued });
    }
    return this.manageGet(user, id);
  }

  async close(user: AuthenticatedUser, id: string) {
    const existing = await this.prisma.survey.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { id: true, status: true },
    });
    if (!existing) throw this.notFound();
    if (existing.status !== 'OPEN') {
      throw this.conflict('Only an open survey can be closed.');
    }
    await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.survey.updateMany({
        where: { id, tenantId: user.tenantId, status: 'OPEN' },
        data: {
          status: 'CLOSED',
          closedAt: new Date(),
          updatedById: user.userId,
        },
      });
      if (flipped.count !== 1) {
        throw this.conflict('Only an open survey can be closed.');
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CLOSED,
          entityType: 'Survey',
          entityId: id,
          beforeSnapshot: { status: 'OPEN' },
          afterSnapshot: { status: 'CLOSED' },
        },
        tx,
      );
    });
    return this.manageGet(user, id);
  }

  /** Remind the invited people who have not taken part. HR gets a count, never the names. */
  async remind(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.survey.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!row) throw this.notFound();
    if (row.status !== 'OPEN') {
      throw this.conflict('Only an open survey can be reminded.');
    }
    const [recipients, taken] = await Promise.all([
      resolveRecipients(this.prisma, user.tenantId, row.audiences),
      this.prisma.surveyParticipation.findMany({
        where: { tenantId: user.tenantId, surveyId: id },
        select: { userId: true },
      }),
    ]);
    const done = new Set(taken.map((t) => t.userId));
    const pending = recipients.filter((u) => !done.has(u));
    const now = new Date();
    if (!canRemind(row.lastRemindedAt, now)) {
      throw this.tooSoon();
    }
    const event = this.eventFor(
      'REMINDER',
      user.tenantId,
      user.userId,
      row,
      pending,
      now.getTime(),
    );
    let enqueued = false;
    await this.prisma.$transaction(async (tx) => {
      // The claim is the throttle: two reminders racing cannot both pass it.
      const claimed = await tx.survey.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: 'OPEN',
          lastRemindedAt: row.lastRemindedAt,
        },
        data: { lastRemindedAt: now },
      });
      if (claimed.count !== 1) throw this.tooSoon();
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REMINDED,
          entityType: 'Survey',
          entityId: id,
          beforeSnapshot: null,
          afterSnapshot: { reminded: pending.length },
        },
        tx,
      );
      if (event) {
        enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
          tx,
          event,
        );
      }
    });
    if (event) {
      await this.notifications.emit({ ...event, workflowEnqueued: enqueued });
    }
    return { id, reminded: pending.length };
  }

  private tooSoon() {
    return new HttpException(
      {
        code: 'SURVEY_REMINDER_TOO_SOON',
        message: 'A reminder was already sent in the last day.',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /* ------------------------------ results ----------------------------- */

  async results(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.survey.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!row) throw this.notFound();
    if (row.status !== 'CLOSED') {
      throw this.conflict(
        'Results are released when the survey is closed, not while answers are still coming in.',
      );
    }
    const threshold = effectiveThreshold(
      row.minRespondents,
      await this.tenantMinimum(user.tenantId),
    );
    // Only the answers and the department cut are read: the respondent id is never selected.
    const responses = await this.prisma.surveyResponse.findMany({
      where: { tenantId: user.tenantId, surveyId: id },
      select: { departmentId: true, answers: true },
      take: RESPONSE_CAP,
    });
    const head = {
      id: row.id,
      title: row.title,
      kind: row.kind,
      anonymity: row.anonymity,
      collectDepartment: row.collectDepartment,
      threshold,
      statement: statementFor(row.anonymity, threshold),
    };
    if (responses.length < threshold) {
      return { ...head, released: false, respondents: null, questions: [] };
    }
    const departmentIds = [
      ...new Set(
        responses.map((r) => r.departmentId).filter((d): d is string => !!d),
      ),
    ];
    const departments = await this.prisma.department.findMany({
      where: { tenantId: user.tenantId, id: { in: departmentIds } },
      select: { id: true, name: true },
    });
    return {
      ...head,
      released: true,
      respondents: responses.length,
      questions: buildResults({
        questions: defsOf(row),
        responses: responses.map((r) => ({
          departmentId: r.departmentId,
          answers: r.answers as AnswerMap,
        })),
        threshold,
        collectDepartment: row.collectDepartment,
        departmentNames: new Map(departments.map((d) => [d.id, d.name])),
      }),
    };
  }
}

export type { Anonymity, AudienceRow };
