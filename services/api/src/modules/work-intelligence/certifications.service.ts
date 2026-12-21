import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SecurityPrivilege } from '@prisma/client';
import { SecretEncryptionService } from '../../common/security/secret-encryption.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type {
  CreateCertificationDto,
  CreateCertificationTypeDto,
  ListCertificationsDto,
  ListCertificationTypesDto,
  RenewCertificationDto,
  RevokeCertificationDto,
  UpdateCertificationTypeDto,
} from './dto/certifications.dto';
import { addMonths, certificateState } from './certification-dates';
import { courseKey } from './training-audience';
import { fromDateColumn, isRealDay, toDateColumn } from './training-dates';
import { zoneDayKey } from './work-zone';
import { WorkZoneService } from './work-zone.service';

/*
 * DP-MASTER WP-12.S6. Certificates. The holder records their own (certifications.submit) and
 * HR may record one for a person in reach; either way it is PENDING until someone other than
 * the holder verifies it. A renewal is a new record linked to the one it follows; the old one is
 * superseded only when the new one is verified, so nothing renews silently, and an expired or
 * revoked certificate stays visible as exactly that. The number is encrypted at rest and shown in
 * full only to the holder and to certification managers; everyone else sees the last four.
 * Evidence is a document of the documents module already linked to the holder.
 */
const AUDIT = {
  TYPE_CREATED: 'CERTIFICATION_TYPE_CREATED',
  TYPE_UPDATED: 'CERTIFICATION_TYPE_UPDATED',
  TYPE_ARCHIVED: 'CERTIFICATION_TYPE_ARCHIVED',
  TYPE_RESTORED: 'CERTIFICATION_TYPE_RESTORED',
  SUBMITTED: 'CERTIFICATION_SUBMITTED',
  RENEWED: 'CERTIFICATION_RENEWED',
  VERIFIED: 'CERTIFICATION_VERIFIED',
  REVOKED: 'CERTIFICATION_REVOKED',
} as const;

export const CERTIFICATIONS_MANAGE_KEY = 'certifications.manage';
export const canManageCertifications = (user: AuthenticatedUser) =>
  user.permissionKeys.includes(CERTIFICATIONS_MANAGE_KEY);

const DEFAULT_OFFSETS = [60, 30, 7];

const TYPE_SELECT = {
  id: true,
  key: true,
  name: true,
  validityMonths: true,
  reminderOffsetsDays: true,
  requiresEvidence: true,
  isArchived: true,
  _count: { select: { certifications: true } },
} satisfies Prisma.CertificationTypeSelect;
type TypeRow = Prisma.CertificationTypeGetPayload<{
  select: typeof TYPE_SELECT;
}>;

const presentType = (t: TypeRow) => ({
  id: t.id,
  key: t.key,
  name: t.name,
  validityMonths: t.validityMonths,
  reminderOffsetsDays: t.reminderOffsetsDays,
  requiresEvidence: t.requiresEvidence,
  isArchived: t.isArchived,
  certificateCount: t._count.certifications,
});

export const CERT_SELECT = {
  id: true,
  employeeId: true,
  typeId: true,
  issuer: true,
  numberEnc: true,
  numberLast4: true,
  issuedOn: true,
  expiresOn: true,
  verification: true,
  verifiedById: true,
  verifiedAt: true,
  revokedAt: true,
  revokeReason: true,
  evidenceDocumentId: true,
  renewedFromId: true,
  supersededAt: true,
  createdAt: true,
  type: { select: { name: true, reminderOffsetsDays: true } },
  employee: {
    select: { firstName: true, lastName: true, userId: true },
  },
  renewal: { select: { id: true } },
} satisfies Prisma.EmployeeCertificationSelect;
type CertRow = Prisma.EmployeeCertificationGetPayload<{
  select: typeof CERT_SELECT;
}>;

@Injectable()
export class CertificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly zones: WorkZoneService,
    private readonly secrets: SecretEncryptionService,
  ) {}

  private async today(tenantId: string) {
    return zoneDayKey(Date.now(), await this.zones.tenantZone(tenantId));
  }

  private present(
    user: AuthenticatedUser,
    row: CertRow,
    todayLabel: string,
    manage: boolean,
  ) {
    const isHolder = row.employee.userId === user.userId;
    const expiresOn = fromDateColumn(row.expiresOn);
    const state = certificateState({
      verification: row.verification,
      supersededAt: row.supersededAt,
      expiresOn,
      todayLabel,
      offsets: row.type.reminderOffsetsDays,
    });
    // The full number is for the holder and certification managers; everyone else sees the tail.
    const full =
      (isHolder || manage) && row.numberEnc
        ? this.secrets.decrypt(row.numberEnc)
        : null;
    return {
      id: row.id,
      employeeId: row.employeeId,
      employeeName: `${row.employee.firstName} ${row.employee.lastName}`.trim(),
      typeId: row.typeId,
      typeName: row.type.name,
      issuer: row.issuer,
      number: full,
      numberMasked: row.numberLast4 ? `••••${row.numberLast4}` : null,
      issuedOn: fromDateColumn(row.issuedOn),
      expiresOn,
      state,
      verification: row.verification,
      verifiedAt: row.verifiedAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
      revokeReason: row.revokeReason,
      evidenceDocumentId: row.evidenceDocumentId,
      renewedFromId: row.renewedFromId,
      renewedById: row.renewal?.id ?? null,
      daysLeft:
        expiresOn === null
          ? null
          : Math.round(
              (Date.parse(`${expiresOn}T00:00:00.000Z`) -
                Date.parse(`${todayLabel}T00:00:00.000Z`)) /
                86_400_000,
            ),
    };
  }

  // ---- types ---------------------------------------------------------------------------

  async listTypes(user: AuthenticatedUser, query: ListCertificationTypesDto) {
    const rows = await this.prisma.certificationType.findMany({
      where: {
        tenantId: user.tenantId,
        ...(query.includeArchived && canManageCertifications(user)
          ? {}
          : { isArchived: false }),
      },
      select: TYPE_SELECT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    return { items: rows.map(presentType) };
  }

  async createType(user: AuthenticatedUser, dto: CreateCertificationTypeDto) {
    const key = courseKey(dto.name);
    if (!key) {
      throw new BadRequestException({
        code: 'CERTIFICATION_TYPE_NAME_INVALID',
        message: 'The name needs letters or digits.',
        fieldErrors: { name: ['Enter a name.'] },
      });
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const created = await tx.certificationType.create({
          data: {
            tenantId: user.tenantId,
            key,
            name: dto.name,
            validityMonths: dto.validityMonths ?? null,
            reminderOffsetsDays: this.offsets(dto.reminderOffsetsDays),
            requiresEvidence: dto.requiresEvidence ?? false,
            createdById: user.userId,
            updatedById: user.userId,
          },
          select: TYPE_SELECT,
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.TYPE_CREATED,
            entityType: 'CertificationType',
            entityId: created.id,
            afterSnapshot: presentType(created),
          },
          tx,
        );
        return presentType(created);
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'CERTIFICATION_TYPE_EXISTS',
          message: 'A certificate type with that name already exists.',
          fieldErrors: { name: ['Already exists.'] },
        });
      }
      throw error;
    }
  }

  private offsets(input: number[] | undefined): number[] {
    const list = input ?? DEFAULT_OFFSETS;
    return [...new Set(list)].sort((a, b) => b - a);
  }

  private async findType(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.certificationType.findFirst({
      where: { id, tenantId: user.tenantId },
      select: TYPE_SELECT,
    });
    if (!row) throw new NotFoundException('Certificate type not found.');
    return row;
  }

  async updateType(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateCertificationTypeDto,
  ) {
    const before = await this.findType(user, id);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.certificationType.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.validityMonths !== undefined
            ? { validityMonths: dto.validityMonths }
            : {}),
          ...(dto.reminderOffsetsDays !== undefined
            ? { reminderOffsetsDays: this.offsets(dto.reminderOffsetsDays) }
            : {}),
          ...(dto.requiresEvidence !== undefined
            ? { requiresEvidence: dto.requiresEvidence }
            : {}),
          updatedById: user.userId,
        },
        select: TYPE_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.TYPE_UPDATED,
          entityType: 'CertificationType',
          entityId: id,
          beforeSnapshot: presentType(before),
          afterSnapshot: presentType(updated),
        },
        tx,
      );
      return presentType(updated);
    });
  }

  archiveType(user: AuthenticatedUser, id: string) {
    return this.setArchived(user, id, true);
  }

  restoreType(user: AuthenticatedUser, id: string) {
    return this.setArchived(user, id, false);
  }

  private async setArchived(
    user: AuthenticatedUser,
    id: string,
    archived: boolean,
  ) {
    const before = await this.findType(user, id);
    if (before.isArchived === archived) {
      throw new ConflictException({
        code: 'CERTIFICATION_TYPE_STATE',
        message: archived ? 'Already archived.' : 'Not archived.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.certificationType.update({
        where: { id },
        data: {
          isArchived: archived,
          archivedAt: archived ? new Date() : null,
          updatedById: user.userId,
        },
        select: TYPE_SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: archived ? AUDIT.TYPE_ARCHIVED : AUDIT.TYPE_RESTORED,
          entityType: 'CertificationType',
          entityId: id,
          beforeSnapshot: { isArchived: before.isArchived },
          afterSnapshot: { isArchived: archived },
        },
        tx,
      );
      return presentType(updated);
    });
  }

  // ---- certificates --------------------------------------------------------------------

  private readReach(user: AuthenticatedUser): Prisma.EmployeeWhereInput {
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    if (scope === null) throw new ForbiddenException('No reach.');
    return { AND: [{ tenantId: user.tenantId, isDeleted: false }, scope] };
  }

  private writeReach(user: AuthenticatedUser): Prisma.EmployeeWhereInput {
    const scope = employeeScopeWhere(user, SecurityPrivilege.WRITE);
    if (scope === null) throw new ForbiddenException('No reach.');
    return { AND: [{ tenantId: user.tenantId, isDeleted: false }, scope] };
  }

  async list(user: AuthenticatedUser, query: ListCertificationsDto) {
    const today = await this.today(user.tenantId);
    const manage = canManageCertifications(user);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const employee: Prisma.EmployeeWhereInput = query.mine
      ? { tenantId: user.tenantId, userId: user.userId }
      : this.readReach(user);
    const where: Prisma.EmployeeCertificationWhereInput = {
      tenantId: user.tenantId,
      employee,
      ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      ...(query.typeId ? { typeId: query.typeId } : {}),
    };
    // The state is computed from dates in the tenant zone, so it is filtered after the read.
    const rows = await this.prisma.employeeCertification.findMany({
      where,
      select: CERT_SELECT,
      orderBy: [
        { expiresOn: { sort: 'asc', nulls: 'last' } },
        { createdAt: 'desc' },
        { id: 'asc' },
      ],
      take: 2000,
    });
    const all = rows
      .map((r) => this.present(user, r, today, manage))
      .filter((r) => !query.state || r.state === query.state);
    return {
      items: all.slice((page - 1) * pageSize, page * pageSize),
      total: all.length,
      page,
      pageSize,
    };
  }

  private async visible(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.employeeCertification.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        OR: [
          { employee: { tenantId: user.tenantId, userId: user.userId } },
          { employee: this.readReach(user) },
        ],
      },
      select: CERT_SELECT,
    });
    if (!row) throw new NotFoundException('Certificate not found.');
    return row;
  }

  async get(user: AuthenticatedUser, id: string) {
    const row = await this.visible(user, id);
    return this.present(
      user,
      row,
      await this.today(user.tenantId),
      canManageCertifications(user),
    );
  }

  /** Resolve the holder: the caller, or (managers only) someone inside their write reach. */
  private async holderFor(user: AuthenticatedUser, employeeId?: string) {
    const own = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    if (!employeeId || employeeId === own?.id) {
      if (!own) throw new NotFoundException('Employee not found.');
      return own.id;
    }
    if (!canManageCertifications(user)) {
      throw new ForbiddenException({
        code: 'CERTIFICATION_NOT_YOURS',
        message: 'You can record certificates only for yourself.',
      });
    }
    const other = await this.prisma.employee.findFirst({
      where: { AND: [{ id: employeeId }, this.writeReach(user)] },
      select: { id: true },
    });
    if (!other) throw new NotFoundException('Employee not found.');
    return other.id;
  }

  private async checkEvidence(
    tenantId: string,
    employeeId: string,
    documentId: string | undefined,
    required: boolean,
  ) {
    if (!documentId) {
      if (required) {
        throw new BadRequestException({
          code: 'CERTIFICATION_EVIDENCE_REQUIRED',
          message: 'This certificate type needs a document as evidence.',
          fieldErrors: { evidenceDocumentId: ['Evidence is required.'] },
        });
      }
      return;
    }
    const link = await this.prisma.documentLink.findFirst({
      where: { tenantId, documentId, employeeId },
      select: { id: true },
    });
    if (!link) {
      throw new BadRequestException({
        code: 'CERTIFICATION_EVIDENCE_NOT_FOUND',
        message: "The evidence document is not one of the holder's documents.",
        fieldErrors: { evidenceDocumentId: ['Unknown document.'] },
      });
    }
  }

  private dates(
    dto: { issuedOn: string; expiresOn?: string },
    validityMonths: number | null,
  ) {
    for (const [field, value] of [
      ['issuedOn', dto.issuedOn],
      ['expiresOn', dto.expiresOn],
    ] as const) {
      if (value && !isRealDay(value)) {
        throw new BadRequestException({
          code: 'CERTIFICATION_INVALID_DATE',
          message: 'A date is not a calendar date.',
          fieldErrors: { [field]: ['Not a calendar date.'] },
        });
      }
    }
    const expiresOn =
      dto.expiresOn ??
      (validityMonths ? addMonths(dto.issuedOn, validityMonths) : null);
    if (expiresOn && expiresOn < dto.issuedOn) {
      throw new BadRequestException({
        code: 'CERTIFICATION_DATES_INVALID',
        message: 'The expiry date is before the issue date.',
        fieldErrors: { expiresOn: ['Before the issue date.'] },
      });
    }
    return { issuedOn: dto.issuedOn, expiresOn };
  }

  private numberFields(number: string | undefined) {
    const value = number?.trim();
    if (!value) return { numberEnc: null, numberLast4: null };
    return {
      numberEnc: this.secrets.encrypt(value),
      numberLast4: value.slice(-4),
    };
  }

  async create(user: AuthenticatedUser, dto: CreateCertificationDto) {
    const employeeId = await this.holderFor(user, dto.employeeId);
    const type = await this.prisma.certificationType.findFirst({
      where: { id: dto.typeId, tenantId: user.tenantId, isArchived: false },
      select: { id: true, validityMonths: true, requiresEvidence: true },
    });
    if (!type) throw new NotFoundException('Certificate type not found.');
    const days = this.dates(dto, type.validityMonths);
    await this.checkEvidence(
      user.tenantId,
      employeeId,
      dto.evidenceDocumentId,
      type.requiresEvidence,
    );
    return this.persist(user, {
      employeeId,
      typeId: type.id,
      issuer: dto.issuer?.trim() || null,
      number: dto.number,
      days,
      evidenceDocumentId: dto.evidenceDocumentId ?? null,
      renewedFromId: null,
      action: AUDIT.SUBMITTED,
    });
  }

  private async persist(
    user: AuthenticatedUser,
    input: {
      employeeId: string;
      typeId: string;
      issuer: string | null;
      number: string | undefined;
      days: { issuedOn: string; expiresOn: string | null };
      evidenceDocumentId: string | null;
      renewedFromId: string | null;
      action: string;
    },
  ) {
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const created = await tx.employeeCertification.create({
          data: {
            tenantId: user.tenantId,
            employeeId: input.employeeId,
            typeId: input.typeId,
            issuer: input.issuer,
            ...this.numberFields(input.number),
            issuedOn: toDateColumn(input.days.issuedOn),
            expiresOn: input.days.expiresOn
              ? toDateColumn(input.days.expiresOn)
              : null,
            evidenceDocumentId: input.evidenceDocumentId,
            renewedFromId: input.renewedFromId,
            createdById: user.userId,
          },
          select: { id: true },
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: input.action,
            entityType: 'EmployeeCertification',
            entityId: created.id,
            // Never the number itself: only that one was recorded.
            afterSnapshot: {
              employeeId: input.employeeId,
              typeId: input.typeId,
              issuedOn: input.days.issuedOn,
              expiresOn: input.days.expiresOn,
              hasNumber: Boolean(input.number?.trim()),
              renewedFromId: input.renewedFromId,
            },
          },
          tx,
        );
        return created.id;
      });
      return await this.get(user, id);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'CERTIFICATION_ALREADY_RENEWED',
          message: 'This certificate already has a renewal.',
        });
      }
      throw error;
    }
  }

  async renew(user: AuthenticatedUser, id: string, dto: RenewCertificationDto) {
    const previous = await this.visible(user, id);
    const isHolder = previous.employee.userId === user.userId;
    if (!isHolder) {
      // Someone else may renew only with manage rights inside their write reach.
      await this.holderFor(user, previous.employeeId);
    }
    if (previous.verification === 'REVOKED') {
      throw new ConflictException({
        code: 'CERTIFICATION_REVOKED',
        message: 'A revoked certificate cannot be renewed; record a new one.',
      });
    }
    if (previous.verification === 'PENDING') {
      throw new ConflictException({
        code: 'CERTIFICATION_NOT_VERIFIED',
        message: 'Only a verified certificate can be renewed.',
      });
    }
    if (previous.renewal || previous.supersededAt) {
      throw new ConflictException({
        code: 'CERTIFICATION_ALREADY_RENEWED',
        message: 'This certificate already has a renewal.',
      });
    }
    const type = await this.prisma.certificationType.findFirst({
      where: {
        id: previous.typeId,
        tenantId: user.tenantId,
        isArchived: false,
      },
      select: { validityMonths: true, requiresEvidence: true },
    });
    if (!type) {
      throw new ConflictException({
        code: 'CERTIFICATION_TYPE_ARCHIVED',
        message: 'This certificate type is archived.',
      });
    }
    const days = this.dates(dto, type.validityMonths);
    await this.checkEvidence(
      user.tenantId,
      previous.employeeId,
      dto.evidenceDocumentId,
      type.requiresEvidence,
    );
    return this.persist(user, {
      employeeId: previous.employeeId,
      typeId: previous.typeId,
      issuer: dto.issuer?.trim() || previous.issuer,
      number: dto.number,
      days,
      evidenceDocumentId: dto.evidenceDocumentId ?? null,
      renewedFromId: previous.id,
      action: AUDIT.RENEWED,
    });
  }

  /** A reviewer in write reach, never the holder. */
  private async reviewable(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.employeeCertification.findFirst({
      where: { id, tenantId: user.tenantId, employee: this.writeReach(user) },
      select: CERT_SELECT,
    });
    if (!row) throw new NotFoundException('Certificate not found.');
    if (row.employee.userId === user.userId) {
      throw new ForbiddenException({
        code: 'CERTIFICATION_SELF_REVIEW',
        message: 'You cannot verify or revoke your own certificate.',
      });
    }
    return row;
  }

  async verify(user: AuthenticatedUser, id: string) {
    const row = await this.reviewable(user, id);
    if (row.verification !== 'PENDING') {
      throw new ConflictException({
        code: 'CERTIFICATION_INVALID_STATE',
        message: 'Only a pending certificate can be verified.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const done = await tx.employeeCertification.updateMany({
        where: { id, tenantId: user.tenantId, verification: 'PENDING' },
        data: {
          verification: 'VERIFIED',
          verifiedById: user.userId,
          verifiedAt: now,
        },
      });
      if (done.count !== 1) {
        throw new ConflictException({
          code: 'CERTIFICATION_INVALID_STATE',
          message: 'The certificate changed; reload and try again.',
        });
      }
      // The renewal replaces the one before it only now that it is verified.
      if (row.renewedFromId) {
        await tx.employeeCertification.updateMany({
          where: { id: row.renewedFromId, tenantId: user.tenantId },
          data: { supersededAt: now },
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.VERIFIED,
          entityType: 'EmployeeCertification',
          entityId: id,
          beforeSnapshot: { verification: 'PENDING' },
          afterSnapshot: {
            verification: 'VERIFIED',
            supersedes: row.renewedFromId,
          },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async revoke(
    user: AuthenticatedUser,
    id: string,
    dto: RevokeCertificationDto,
  ) {
    const row = await this.reviewable(user, id);
    if (row.verification === 'REVOKED') {
      throw new ConflictException({
        code: 'CERTIFICATION_INVALID_STATE',
        message: 'Already revoked.',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.employeeCertification.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          verification: { in: ['PENDING', 'VERIFIED'] },
        },
        data: {
          verification: 'REVOKED',
          revokedById: user.userId,
          revokedAt: new Date(),
          revokeReason: dto.reason.trim(),
        },
      });
      if (done.count !== 1) {
        throw new ConflictException({
          code: 'CERTIFICATION_INVALID_STATE',
          message: 'The certificate changed; reload and try again.',
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.REVOKED,
          entityType: 'EmployeeCertification',
          entityId: id,
          beforeSnapshot: { verification: row.verification },
          afterSnapshot: { verification: 'REVOKED', reason: dto.reason.trim() },
        },
        tx,
      );
    });
    return this.get(user, id);
  }
}
