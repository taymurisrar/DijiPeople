import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type {
  CreateDiscussionMessageDto,
  ListDiscussionMessagesDto,
  UpdateDiscussionMessageDto,
} from './dto/work-discussion.dto';
import {
  exceedsDepth,
  kindAllowedUnder,
  orderThread,
  replyDepth,
  type DiscussionKindName,
} from './work-discussion-thread';
import { WorkDecisionsService } from './work-decisions.service';

/*
 * DP-MASTER WP-28.S4. Threads on decisions and meetings, with child questions.
 *
 * A thread is exactly as visible as the record it hangs on: the service asks the
 * decision / meeting read path (the one the register itself uses) before every
 * route, so someone who cannot see the decision gets the same 404 they get from
 * the decision. Everyone who can see it sees the whole thread.
 *
 * Messages are corrected, never deleted: there is no delete route, an edit keeps
 * the previous text in the audit trail and stamps `editedAt`, and a resolved
 * question stays in the thread. Resolution is a compare-and-set on `resolvedAt`
 * so two people closing one question produce one winner and one conflict.
 */
const AUDIT = {
  CREATED: 'WORK_DISCUSSION_MESSAGE_CREATED',
  EDITED: 'WORK_DISCUSSION_MESSAGE_EDITED',
  RESOLVED: 'WORK_DISCUSSION_QUESTION_RESOLVED',
  REOPENED: 'WORK_DISCUSSION_QUESTION_REOPENED',
} as const;

/** A thread is read in one piece; this bounds what a single request loads. */
const THREAD_LIMIT = 2000;

const MESSAGE_SELECT = {
  id: true,
  decisionId: true,
  meetingId: true,
  parentId: true,
  kind: true,
  body: true,
  authorId: true,
  resolvedAt: true,
  resolvedById: true,
  editedAt: true,
  createdAt: true,
} satisfies Prisma.WorkDiscussionMessageSelect;

type MessageRow = Prisma.WorkDiscussionMessageGetPayload<{
  select: typeof MESSAGE_SELECT;
}>;

type Subject =
  | { type: 'decision'; id: string }
  | { type: 'meeting'; id: string };

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

function notFound(): never {
  throw new NotFoundException({
    code: 'WORK_DISCUSSION_NOT_FOUND',
    message: 'The discussion was not found.',
  });
}

function forbidden(code: string, message: string): never {
  throw new ForbiddenException({ code, message });
}

function conflict(code: string, message: string): never {
  throw new ConflictException({ code, message });
}

@Injectable()
export class WorkDiscussionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly decisions: WorkDecisionsService,
  ) {}

  // ------------------------------------------------------------- visibility

  private subjectOf(dto: { decisionId?: string; meetingId?: string }): Subject {
    if (!!dto.decisionId === !!dto.meetingId) {
      problem(
        'WORK_DISCUSSION_SUBJECT_REQUIRED',
        'Name exactly one of decisionId and meetingId.',
      );
    }
    return dto.decisionId
      ? { type: 'decision', id: dto.decisionId }
      : { type: 'meeting', id: dto.meetingId as string };
  }

  private subjectOfRow(row: {
    decisionId: string | null;
    meetingId: string | null;
  }): Subject {
    return row.decisionId
      ? { type: 'decision', id: row.decisionId }
      : { type: 'meeting', id: row.meetingId as string };
  }

  /**
   * The record the thread hangs on, as the caller may read it. The decision and
   * meeting read paths answer 404 for something the caller cannot see, and that
   * 404 is passed through unchanged so a thread never reveals that a record exists.
   */
  private async visibleSubject(user: AuthenticatedUser, subject: Subject) {
    try {
      if (subject.type === 'decision') {
        return {
          subject,
          decision: await this.decisions.visibleDecision(user, subject.id),
          meeting: null,
        };
      }
      return {
        subject,
        decision: null,
        meeting: await this.decisions.visibleMeeting(user, subject.id),
      };
    } catch (error) {
      if (error instanceof NotFoundException) notFound();
      throw error;
    }
  }

  private whereSubject(
    user: AuthenticatedUser,
    subject: Subject,
  ): Prisma.WorkDiscussionMessageWhereInput {
    return subject.type === 'decision'
      ? { tenantId: user.tenantId, decisionId: subject.id }
      : { tenantId: user.tenantId, meetingId: subject.id };
  }

  /** Loads a message and proves the caller can see what it hangs on. */
  private async visibleMessage(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.workDiscussionMessage.findFirst({
      where: { id, tenantId: user.tenantId },
      select: MESSAGE_SELECT,
    });
    if (!row) notFound();
    const context = await this.visibleSubject(user, this.subjectOfRow(row));
    return { row, ...context };
  }

  /** Who may close a question that is not their own: the owner of the record. */
  private async canManageSubject(
    user: AuthenticatedUser,
    context: Awaited<ReturnType<WorkDiscussionsService['visibleSubject']>>,
  ) {
    try {
      if (context.decision) {
        await this.decisions.assertManageDecision(
          user,
          context.decision,
          'resolve questions on',
        );
      } else if (context.meeting) {
        await this.decisions.assertManageMeeting(user, context.meeting);
      }
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  // ------------------------------------------------------------- presenting

  private async present(
    viewer: AuthenticatedUser,
    rows: Array<MessageRow & { depth?: number }>,
  ) {
    const tenantId = viewer.tenantId;
    const authorIds = [...new Set(rows.map((r) => r.authorId))];
    const people = authorIds.length
      ? await this.prisma.employee.findMany({
          where: { tenantId, userId: { in: authorIds } },
          select: { userId: true, firstName: true, lastName: true },
        })
      : [];
    const names = new Map(
      people.map((p) => [p.userId, `${p.firstName} ${p.lastName}`.trim()]),
    );
    // The thread listing hands depth over; a single message reads it off its parents.
    const depths = new Map<string, number>();
    for (const row of rows) {
      if (row.depth !== undefined) depths.set(row.id, row.depth);
      else if (!row.parentId) depths.set(row.id, 1);
      else {
        depths.set(
          row.id,
          replyDepth(await this.depthOf(tenantId, row.parentId)),
        );
      }
    }
    return rows.map((row) => ({
      id: row.id,
      decisionId: row.decisionId,
      meetingId: row.meetingId,
      parentId: row.parentId,
      kind: row.kind,
      body: row.body,
      authorId: row.authorId,
      mine: row.authorId === viewer.userId,
      authorName: names.get(row.authorId) ?? 'Former member',
      depth: depths.get(row.id) ?? 1,
      resolved: row.resolvedAt !== null,
      resolvedAt: row.resolvedAt,
      resolvedById: row.resolvedById,
      edited: row.editedAt !== null,
      editedAt: row.editedAt,
      createdAt: row.createdAt,
    }));
  }

  private async depthOf(tenantId: string, parentId: string) {
    let depth = 1;
    let cursor: string | null = parentId;
    // Bounded: the loop leaves as soon as the limit is passed.
    while (cursor && depth <= 64) {
      const row: { parentId: string | null } | null =
        await this.prisma.workDiscussionMessage.findFirst({
          where: { id: cursor, tenantId },
          select: { parentId: true },
        });
      if (!row?.parentId) break;
      depth += 1;
      cursor = row.parentId;
    }
    return depth;
  }

  // ----------------------------------------------------------------- routes

  async create(user: AuthenticatedUser, dto: CreateDiscussionMessageDto) {
    const context = await this.visibleSubject(user, this.subjectOf(dto));
    let parentKind: DiscussionKindName | null = null;
    if (dto.parentId) {
      const parent = await this.prisma.workDiscussionMessage.findFirst({
        where: {
          id: dto.parentId,
          ...this.whereSubject(user, context.subject),
        },
        select: { id: true, kind: true },
      });
      if (!parent) {
        problem(
          'WORK_DISCUSSION_PARENT_INVALID',
          'A reply must answer a message in the same discussion.',
        );
      }
      parentKind = parent.kind;
      const depth = replyDepth(await this.depthOf(user.tenantId, parent.id));
      if (exceedsDepth(depth)) {
        problem(
          'WORK_DISCUSSION_TOO_DEEP',
          'This thread is nested as deep as it can go. Reply higher up.',
        );
      }
    }
    if (!kindAllowedUnder(dto.kind, parentKind)) {
      problem(
        'WORK_DISCUSSION_ANSWER_NEEDS_QUESTION',
        'An answer can only reply to a question.',
      );
    }
    const body = dto.body.trim();
    if (!body) {
      problem('WORK_DISCUSSION_BODY_REQUIRED', 'Write something first.');
    }
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workDiscussionMessage.create({
        data: {
          tenantId: user.tenantId,
          decisionId: context.decision ? context.decision.id : null,
          meetingId: context.meeting ? context.meeting.id : null,
          parentId: dto.parentId ?? null,
          kind: dto.kind,
          body,
          authorId: user.userId,
        },
        select: MESSAGE_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CREATED,
          entityType: 'WorkDiscussionMessage',
          entityId: created.id,
          afterSnapshot: created,
        },
        tx,
      );
      const [shown] = await this.present(user, [created]);
      return shown;
    });
  }

  async list(user: AuthenticatedUser, query: ListDiscussionMessagesDto) {
    const context = await this.visibleSubject(user, this.subjectOf(query));
    const where = this.whereSubject(user, context.subject);
    const [rows, total] = await Promise.all([
      this.prisma.workDiscussionMessage.findMany({
        where,
        select: MESSAGE_SELECT,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: THREAD_LIMIT,
      }),
      this.prisma.workDiscussionMessage.count({ where }),
    ]);
    const ordered = orderThread(rows);
    const skip = query.skip ?? 0;
    const page = ordered.slice(skip, skip + (query.take ?? 100));
    return {
      items: await this.present(user, page),
      total,
      // Whether the caller may close other people's questions here (the owner).
      canManage: await this.canManageSubject(user, context),
      openQuestions: rows.filter(
        (r) => r.kind === 'QUESTION' && r.resolvedAt === null,
      ).length,
    };
  }

  async edit(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateDiscussionMessageDto,
  ) {
    const { row } = await this.visibleMessage(user, id);
    if (row.authorId !== user.userId) {
      forbidden(
        'WORK_DISCUSSION_FORBIDDEN',
        'Only the author can edit a message.',
      );
    }
    const body = dto.body.trim();
    if (!body) {
      problem('WORK_DISCUSSION_BODY_REQUIRED', 'Write something first.');
    }
    if (body === row.body) {
      const [same] = await this.present(user, [row]);
      return same;
    }
    return this.prisma.$transaction(async (tx) => {
      // Last write wins between the author's own concurrent edits; each one is
      // audited with the text it replaced, read inside the transaction.
      const current = await tx.workDiscussionMessage.findFirst({
        where: { id, tenantId: user.tenantId, authorId: user.userId },
        select: { body: true },
      });
      if (!current) notFound();
      await tx.workDiscussionMessage.updateMany({
        where: { id, tenantId: user.tenantId, authorId: user.userId },
        data: { body, editedAt: new Date() },
      });
      const after = await tx.workDiscussionMessage.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: MESSAGE_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.EDITED,
          entityType: 'WorkDiscussionMessage',
          entityId: id,
          beforeSnapshot: { body: current.body },
          afterSnapshot: { body: after.body, editedAt: after.editedAt },
        },
        tx,
      );
      const [shown] = await this.present(user, [after]);
      return shown;
    });
  }

  async resolve(user: AuthenticatedUser, id: string) {
    const { row, ...context } = await this.visibleMessage(user, id);
    // An answer closes the question it answers; a question closes itself.
    let question = row;
    let viaAnswer = false;
    if (row.kind === 'ANSWER') {
      const parent = row.parentId
        ? await this.prisma.workDiscussionMessage.findFirst({
            where: { id: row.parentId, tenantId: user.tenantId },
            select: MESSAGE_SELECT,
          })
        : null;
      if (!parent || parent.kind !== 'QUESTION') notFound();
      question = parent;
      viaAnswer = true;
    } else if (row.kind !== 'QUESTION') {
      problem(
        'WORK_DISCUSSION_NOT_A_QUESTION',
        'Only a question can be resolved.',
      );
    }
    const allowed =
      question.authorId === user.userId ||
      (viaAnswer && row.authorId === user.userId) ||
      (await this.canManageSubject(user, { ...context }));
    if (!allowed) {
      forbidden(
        'WORK_DISCUSSION_FORBIDDEN',
        'Only the person who asked, whoever answered, or the owner can resolve a question.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.workDiscussionMessage.updateMany({
        where: {
          id: question.id,
          tenantId: user.tenantId,
          kind: 'QUESTION',
          resolvedAt: null,
        },
        data: { resolvedAt: new Date(), resolvedById: user.userId },
      });
      if (moved.count !== 1) {
        conflict(
          'WORK_DISCUSSION_ALREADY_RESOLVED',
          'This question was already resolved.',
        );
      }
      const after = await tx.workDiscussionMessage.findFirstOrThrow({
        where: { id: question.id, tenantId: user.tenantId },
        select: MESSAGE_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.RESOLVED,
          entityType: 'WorkDiscussionMessage',
          entityId: question.id,
          beforeSnapshot: { resolvedAt: null },
          afterSnapshot: {
            resolvedAt: after.resolvedAt,
            resolvedById: after.resolvedById,
            viaAnswerId: viaAnswer ? row.id : null,
          },
        },
        tx,
      );
      const [shown] = await this.present(user, [after]);
      return shown;
    });
  }

  async reopen(user: AuthenticatedUser, id: string) {
    const { row, ...context } = await this.visibleMessage(user, id);
    if (row.kind !== 'QUESTION') {
      problem(
        'WORK_DISCUSSION_NOT_A_QUESTION',
        'Only a question can be reopened.',
      );
    }
    const allowed =
      row.authorId === user.userId ||
      (await this.canManageSubject(user, { ...context }));
    if (!allowed) {
      forbidden(
        'WORK_DISCUSSION_FORBIDDEN',
        'Only the person who asked or the owner can reopen a question.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.workDiscussionMessage.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          kind: 'QUESTION',
          resolvedAt: { not: null },
        },
        data: { resolvedAt: null, resolvedById: null },
      });
      if (moved.count !== 1) {
        conflict(
          'WORK_DISCUSSION_NOT_RESOLVED',
          'This question is not resolved.',
        );
      }
      const after = await tx.workDiscussionMessage.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: MESSAGE_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REOPENED,
          entityType: 'WorkDiscussionMessage',
          entityId: id,
          beforeSnapshot: { resolvedAt: row.resolvedAt },
          afterSnapshot: { resolvedAt: null },
        },
        tx,
      );
      const [shown] = await this.present(user, [after]);
      return shown;
    });
  }
}
