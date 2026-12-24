import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SecurityPrivilege } from '@prisma/client';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type {
  AssignTrainingDto,
  CompleteContentDto,
  ListTrainingAssignmentsDto,
  RejectTrainingDto,
  SubmitTrainingDto,
} from './dto/training-assignments.dto';
import {
  fromDateColumn,
  isOverdue,
  isRealDay,
  startsAtFor,
  toDateColumn,
} from './training-dates';
import { zoneDayKey } from './work-zone';
import { WorkZoneService } from './work-zone.service';

/*
 * DP-MASTER WP-12.S4. Training assignments. An assignment pins the course version that was
 * published when it was made, so a later revision never changes what a person was asked to do.
 *
 * Who may do what:
 *  - the employee acts only on their own assignment (start, mark content done, submit); anyone
 *    else answers as a missing record;
 *  - training.assign reaches assignments of people inside the caller's employee write scope;
 *  - a completion that needs approval is decided by someone other than the employee, and only
 *    an approved work-time completion reaches the contribution ledger, exactly once.
 * Progress is self-reported: nothing records how long or how often content was opened.
 */
const AUDIT = {
  ASSIGNED: 'TRAINING_ASSIGNED',
  STARTED: 'TRAINING_STARTED',
  PROGRESS: 'TRAINING_CONTENT_COMPLETED',
  SUBMITTED: 'TRAINING_SUBMITTED',
  APPROVED: 'TRAINING_APPROVED',
  REJECTED: 'TRAINING_REJECTED',
  CANCELLED: 'TRAINING_CANCELLED',
} as const;

export const TRAINING_ASSIGN_KEY = 'training.assign';
export const canAssignTraining = (user: AuthenticatedUser) =>
  user.permissionKeys.includes(TRAINING_ASSIGN_KEY);

const OPEN = ['ASSIGNED', 'IN_PROGRESS', 'SUBMITTED'] as const;

export const ASSIGNMENT_SELECT = {
  id: true,
  courseId: true,
  versionId: true,
  employeeId: true,
  status: true,
  source: true,
  isMandatory: true,
  countsAsWorkTime: true,
  requiresApproval: true,
  dueOn: true,
  startedAt: true,
  submittedAt: true,
  evidenceNote: true,
  evidenceDocumentId: true,
  claimedMinutes: true,
  decidedById: true,
  decidedAt: true,
  rejectionReason: true,
  completedAt: true,
  cancelledAt: true,
  contributionEntryId: true,
  assignedById: true,
  createdAt: true,
  course: { select: { key: true } },
  version: {
    select: {
      versionNumber: true,
      title: true,
      durationMinutes: true,
      content: {
        select: {
          id: true,
          position: true,
          kind: true,
          title: true,
          url: true,
        },
        orderBy: { position: 'asc' as const },
      },
    },
  },
  employee: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      userId: true,
    },
  },
  progress: { select: { contentItemId: true, completedAt: true } },
} satisfies Prisma.TrainingAssignmentSelect;
type Row = Prisma.TrainingAssignmentGetPayload<{
  select: typeof ASSIGNMENT_SELECT;
}>;

function present(row: Row, todayLabel: string) {
  const due = fromDateColumn(row.dueOn);
  const open = (OPEN as readonly string[]).includes(row.status);
  return {
    id: row.id,
    courseId: row.courseId,
    courseKey: row.course.key,
    versionId: row.versionId,
    versionNumber: row.version.versionNumber,
    title: row.version.title,
    durationMinutes: row.version.durationMinutes,
    employeeId: row.employeeId,
    employeeName: `${row.employee.firstName} ${row.employee.lastName}`.trim(),
    status: row.status,
    source: row.source,
    isMandatory: row.isMandatory,
    countsAsWorkTime: row.countsAsWorkTime,
    requiresApproval: row.requiresApproval,
    dueOn: due,
    overdue: open && row.status !== 'SUBMITTED' && isOverdue(due, todayLabel),
    startedAt: row.startedAt?.toISOString() ?? null,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    evidenceNote: row.evidenceNote,
    evidenceDocumentId: row.evidenceDocumentId,
    claimedMinutes: row.claimedMinutes,
    rejectionReason: row.rejectionReason,
    contributionEntryId: row.contributionEntryId,
    content: row.version.content.map((c) => ({
      ...c,
      done: row.progress.some((p) => p.contentItemId === c.id),
    })),
  };
}

@Injectable()
export class TrainingAssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly zones: WorkZoneService,
  ) {}

  private async today(tenantId: string) {
    return zoneDayKey(Date.now(), await this.zones.tenantZone(tenantId));
  }

  private async ownEmployee(user: AuthenticatedUser) {
    return this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
  }

  /** Employees the caller may assign training to or review: the write scope, tenant-bound. */
  private reachWhere(user: AuthenticatedUser): Prisma.EmployeeWhereInput {
    const scope = employeeScopeWhere(user, SecurityPrivilege.WRITE);
    if (scope === null) throw new ForbiddenException('No reach.');
    return { AND: [{ tenantId: user.tenantId, isDeleted: false }, scope] };
  }

  async mine(user: AuthenticatedUser, query: ListTrainingAssignmentsDto) {
    const own = await this.ownEmployee(user);
    return this.page(
      user,
      {
        employeeId: own?.id ?? '00000000-0000-0000-0000-000000000000',
        tenantId: user.tenantId,
      },
      query,
    );
  }

  async list(user: AuthenticatedUser, query: ListTrainingAssignmentsDto) {
    const reach = this.reachWhere(user);
    return this.page(
      user,
      {
        tenantId: user.tenantId,
        employee: reach,
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      },
      query,
    );
  }

  private async page(
    user: AuthenticatedUser,
    base: Prisma.TrainingAssignmentWhereInput,
    query: ListTrainingAssignmentsDto,
  ) {
    const today = await this.today(user.tenantId);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.TrainingAssignmentWhereInput = {
      ...base,
      ...(query.status ? { status: query.status } : {}),
      ...(query.courseId ? { courseId: query.courseId } : {}),
      ...(query.mandatory !== undefined
        ? { isMandatory: query.mandatory }
        : {}),
      ...(query.overdue
        ? {
            status: { in: ['ASSIGNED', 'IN_PROGRESS'] },
            dueOn: { lt: toDateColumn(today) },
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.trainingAssignment.count({ where }),
      this.prisma.trainingAssignment.findMany({
        where,
        select: ASSIGNMENT_SELECT,
        orderBy: [
          { dueOn: { sort: 'asc', nulls: 'last' } },
          { createdAt: 'desc' },
          { id: 'asc' },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => present(r, today)),
      total,
      page,
      pageSize,
    };
  }

  async get(user: AuthenticatedUser, id: string) {
    const row = await this.visible(user, id);
    return present(row, await this.today(user.tenantId));
  }

  /** Own assignment, or one inside the reach of someone holding training.assign. */
  private async visible(user: AuthenticatedUser, id: string): Promise<Row> {
    const base = { id, tenantId: user.tenantId };
    const orClauses: Prisma.TrainingAssignmentWhereInput[] = [
      { employee: { userId: user.userId } },
    ];
    if (canAssignTraining(user)) {
      // Never an empty `{}` relation filter (a tenant-wide scope): spell the tenant out.
      const scope = employeeScopeWhere(user, SecurityPrivilege.WRITE);
      if (scope) {
        orClauses.push({
          employee: {
            AND: [{ tenantId: user.tenantId, isDeleted: false }, scope],
          },
        });
      }
    }
    const row = await this.prisma.trainingAssignment.findFirst({
      where: { ...base, OR: orClauses },
      select: ASSIGNMENT_SELECT,
    });
    if (!row) throw new NotFoundException('Assignment not found.');
    return row;
  }

  /** The caller's own assignment, minimally: for the quiz service, which acts per assignment. */
  async ownAssignment(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.trainingAssignment.findFirst({
      where: { id, tenantId: user.tenantId, employee: { userId: user.userId } },
      select: { id: true, courseId: true, employeeId: true, status: true },
    });
    if (!row) throw new NotFoundException('Assignment not found.');
    return row;
  }

  /** An assignment the caller may see (their own, or inside an assigner's reach), minimally. */
  async visibleAssignment(user: AuthenticatedUser, id: string) {
    const row = await this.visible(user, id);
    return { id: row.id, courseId: row.courseId, employeeId: row.employeeId };
  }

  private async ownOrNotFound(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.trainingAssignment.findFirst({
      where: { id, tenantId: user.tenantId, employee: { userId: user.userId } },
      select: ASSIGNMENT_SELECT,
    });
    if (!row) throw new NotFoundException('Assignment not found.');
    return row;
  }

  async assign(user: AuthenticatedUser, dto: AssignTrainingDto) {
    const reach = this.reachWhere(user);
    const course = await this.prisma.trainingCourse.findFirst({
      where: { id: dto.courseId, tenantId: user.tenantId, isArchived: false },
      select: { id: true, publishedVersionId: true },
    });
    if (!course) throw new NotFoundException('Course not found.');
    if (!course.publishedVersionId) {
      throw new BadRequestException({
        code: 'TRAINING_NOT_PUBLISHED',
        message: 'The course has no published version to assign.',
      });
    }
    if (dto.dueOn && !isRealDay(dto.dueOn)) {
      throw new BadRequestException({
        code: 'TRAINING_INVALID_DATE',
        message: 'The due date is not a calendar date.',
        fieldErrors: { dueOn: ['Not a calendar date.'] },
      });
    }
    const ids = [...new Set(dto.employeeIds)];
    const employees = await this.prisma.employee.findMany({
      where: { AND: [{ id: { in: ids } }, reach] },
      select: { id: true },
    });
    // Anyone outside reach answers exactly as a missing employee: no probing of the tenant.
    if (employees.length !== ids.length) {
      throw new NotFoundException('Employee not found.');
    }
    const countsAsWorkTime = dto.countsAsWorkTime ?? false;
    const out: {
      employeeId: string;
      assignmentId: string | null;
      skipped?: string;
    }[] = [];
    for (const employeeId of ids) {
      const result = await this.createOne(user, {
        employeeId,
        courseId: course.id,
        versionId: course.publishedVersionId,
        dueOn: dto.dueOn ?? null,
        isMandatory: dto.isMandatory ?? false,
        countsAsWorkTime,
        // Work time is never self-verified: it always needs another person's approval.
        requiresApproval: (dto.requiresApproval ?? false) || countsAsWorkTime,
        source: 'MANUAL',
        ruleId: null,
        assignedById: user.userId,
      });
      out.push(result);
    }
    return { results: out };
  }

  /** Shared with the rule sweep. One open assignment per person and course. */
  async createOne(
    actor: { tenantId: string; userId: string | null },
    input: {
      employeeId: string;
      courseId: string;
      versionId: string;
      dueOn: string | null;
      isMandatory: boolean;
      countsAsWorkTime: boolean;
      requiresApproval: boolean;
      source: 'MANUAL' | 'RULE';
      ruleId: string | null;
      assignedById: string | null;
    },
  ): Promise<{
    employeeId: string;
    assignmentId: string | null;
    skipped?: string;
  }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const open = await tx.trainingAssignment.findFirst({
          where: {
            tenantId: actor.tenantId,
            employeeId: input.employeeId,
            courseId: input.courseId,
            status: { in: [...OPEN] },
          },
          select: { id: true },
        });
        if (open) {
          return {
            employeeId: input.employeeId,
            assignmentId: open.id,
            skipped: 'ALREADY_ASSIGNED',
          };
        }
        const created = await tx.trainingAssignment.create({
          data: {
            tenantId: actor.tenantId,
            courseId: input.courseId,
            versionId: input.versionId,
            employeeId: input.employeeId,
            source: input.source,
            ruleId: input.ruleId,
            isMandatory: input.isMandatory,
            countsAsWorkTime: input.countsAsWorkTime,
            requiresApproval: input.requiresApproval,
            dueOn: input.dueOn ? toDateColumn(input.dueOn) : null,
            assignedById: input.assignedById,
          },
          select: { id: true, status: true, dueOn: true, versionId: true },
        });
        await this.audit.log(
          {
            tenantId: actor.tenantId,
            actorUserId: actor.userId ?? undefined,
            action: AUDIT.ASSIGNED,
            entityType: 'TrainingAssignment',
            entityId: created.id,
            afterSnapshot: {
              ...created,
              employeeId: input.employeeId,
              courseId: input.courseId,
              source: input.source,
            },
          },
          tx,
        );
        return { employeeId: input.employeeId, assignmentId: created.id };
      });
    } catch (error) {
      // A rule's unique (rule, employee) pair or a racing assignment: already done.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return {
          employeeId: input.employeeId,
          assignmentId: null,
          skipped: 'ALREADY_ASSIGNED',
        };
      }
      throw error;
    }
  }

  async start(user: AuthenticatedUser, id: string) {
    const row = await this.ownOrNotFound(user, id);
    if (row.status !== 'ASSIGNED') {
      throw new ConflictException({
        code: 'TRAINING_INVALID_STATE',
        message: 'Only an assigned course can be started.',
      });
    }
    return this.transition(user, row, 'ASSIGNED', AUDIT.STARTED, {
      status: 'IN_PROGRESS',
      startedAt: new Date(),
    });
  }

  async completeContent(
    user: AuthenticatedUser,
    id: string,
    dto: CompleteContentDto,
  ) {
    const row = await this.ownOrNotFound(user, id);
    if (row.status !== 'ASSIGNED' && row.status !== 'IN_PROGRESS') {
      throw new ConflictException({
        code: 'TRAINING_INVALID_STATE',
        message: 'This assignment is no longer open.',
      });
    }
    if (!row.version.content.some((c) => c.id === dto.contentItemId)) {
      throw new BadRequestException({
        code: 'TRAINING_CONTENT_NOT_IN_COURSE',
        message: 'That item is not part of this course version.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.trainingProgress.upsert({
        where: {
          assignmentId_contentItemId: {
            assignmentId: id,
            contentItemId: dto.contentItemId,
          },
        },
        create: {
          tenantId: user.tenantId,
          assignmentId: id,
          contentItemId: dto.contentItemId,
        },
        update: {},
      });
      if (row.status === 'ASSIGNED') {
        await tx.trainingAssignment.updateMany({
          where: { id, tenantId: user.tenantId, status: 'ASSIGNED' },
          data: { status: 'IN_PROGRESS', startedAt: new Date() },
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.PROGRESS,
          entityType: 'TrainingAssignment',
          entityId: id,
          afterSnapshot: { contentItemId: dto.contentItemId },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async submit(user: AuthenticatedUser, id: string, dto: SubmitTrainingDto) {
    const row = await this.ownOrNotFound(user, id);
    if (row.status !== 'ASSIGNED' && row.status !== 'IN_PROGRESS') {
      throw new ConflictException({
        code: 'TRAINING_INVALID_STATE',
        message: 'This assignment cannot be submitted now.',
      });
    }
    const allDone =
      row.version.content.length > 0 &&
      row.version.content.every((c) =>
        row.progress.some((p) => p.contentItemId === c.id),
      );
    // A course with an active quiz is finished by passing it: an attempt that passed is required.
    const quiz = await this.prisma.trainingQuiz.findFirst({
      where: {
        tenantId: user.tenantId,
        courseId: row.courseId,
        isArchived: false,
      },
      select: { id: true },
    });
    if (quiz) {
      const passed = await this.prisma.trainingQuizAttempt.count({
        where: { tenantId: user.tenantId, assignmentId: row.id, passed: true },
      });
      if (passed === 0) {
        throw new ConflictException({
          code: 'TRAINING_QUIZ_REQUIRED',
          message: 'Pass the quiz before submitting this training.',
        });
      }
    }
    const note = dto.evidenceNote?.trim() || null;
    if (!allDone && !note && !dto.evidenceDocumentId) {
      throw new BadRequestException({
        code: 'TRAINING_EVIDENCE_REQUIRED',
        message:
          'Complete every item, or add a note or a document as evidence.',
        fieldErrors: { evidenceNote: ['Evidence is required.'] },
      });
    }
    if (row.countsAsWorkTime && !dto.claimedMinutes) {
      throw new BadRequestException({
        code: 'TRAINING_MINUTES_REQUIRED',
        message: 'State the minutes spent for training that counts as work.',
        fieldErrors: { claimedMinutes: ['Minutes are required.'] },
      });
    }
    if (dto.evidenceDocumentId) {
      // The file must already belong to this employee in the documents module.
      const link = await this.prisma.documentLink.findFirst({
        where: {
          tenantId: user.tenantId,
          documentId: dto.evidenceDocumentId,
          employeeId: row.employeeId,
        },
        select: { id: true },
      });
      if (!link) {
        throw new BadRequestException({
          code: 'TRAINING_EVIDENCE_NOT_FOUND',
          message: 'The evidence document is not one of your documents.',
          fieldErrors: { evidenceDocumentId: ['Unknown document.'] },
        });
      }
    }
    const now = new Date();
    const complete = !row.requiresApproval;
    return this.transition(user, row, row.status, AUDIT.SUBMITTED, {
      status: complete ? 'COMPLETED' : 'SUBMITTED',
      submittedAt: now,
      completedAt: complete ? now : null,
      evidenceNote: note,
      evidenceDocumentId: dto.evidenceDocumentId ?? null,
      claimedMinutes: row.countsAsWorkTime
        ? (dto.claimedMinutes ?? null)
        : null,
      rejectionReason: null,
    });
  }

  private async transition(
    user: AuthenticatedUser,
    before: Row,
    from: string,
    action: string,
    data: Prisma.TrainingAssignmentUncheckedUpdateManyInput,
  ) {
    await this.prisma.$transaction(async (tx) => {
      // The guard on the current status makes two racing calls one winner and one conflict.
      const done = await tx.trainingAssignment.updateMany({
        where: {
          id: before.id,
          tenantId: user.tenantId,
          status: from as 'ASSIGNED',
        },
        data,
      });
      if (done.count !== 1) {
        throw new ConflictException({
          code: 'TRAINING_INVALID_STATE',
          message: 'The assignment changed; reload and try again.',
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action,
          entityType: 'TrainingAssignment',
          entityId: before.id,
          beforeSnapshot: { status: before.status },
          afterSnapshot: { status: data.status ?? before.status },
        },
        tx,
      );
    });
    return this.get(user, before.id);
  }

  /** A reviewer in reach, never the employee themselves. */
  private async reviewable(user: AuthenticatedUser, id: string) {
    const reach = this.reachWhere(user);
    const row = await this.prisma.trainingAssignment.findFirst({
      where: { id, tenantId: user.tenantId, employee: reach },
      select: ASSIGNMENT_SELECT,
    });
    if (!row) throw new NotFoundException('Assignment not found.');
    return row;
  }

  async approve(user: AuthenticatedUser, id: string) {
    const row = await this.reviewable(user, id);
    if (row.employee.userId === user.userId) {
      throw new ForbiddenException({
        code: 'TRAINING_SELF_APPROVAL',
        message: 'You cannot approve your own training.',
      });
    }
    if (row.status !== 'SUBMITTED') {
      throw new ConflictException({
        code: 'TRAINING_INVALID_STATE',
        message: 'Only a submitted completion can be approved.',
      });
    }
    const zone = await this.zones.tenantZone(user.tenantId);
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const done = await tx.trainingAssignment.updateMany({
        where: { id, tenantId: user.tenantId, status: 'SUBMITTED' },
        data: {
          status: 'COMPLETED',
          completedAt: now,
          decidedById: user.userId,
          decidedAt: now,
        },
      });
      if (done.count !== 1) {
        throw new ConflictException({
          code: 'TRAINING_INVALID_STATE',
          message: 'The assignment changed; reload and try again.',
        });
      }
      let entryId: string | null = null;
      if (row.countsAsWorkTime && row.claimedMinutes) {
        // Recognised once: the entry's dedupe key is the assignment, so a retry finds it.
        const endsAt = row.submittedAt ?? now;
        const startsAt = startsAtFor(endsAt, row.claimedMinutes);
        const dedupeKey = `training-assignment:${id}`;
        const entry = await tx.contributionEntry.upsert({
          where: { tenantId_dedupeKey: { tenantId: user.tenantId, dedupeKey } },
          create: {
            tenantId: user.tenantId,
            employeeId: row.employeeId,
            workKind: 'CONTRIBUTION',
            category: 'TRAINING',
            measure: 'INTERVAL',
            occurredAt: startsAt,
            startsAt,
            endsAt,
            timezone: zone,
            source: 'SUPERVISOR',
            sourceSystem: 'training',
            sourceRef: id,
            dedupeKey,
            verification: 'VERIFIED',
            reviewedById: user.userId,
            reviewedAt: now,
            note: row.version.title,
            createdById: user.userId,
          },
          update: {},
          select: { id: true },
        });
        entryId = entry.id;
        await tx.trainingAssignment.updateMany({
          where: { id, tenantId: user.tenantId },
          data: { contributionEntryId: entryId },
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.APPROVED,
          entityType: 'TrainingAssignment',
          entityId: id,
          beforeSnapshot: { status: 'SUBMITTED' },
          afterSnapshot: { status: 'COMPLETED', contributionEntryId: entryId },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async reject(user: AuthenticatedUser, id: string, dto: RejectTrainingDto) {
    const row = await this.reviewable(user, id);
    if (row.employee.userId === user.userId) {
      throw new ForbiddenException({
        code: 'TRAINING_SELF_APPROVAL',
        message: 'You cannot review your own training.',
      });
    }
    if (row.status !== 'SUBMITTED') {
      throw new ConflictException({
        code: 'TRAINING_INVALID_STATE',
        message: 'Only a submitted completion can be sent back.',
      });
    }
    return this.transition(user, row, 'SUBMITTED', AUDIT.REJECTED, {
      status: 'IN_PROGRESS',
      rejectionReason: dto.reason.trim(),
      decidedById: user.userId,
      decidedAt: new Date(),
    });
  }

  async cancel(user: AuthenticatedUser, id: string) {
    const row = await this.reviewable(user, id);
    if (!(OPEN as readonly string[]).includes(row.status)) {
      throw new ConflictException({
        code: 'TRAINING_INVALID_STATE',
        message: 'Only an open assignment can be cancelled.',
      });
    }
    return this.transition(user, row, row.status, AUDIT.CANCELLED, {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancelledById: user.userId,
    });
  }
}
