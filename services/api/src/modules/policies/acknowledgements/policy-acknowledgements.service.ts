import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../../common/prisma/prisma.service';
import {
  audienceClauses,
  normalizeAudiences,
} from '../../announcements/announcement-rules';
import {
  audienceTargetsExist,
  resolveCaller,
  resolveRecipients,
} from '../../announcements/audience-resolver';
import { AuditService } from '../../audit/audit.service';
import { NotificationsService } from '../../notifications/notifications.service';
import {
  buildWiredWorkflowEvent,
  workflowTransitionId,
} from '../../workflows/workflow-registry';
import type {
  AcknowledgeDto,
  CreateCampaignDto,
  NewVersionDto,
} from './acknowledgement.dto';
import {
  ACKNOWLEDGEMENT_STATEMENT,
  REMINDER_INTERVAL_MS,
  contentHashOf,
  hasNewerVersion,
  isOverdue,
  signatureProblem,
} from './acknowledgement-rules';

/*
 * DP-MASTER WP-13.S3. Policy acknowledgement campaigns.
 *
 * HR (policies.manage) launches a campaign against one policy for an audience, reminds the people who
 * have not acknowledged, closes it, or moves it to a newer version of the policy. Everyone else sees
 * only the campaigns addressed to them, resolved server-side from their own department, teams and
 * roles, and can write exactly one acknowledgement for themselves per campaign. The acknowledgement
 * stores who, when, which policy version and the hash of what they were shown, plus the statement
 * verbatim. It is an internal record, not a legally qualified electronic signature, and the statement
 * wording is a placeholder awaiting legal review.
 */
export const POLICY_CAMPAIGNS_MANAGE_KEY = 'policies.manage';

const AUDIT = {
  LAUNCHED: 'POLICY_CAMPAIGN_LAUNCHED',
  CLOSED: 'POLICY_CAMPAIGN_CLOSED',
  SUPERSEDED: 'POLICY_CAMPAIGN_SUPERSEDED',
  REMINDED: 'POLICY_CAMPAIGN_REMINDED',
  ACKNOWLEDGED: 'POLICY_ACKNOWLEDGED',
} as const;

const fullName = (p: { firstName: string; lastName: string }) =>
  `${p.firstName} ${p.lastName}`.trim();

const SELECT = {
  id: true,
  title: true,
  summary: true,
  policyId: true,
  policyName: true,
  policyVersion: true,
  contentHash: true,
  status: true,
  dueOn: true,
  previousCampaignId: true,
  launchedAt: true,
  closedAt: true,
  lastRemindedAt: true,
  reminderCount: true,
  createdById: true,
  audiences: { select: { type: true, targetId: true } },
  _count: { select: { acknowledgements: true } },
} satisfies Prisma.PolicyAcknowledgementCampaignSelect;
type Row = Prisma.PolicyAcknowledgementCampaignGetPayload<{
  select: typeof SELECT;
}>;

type WiredEvent = ReturnType<typeof buildWiredWorkflowEvent>;

export type AcknowledgeContext = { ipAddress?: string; userAgent?: string };

@Injectable()
export class PolicyAcknowledgementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private notFound() {
    return new NotFoundException({
      code: 'POLICY_CAMPAIGN_NOT_FOUND',
      message: 'Acknowledgement request not found.',
    });
  }

  private stateConflict(message: string) {
    return new ConflictException({
      code: 'POLICY_CAMPAIGN_STATE_CONFLICT',
      message,
    });
  }

  private dueDate(label: string | null | undefined) {
    return label ? new Date(`${label}T00:00:00.000Z`) : null;
  }

  /** What people are shown for a policy right now, and its hash. */
  private async policyContent(
    tenantId: string,
    policyId: string,
    summary: string,
  ) {
    const policy = await this.prisma.policy.findFirst({
      where: { id: policyId, tenantId },
      select: {
        id: true,
        policyType: true,
        name: true,
        description: true,
        version: true,
        status: true,
        isActive: true,
        effectiveFrom: true,
        effectiveTo: true,
      },
    });
    if (!policy) throw this.notFound();
    const policyData = {
      policyType: policy.policyType,
      name: policy.name,
      description: policy.description,
      version: policy.version,
      effectiveFrom: policy.effectiveFrom.toISOString(),
      effectiveTo: policy.effectiveTo?.toISOString() ?? null,
    };
    return {
      policy,
      policyData,
      contentHash: contentHashOf({
        policyId: policy.id,
        policyVersion: policy.version,
        policyData,
        summary,
      }),
    };
  }

  private async labels(
    tenantId: string,
    audiences: { type: string; targetId: string | null }[],
  ) {
    const ids = (type: string) =>
      audiences
        .filter((a) => a.type === type && a.targetId)
        .map((a) => a.targetId as string);
    const [departments, teams, roles] = await Promise.all([
      this.prisma.department.findMany({
        where: { tenantId, id: { in: ids('DEPARTMENT') } },
        select: { id: true, name: true },
      }),
      this.prisma.team.findMany({
        where: { tenantId, id: { in: ids('TEAM') } },
        select: { id: true, name: true },
      }),
      this.prisma.role.findMany({
        where: { tenantId, id: { in: ids('ROLE') } },
        select: { id: true, name: true },
      }),
    ]);
    const names = new Map<string, string>(
      [...departments, ...teams, ...roles].map((r) => [r.id, r.name]),
    );
    return audiences.map((a) => ({
      type: a.type,
      targetId: a.targetId,
      label:
        a.type === 'ALL'
          ? 'Everyone'
          : (names.get(a.targetId ?? '') ?? 'Removed target'),
    }));
  }

  private base(row: Row) {
    return {
      id: row.id,
      title: row.title,
      summary: row.summary,
      policyId: row.policyId,
      policyName: row.policyName,
      policyVersion: row.policyVersion,
      status: row.status,
      dueOn: row.dueOn,
      launchedAt: row.launchedAt,
      closedAt: row.closedAt,
      previousCampaignId: row.previousCampaignId,
    };
  }

  // ---------------------------------------------------------------- manage

  async policyOptions(user: AuthenticatedUser) {
    const items = await this.prisma.policy.findMany({
      where: { tenantId: user.tenantId, status: 'ACTIVE', isActive: true },
      select: { id: true, name: true, policyType: true, version: true },
      orderBy: [{ name: 'asc' }, { version: 'desc' }],
      take: 500,
    });
    return { items };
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

  async manageList(user: AuthenticatedUser) {
    const rows = await this.prisma.policyAcknowledgementCampaign.findMany({
      where: { tenantId: user.tenantId },
      select: SELECT,
      orderBy: [{ launchedAt: 'desc' }],
      take: 200,
    });
    const now = new Date();
    const items = await Promise.all(
      rows.map(async (r) => {
        const recipients = await resolveRecipients(
          this.prisma,
          user.tenantId,
          r.audiences,
        );
        const acknowledged = r._count.acknowledgements;
        return {
          ...this.base(r),
          audiences: await this.labels(user.tenantId, r.audiences),
          audienceSize: recipients.length,
          acknowledgedCount: acknowledged,
          overdue:
            r.status === 'ACTIVE' &&
            isOverdue(r.dueOn, acknowledged >= recipients.length, now),
        };
      }),
    );
    return { items };
  }

  async manageGet(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.policyAcknowledgementCampaign.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!row) throw this.notFound();
    const [recipients, acks, current] = await Promise.all([
      resolveRecipients(this.prisma, user.tenantId, row.audiences),
      this.prisma.policyAcknowledgement.findMany({
        where: { tenantId: user.tenantId, campaignId: id },
        select: { userId: true, acknowledgedAt: true, method: true },
      }),
      this.policyContent(user.tenantId, row.policyId, row.summary).catch(
        () => null,
      ),
    ]);
    const everyone = new Set([...recipients, ...acks.map((a) => a.userId)]);
    const people = await this.prisma.user.findMany({
      where: { tenantId: user.tenantId, id: { in: [...everyone] } },
      select: { id: true, firstName: true, lastName: true },
    });
    const ackBy = new Map(acks.map((a) => [a.userId, a]));
    const now = new Date();
    const rows = people
      .map((p) => {
        const a = ackBy.get(p.id);
        return {
          name: fullName(p),
          acknowledgedAt: a?.acknowledgedAt ?? null,
          method: a?.method ?? null,
          overdue:
            row.status === 'ACTIVE' && isOverdue(row.dueOn, Boolean(a), now),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      ...this.base(row),
      audiences: await this.labels(user.tenantId, row.audiences),
      audienceSize: recipients.length,
      acknowledgedCount: acks.length,
      reminderCount: row.reminderCount,
      lastRemindedAt: row.lastRemindedAt,
      newerVersionAvailable: current
        ? hasNewerVersion(
            { policyVersion: row.policyVersion, contentHash: row.contentHash },
            {
              policyVersion: current.policy.version,
              contentHash: current.contentHash,
            },
          )
        : false,
      statement: ACKNOWLEDGEMENT_STATEMENT,
      statementIsPlaceholder: true,
      rows,
    };
  }

  private async eventFor(
    kind: 'REQUESTED' | 'REMINDER',
    tenantId: string,
    actorUserId: string,
    campaign: { id: string; title: string },
    recipients: string[],
    discriminator: string | number,
  ) {
    if (!recipients.length) return null;
    return buildWiredWorkflowEvent(
      kind === 'REQUESTED'
        ? 'POLICY_ACKNOWLEDGEMENT_REQUESTED'
        : 'POLICY_ACKNOWLEDGEMENT_REMINDER',
      {
        tenantId,
        actorUserId,
        relatedEntityId: campaign.id,
        transitionId: workflowTransitionId(
          kind === 'REQUESTED' ? 'launch' : 'remind',
          `${campaign.id}:${discriminator}`,
        ),
        metadata: {
          recipientUserIds: recipients,
          message:
            kind === 'REQUESTED'
              ? `Please read and acknowledge: ${campaign.title}`
              : `Reminder: please acknowledge ${campaign.title}`,
          targetUrl: '/policy-acknowledgements',
        },
      },
    );
  }

  private async checkAudiences(
    tenantId: string,
    audiences: ReturnType<typeof normalizeAudiences>,
  ) {
    if (!(await audienceTargetsExist(this.prisma, tenantId, audiences))) {
      throw new BadRequestException({
        code: 'ANNOUNCEMENT_AUDIENCE_TARGET_INVALID',
        message: 'A department, team or role in the audience does not exist.',
      });
    }
  }

  async create(user: AuthenticatedUser, dto: CreateCampaignDto) {
    const audiences = normalizeAudiences(dto.audiences);
    await this.checkAudiences(user.tenantId, audiences);
    const content = await this.policyContent(
      user.tenantId,
      dto.policyId,
      dto.summary,
    );
    if (content.policy.status !== 'ACTIVE' || !content.policy.isActive) {
      throw this.stateConflict(
        'Only an active policy can be sent for acknowledgement.',
      );
    }
    const open = await this.prisma.policyAcknowledgementCampaign.findFirst({
      where: {
        tenantId: user.tenantId,
        policyId: dto.policyId,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    if (open) {
      throw this.stateConflict(
        'This policy already has an open acknowledgement request. Close it or start a new version of it.',
      );
    }
    return this.launch(user, {
      title: dto.title,
      summary: dto.summary,
      dueOn: this.dueDate(dto.dueOn),
      audiences,
      content,
      previous: null,
    });
  }

  private async launch(
    user: AuthenticatedUser,
    input: {
      title: string;
      summary: string;
      dueOn: Date | null;
      audiences: ReturnType<typeof normalizeAudiences>;
      content: Awaited<
        ReturnType<PolicyAcknowledgementsService['policyContent']>
      >;
      previous: { id: string } | null;
    },
  ) {
    const recipients = await resolveRecipients(
      this.prisma,
      user.tenantId,
      input.audiences,
    );
    let enqueued = false;
    let event: WiredEvent | null = null;
    const id = await this.prisma.$transaction(async (tx) => {
      if (input.previous) {
        const flipped = await tx.policyAcknowledgementCampaign.updateMany({
          where: {
            id: input.previous.id,
            tenantId: user.tenantId,
            status: 'ACTIVE',
          },
          data: { status: 'SUPERSEDED', closedAt: new Date() },
        });
        if (flipped.count !== 1) {
          throw this.stateConflict('This request is no longer open.');
        }
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.SUPERSEDED,
            entityType: 'PolicyAcknowledgementCampaign',
            entityId: input.previous.id,
            beforeSnapshot: { status: 'ACTIVE' },
            afterSnapshot: { status: 'SUPERSEDED' },
          },
          tx,
        );
      }
      const row = await tx.policyAcknowledgementCampaign.create({
        data: {
          tenantId: user.tenantId,
          policyId: input.content.policy.id,
          title: input.title,
          summary: input.summary,
          policyVersion: input.content.policy.version,
          policyName: input.content.policy.name,
          policyData: input.content.policyData,
          contentHash: input.content.contentHash,
          dueOn: input.dueOn,
          previousCampaignId: input.previous?.id ?? null,
          createdById: user.userId,
          audiences: {
            create: input.audiences.map((a) => ({
              tenantId: user.tenantId,
              ...a,
            })),
          },
        },
        select: { id: true, title: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.LAUNCHED,
          entityType: 'PolicyAcknowledgementCampaign',
          entityId: row.id,
          beforeSnapshot: null,
          afterSnapshot: {
            policyId: input.content.policy.id,
            policyVersion: input.content.policy.version,
            contentHash: input.content.contentHash,
            audiences: input.audiences,
            previousCampaignId: input.previous?.id ?? null,
          },
        },
        tx,
      );
      event = await this.eventFor(
        'REQUESTED',
        user.tenantId,
        user.userId,
        row,
        recipients,
        'v1',
      );
      if (event) {
        enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
          tx,
          event,
        );
      }
      return row.id;
    });
    const sent = event as WiredEvent | null;
    if (sent) {
      await this.notifications.emit({
        ...sent,
        workflowEnqueued: enqueued,
      });
    }
    return this.manageGet(user, id);
  }

  async newVersion(user: AuthenticatedUser, id: string, dto: NewVersionDto) {
    const row = await this.prisma.policyAcknowledgementCampaign.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!row) throw this.notFound();
    if (row.status !== 'ACTIVE') {
      throw this.stateConflict(
        'Only an open request can move to a new version.',
      );
    }
    const summary = dto.summary ?? row.summary;
    const content = await this.policyContent(
      user.tenantId,
      row.policyId,
      summary,
    );
    if (content.policy.status !== 'ACTIVE' || !content.policy.isActive) {
      throw this.stateConflict(
        'Only an active policy can be sent for acknowledgement.',
      );
    }
    const unchanged = !hasNewerVersion(
      { policyVersion: row.policyVersion, contentHash: row.contentHash },
      {
        policyVersion: content.policy.version,
        contentHash: content.contentHash,
      },
    );
    if (unchanged) {
      throw this.stateConflict(
        'The policy and the summary are unchanged since this request was launched.',
      );
    }
    return this.launch(user, {
      title: row.title,
      summary,
      dueOn: dto.dueOn === undefined ? row.dueOn : this.dueDate(dto.dueOn),
      audiences: normalizeAudiences(
        row.audiences.map((a) => ({
          type: a.type,
          targetId: a.targetId ?? undefined,
        })),
      ),
      content,
      previous: { id: row.id },
    });
  }

  async close(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.policyAcknowledgementCampaign.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { id: true, status: true },
    });
    if (!row) throw this.notFound();
    await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.policyAcknowledgementCampaign.updateMany({
        where: { id, tenantId: user.tenantId, status: 'ACTIVE' },
        data: { status: 'CLOSED', closedAt: new Date() },
      });
      if (flipped.count !== 1) {
        throw this.stateConflict('Only an open request can be closed.');
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CLOSED,
          entityType: 'PolicyAcknowledgementCampaign',
          entityId: id,
          beforeSnapshot: { status: 'ACTIVE' },
          afterSnapshot: { status: 'CLOSED' },
        },
        tx,
      );
    });
    return this.manageGet(user, id);
  }

  /** A reminder goes to the people who have not acknowledged, at most once a day per request. */
  async remind(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.policyAcknowledgementCampaign.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!row) throw this.notFound();
    if (row.status !== 'ACTIVE') {
      throw this.stateConflict('Only an open request can be reminded.');
    }
    const [recipients, acks] = await Promise.all([
      resolveRecipients(this.prisma, user.tenantId, row.audiences),
      this.prisma.policyAcknowledgement.findMany({
        where: { tenantId: user.tenantId, campaignId: id },
        select: { userId: true },
      }),
    ]);
    const done = new Set(acks.map((a) => a.userId));
    const pending = recipients.filter((u) => !done.has(u));
    const now = new Date();
    const cutoff = new Date(now.getTime() - REMINDER_INTERVAL_MS);
    let enqueued = false;
    let event: WiredEvent | null = null;
    await this.prisma.$transaction(async (tx) => {
      // The claim is the throttle: two reminders racing cannot both pass it.
      const claimed = await tx.policyAcknowledgementCampaign.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: 'ACTIVE',
          OR: [{ lastRemindedAt: null }, { lastRemindedAt: { lte: cutoff } }],
        },
        data: { lastRemindedAt: now, reminderCount: { increment: 1 } },
      });
      if (claimed.count !== 1) {
        throw new HttpException(
          {
            code: 'POLICY_CAMPAIGN_REMINDER_TOO_SOON',
            message: 'A reminder was already sent in the last day.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REMINDED,
          entityType: 'PolicyAcknowledgementCampaign',
          entityId: id,
          beforeSnapshot: { reminderCount: row.reminderCount },
          afterSnapshot: {
            reminderCount: row.reminderCount + 1,
            recipients: pending.length,
          },
        },
        tx,
      );
      event = await this.eventFor(
        'REMINDER',
        user.tenantId,
        user.userId,
        row,
        pending,
        row.reminderCount + 1,
      );
      if (event) {
        enqueued = await this.notifications.enqueueWorkflowEventInTransaction(
          tx,
          event,
        );
      }
    });
    const sent = event as WiredEvent | null;
    if (sent) {
      await this.notifications.emit({
        ...sent,
        workflowEnqueued: enqueued,
      });
    }
    return { id, reminded: pending.length };
  }

  // ------------------------------------------------------------------ mine

  private visibleToCaller(
    tenantId: string,
    userId: string,
    caller: Awaited<ReturnType<typeof resolveCaller>>,
  ): Prisma.PolicyAcknowledgementCampaignWhereInput {
    return {
      tenantId,
      OR: [
        {
          status: 'ACTIVE',
          audiences: { some: { OR: audienceClauses(caller) } },
        },
        { acknowledgements: { some: { userId } } },
      ],
    };
  }

  async mine(user: AuthenticatedUser) {
    const caller = await resolveCaller(this.prisma, user);
    const rows = await this.prisma.policyAcknowledgementCampaign.findMany({
      where: this.visibleToCaller(user.tenantId, user.userId, caller),
      select: SELECT,
      orderBy: [{ launchedAt: 'desc' }],
      take: 100,
    });
    const mine = await this.prisma.policyAcknowledgement.findMany({
      where: {
        tenantId: user.tenantId,
        userId: user.userId,
        campaignId: { in: rows.map((r) => r.id) },
      },
      select: { campaignId: true, acknowledgedAt: true },
    });
    const at = new Map(mine.map((m) => [m.campaignId, m.acknowledgedAt]));
    const now = new Date();
    const items = rows.map((r) => {
      const acknowledgedAt = at.get(r.id) ?? null;
      return {
        ...this.base(r),
        acknowledgedAt,
        overdue:
          r.status === 'ACTIVE' &&
          isOverdue(r.dueOn, Boolean(acknowledgedAt), now),
      };
    });
    return {
      items,
      pending: items.filter((i) => i.status === 'ACTIVE' && !i.acknowledgedAt)
        .length,
    };
  }

  async mineGet(user: AuthenticatedUser, id: string) {
    const caller = await resolveCaller(this.prisma, user);
    const row = await this.prisma.policyAcknowledgementCampaign.findFirst({
      where: {
        id,
        ...this.visibleToCaller(user.tenantId, user.userId, caller),
      },
      select: { ...SELECT, policyData: true },
    });
    if (!row) throw this.notFound();
    const mine = await this.prisma.policyAcknowledgement.findFirst({
      where: { tenantId: user.tenantId, campaignId: id, userId: user.userId },
      select: {
        acknowledgedAt: true,
        method: true,
        signerName: true,
        policyVersion: true,
        contentHash: true,
      },
    });
    return {
      ...this.base(row),
      policyData: row.policyData,
      contentHash: row.contentHash,
      statement: ACKNOWLEDGEMENT_STATEMENT,
      statementIsPlaceholder: true,
      acknowledgement: mine,
      overdue:
        row.status === 'ACTIVE' &&
        isOverdue(row.dueOn, Boolean(mine), new Date()),
    };
  }

  /** The caller's own acknowledgement. Nothing here takes a user id from the request. */
  async acknowledge(
    user: AuthenticatedUser,
    id: string,
    dto: AcknowledgeDto,
    context: AcknowledgeContext,
  ) {
    const problem = dto.statementAccepted
      ? signatureProblem(dto)
      : 'Accept the statement to continue.';
    if (problem) {
      throw new BadRequestException({
        code: 'POLICY_ACKNOWLEDGEMENT_INVALID',
        message: problem,
      });
    }
    const caller = await resolveCaller(this.prisma, user);
    const campaign = await this.prisma.policyAcknowledgementCampaign.findFirst({
      where: {
        id,
        ...this.visibleToCaller(user.tenantId, user.userId, caller),
      },
      select: {
        id: true,
        status: true,
        policyId: true,
        policyVersion: true,
        contentHash: true,
      },
    });
    if (!campaign) throw this.notFound();
    const existing = await this.prisma.policyAcknowledgement.findFirst({
      where: { tenantId: user.tenantId, campaignId: id, userId: user.userId },
      select: { id: true },
    });
    if (existing) return { ...(await this.mineGet(user, id)), already: true };
    if (campaign.status !== 'ACTIVE') {
      throw this.stateConflict('This request is no longer open.');
    }
    const employee = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    await this.prisma.$transaction(async (tx) => {
      const made = await tx.policyAcknowledgement.createMany({
        data: [
          {
            tenantId: user.tenantId,
            campaignId: id,
            userId: user.userId,
            employeeId: employee?.id ?? null,
            policyId: campaign.policyId,
            policyVersion: campaign.policyVersion,
            contentHash: campaign.contentHash,
            statement: ACKNOWLEDGEMENT_STATEMENT,
            signerName: dto.signerName,
            method: dto.method,
            signatureImage: dto.method === 'DRAWN' ? dto.signatureImage : null,
            ipAddress: context.ipAddress?.slice(0, 64) ?? null,
            userAgent: context.userAgent?.slice(0, 300) ?? null,
          },
        ],
        skipDuplicates: true,
      });
      if (made.count === 1) {
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.ACKNOWLEDGED,
            entityType: 'PolicyAcknowledgementCampaign',
            entityId: id,
            beforeSnapshot: null,
            afterSnapshot: {
              policyVersion: campaign.policyVersion,
              contentHash: campaign.contentHash,
              method: dto.method,
            },
          },
          tx,
        );
      }
    });
    return { ...(await this.mineGet(user, id)), already: false };
  }
}
