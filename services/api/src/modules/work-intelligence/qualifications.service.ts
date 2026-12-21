import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SecurityPrivilege } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { AuditService } from '../audit/audit.service';
import { certificateState } from './certification-dates';
import type {
  CreateQualificationRequirementDto,
  EligibilityQueryDto,
  ListQualificationRequirementsDto,
} from './dto/qualifications.dto';
import { fromDateColumn } from './training-dates';
import {
  certificateVerdict,
  courseVerdict,
  REASON_LABELS,
  type MissReason,
} from './qualification-eligibility';
import { zoneDayKey } from './work-zone';
import { WorkZoneService } from './work-zone.service';

/*
 * DP-MASTER WP-12.S7. The eligibility gate. A queue may require certificates (verified and
 * unexpired) or completed courses before someone is given its work. The requirement lives here;
 * the work-items module asks `assertEligible` at the three places a person becomes the owner of
 * a queued item (create with an owner, claim, reassign) and when a queued item with an owner
 * moves into a gated queue. Expiry is read in the tenant zone at the moment of the call, so a
 * certificate that lapsed overnight blocks the next assignment without any sweep.
 *
 * Nothing is overridden silently: a person who does not qualify is refused with the list of what
 * is missing, and the way through is to hold the qualification, never to be waved past it.
 */
const AUDIT = {
  ADDED: 'QUALIFICATION_REQUIREMENT_ADDED',
  ARCHIVED: 'QUALIFICATION_REQUIREMENT_ARCHIVED',
  RESTORED: 'QUALIFICATION_REQUIREMENT_RESTORED',
} as const;

export type Miss = {
  requirementId: string;
  subjectKind: 'CERTIFICATION_TYPE' | 'TRAINING_COURSE';
  subjectName: string;
  reason: MissReason;
};

const SELECT = {
  id: true,
  queueId: true,
  subjectKind: true,
  subjectId: true,
  isActive: true,
  createdAt: true,
  queue: { select: { name: true, key: true } },
} satisfies Prisma.QualificationRequirementSelect;
type Row = Prisma.QualificationRequirementGetPayload<{ select: typeof SELECT }>;

@Injectable()
export class QualificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly zones: WorkZoneService,
  ) {}

  // ---- requirements -------------------------------------------------------------------

  async list(user: AuthenticatedUser, query: ListQualificationRequirementsDto) {
    const rows = await this.prisma.qualificationRequirement.findMany({
      where: {
        tenantId: user.tenantId,
        ...(query.queueId ? { queueId: query.queueId } : {}),
        ...(query.includeArchived ? {} : { isActive: true }),
      },
      orderBy: [{ createdAt: 'asc' }],
      select: SELECT,
      take: 500,
    });
    return { items: await this.present(user.tenantId, rows) };
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateQualificationRequirementDto,
  ) {
    const queue = await this.prisma.workQueue.findFirst({
      where: { id: dto.queueId, tenantId: user.tenantId },
      select: { id: true },
    });
    if (!queue) throw new NotFoundException('Queue not found.');
    const subject =
      dto.subjectKind === 'CERTIFICATION_TYPE'
        ? await this.prisma.certificationType.findFirst({
            where: {
              id: dto.subjectId,
              tenantId: user.tenantId,
              isArchived: false,
            },
            select: { id: true },
          })
        : await this.prisma.trainingCourse.findFirst({
            where: {
              id: dto.subjectId,
              tenantId: user.tenantId,
              isArchived: false,
            },
            select: { id: true },
          });
    if (!subject) {
      throw new BadRequestException({
        code: 'QUALIFICATION_SUBJECT_NOT_FOUND',
        message: 'That certificate type or course does not exist.',
        fieldErrors: { subjectId: ['Unknown.'] },
      });
    }
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const made = await tx.qualificationRequirement.create({
          data: {
            tenantId: user.tenantId,
            queueId: dto.queueId,
            subjectKind: dto.subjectKind,
            subjectId: dto.subjectId,
            createdById: user.userId,
            updatedById: user.userId,
          },
          select: SELECT,
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.ADDED,
            entityType: 'QualificationRequirement',
            entityId: made.id,
            beforeSnapshot: null,
            afterSnapshot: {
              queueId: dto.queueId,
              subjectKind: dto.subjectKind,
              subjectId: dto.subjectId,
            },
          },
          tx,
        );
        return made;
      });
      return (await this.present(user.tenantId, [row]))[0];
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'QUALIFICATION_REQUIREMENT_EXISTS',
          message: 'The queue already requires this.',
        });
      }
      throw error;
    }
  }

  async setActive(user: AuthenticatedUser, id: string, active: boolean) {
    const row = await this.prisma.qualificationRequirement.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!row) throw new NotFoundException('Requirement not found.');
    if (row.isActive !== active) {
      await this.prisma.$transaction(async (tx) => {
        await tx.qualificationRequirement.updateMany({
          where: { id, tenantId: user.tenantId },
          data: { isActive: active, updatedById: user.userId },
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: active ? AUDIT.RESTORED : AUDIT.ARCHIVED,
            entityType: 'QualificationRequirement',
            entityId: id,
            beforeSnapshot: { isActive: row.isActive },
            afterSnapshot: { isActive: active },
          },
          tx,
        );
      });
    }
    const fresh = await this.prisma.qualificationRequirement.findFirstOrThrow({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    return (await this.present(user.tenantId, [fresh]))[0];
  }

  private async present(tenantId: string, rows: Row[]) {
    const names = await this.subjectNames(tenantId, rows);
    return rows.map((r) => ({
      id: r.id,
      queueId: r.queueId,
      queueName: r.queue.name,
      subjectKind: r.subjectKind,
      subjectId: r.subjectId,
      subjectName: names.get(`${r.subjectKind}:${r.subjectId}`) ?? 'Unknown',
      isActive: r.isActive,
    }));
  }

  private async subjectNames(
    tenantId: string,
    rows: Array<{ subjectKind: string; subjectId: string }>,
  ) {
    const certIds = rows
      .filter((r) => r.subjectKind === 'CERTIFICATION_TYPE')
      .map((r) => r.subjectId);
    const courseIds = rows
      .filter((r) => r.subjectKind === 'TRAINING_COURSE')
      .map((r) => r.subjectId);
    const [types, courses] = await Promise.all([
      certIds.length
        ? this.prisma.certificationType.findMany({
            where: { tenantId, id: { in: certIds } },
            select: { id: true, name: true },
          })
        : [],
      courseIds.length
        ? this.prisma.trainingCourse.findMany({
            where: { tenantId, id: { in: courseIds } },
            select: {
              id: true,
              key: true,
              publishedVersion: { select: { title: true } },
            },
          })
        : [],
    ]);
    const map = new Map<string, string>();
    for (const t of types) map.set(`CERTIFICATION_TYPE:${t.id}`, t.name);
    for (const c of courses) {
      map.set(`TRAINING_COURSE:${c.id}`, c.publishedVersion?.title ?? c.key);
    }
    return map;
  }

  // ---- eligibility --------------------------------------------------------------------

  /** Everything this person lacks for the queue (all gated queues when none is named). */
  async evaluate(
    tenantId: string,
    employeeId: string,
    queueId?: string,
  ): Promise<{
    misses: Miss[];
    requirements: Array<
      Miss & { queueId: string; queueName: string; met: boolean }
    >;
  }> {
    const rows = await this.prisma.qualificationRequirement.findMany({
      where: { tenantId, isActive: true, ...(queueId ? { queueId } : {}) },
      select: SELECT,
      orderBy: { createdAt: 'asc' },
    });
    if (rows.length === 0) return { misses: [], requirements: [] };
    const names = await this.subjectNames(tenantId, rows);
    const todayLabel = zoneDayKey(
      Date.now(),
      await this.zones.tenantZone(tenantId),
    );
    const certTypeIds = rows
      .filter((r) => r.subjectKind === 'CERTIFICATION_TYPE')
      .map((r) => r.subjectId);
    const courseIds = rows
      .filter((r) => r.subjectKind === 'TRAINING_COURSE')
      .map((r) => r.subjectId);
    const [certs, assignments] = await Promise.all([
      this.prisma.employeeCertification.findMany({
        where: { tenantId, employeeId, typeId: { in: certTypeIds } },
        select: {
          typeId: true,
          verification: true,
          supersededAt: true,
          expiresOn: true,
          type: { select: { reminderOffsetsDays: true } },
        },
      }),
      this.prisma.trainingAssignment.findMany({
        where: { tenantId, employeeId, courseId: { in: courseIds } },
        select: { courseId: true, status: true },
      }),
    ]);
    const requirements = rows.map((r) => {
      const verdict =
        r.subjectKind === 'CERTIFICATION_TYPE'
          ? certificateVerdict(
              certs
                .filter((c) => c.typeId === r.subjectId)
                .map((c) =>
                  certificateState({
                    verification: c.verification,
                    supersededAt: c.supersededAt,
                    expiresOn: fromDateColumn(c.expiresOn),
                    todayLabel,
                    offsets: c.type.reminderOffsetsDays,
                  }),
                ),
            )
          : courseVerdict(
              assignments
                .filter((a) => a.courseId === r.subjectId)
                .map((a) => a.status),
            );
      return {
        requirementId: r.id,
        queueId: r.queueId,
        queueName: r.queue.name,
        subjectKind: r.subjectKind,
        subjectName: names.get(`${r.subjectKind}:${r.subjectId}`) ?? 'Unknown',
        reason: verdict.met ? ('MISSING' as MissReason) : verdict.reason,
        met: verdict.met,
      };
    });
    return {
      requirements,
      misses: requirements
        .filter((r) => !r.met)
        .map((r) => ({
          requirementId: r.requirementId,
          subjectKind: r.subjectKind,
          subjectName: r.subjectName,
          reason: r.reason,
        })),
    };
  }

  /** The gate: refuse, naming what is missing, unless the person qualifies for the queue. */
  async assertEligible(
    tenantId: string,
    employeeId: string,
    queueId: string | null | undefined,
  ) {
    if (!queueId) return;
    const { misses } = await this.evaluate(tenantId, employeeId, queueId);
    if (misses.length === 0) return;
    throw new ConflictException({
      code: 'QUALIFICATION_REQUIRED',
      message: `Not qualified for this queue: ${misses
        .map((m) => `${m.subjectName} (${REASON_LABELS[m.reason]})`)
        .join(', ')}.`,
      misses,
    });
  }

  /** Eligibility of one person: themselves, or someone the caller may read. */
  async eligibility(user: AuthenticatedUser, query: EligibilityQueryDto) {
    const own = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    let employeeId = query.employeeId ?? own?.id;
    if (!employeeId) throw new NotFoundException('Employee not found.');
    if (employeeId !== own?.id) {
      const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
      const found = scope
        ? await this.prisma.employee.findFirst({
            where: {
              AND: [
                { id: employeeId, tenantId: user.tenantId, isDeleted: false },
                scope,
              ],
            },
            select: { id: true },
          })
        : null;
      if (!found) throw new NotFoundException('Employee not found.');
      employeeId = found.id;
    }
    const result = await this.evaluate(
      user.tenantId,
      employeeId,
      query.queueId,
    );
    return {
      employeeId,
      eligible: result.misses.length === 0,
      misses: result.misses,
      requirements: result.requirements,
    };
  }
}
