import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import { TenantEntitlementService } from '../../common/security/tenant-entitlement.service';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  AccessProvisioningAttemptStatus,
  AccessProvisioningOperation,
  AccessRequestStatus,
  Prisma,
} from '@prisma/client';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SecretEncryptionService } from '../../common/security/secret-encryption.service';
import { AuditService } from '../audit/audit.service';
import { AccessRequestsService } from './access-requests.service';
import {
  AccessProvisioningRegistry,
  type ProvisioningOutcome,
} from './access-provisioning.providers';
import type {
  CreateProvisioningCredentialDto,
  DispatchProvisioningDto,
  ProvisioningCallbackDto,
} from './dto/access-provisioning.dto';

/*
 * DP-MASTER WP-14.S6. Carries an approved access change out through an adapter, and takes the
 * provider's signed confirmation back.
 *
 * - One ATTEMPT row per try. All tries at the same request and operation share an idempotency
 *   key, so a provider that already applied the change recognises the retry.
 * - An outcome is one of CONFIRMED / FAILED / PENDING / UNCERTAIN. UNCERTAIN (a timeout, a
 *   lost response, an adapter that threw) is never read as success: the request stays where it
 *   is, the attempt is visibly uncertain, and it can be retried or confirmed by a person.
 * - The request moves to PROVISIONED / REVOKED only through AccessRequestsService (one
 *   conditional update, event and audit rows in the same transaction); this service never
 *   writes request state itself.
 * - The callback is the one unauthenticated route. It is bound to a credential that is scoped
 *   to one provider in one tenant, signed with a secret stored encrypted and shown once,
 *   limited to a five-minute clock window, and each nonce is accepted once.
 * - Adapters are given ids and a resource code, never names or content, and no adapter can
 *   switch on content capture.
 */
const AUDIT = {
  DISPATCHED: 'ACCESS_PROVISIONING_DISPATCHED',
  SETTLED: 'ACCESS_PROVISIONING_SETTLED',
  CREDENTIAL_CREATED: 'ACCESS_PROVISIONING_CREDENTIAL_CREATED',
  CREDENTIAL_REVOKED: 'ACCESS_PROVISIONING_CREDENTIAL_REVOKED',
} as const;

const CLOCK_WINDOW_SECONDS = 300;
const ATTEMPT_SELECT = {
  id: true,
  requestId: true,
  operation: true,
  providerKey: true,
  attemptNo: true,
  status: true,
  externalReference: true,
  failureReason: true,
  startedAt: true,
  settledAt: true,
} satisfies Prisma.AccessProvisioningAttemptSelect;

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/** What the provider signs; every field that decides the result is in it. */
export function canonicalCallback(input: {
  credentialId: string;
  timestamp: number;
  nonce: string;
  attemptId: string;
  outcome: string;
  reference?: string;
  reason?: string;
}): string {
  return [
    input.credentialId,
    String(input.timestamp),
    input.nonce,
    input.attemptId,
    input.outcome,
    input.reference ?? '',
    input.reason ?? '',
  ].join('.');
}

export function signCallback(
  secret: string,
  input: Parameters<typeof canonicalCallback>[0],
): string {
  return createHmac('sha256', secret)
    .update(canonicalCallback(input))
    .digest('hex');
}

@Injectable()
export class AccessProvisioningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly requests: AccessRequestsService,
    private readonly registry: AccessProvisioningRegistry,
    private readonly secrets: SecretEncryptionService,
    private readonly entitlements: TenantEntitlementService,
  ) {}

  providers() {
    return { items: this.registry.available() };
  }

  async listAttempts(user: AuthenticatedUser, requestId: string) {
    // The request must be one the caller can see at all; the attempts follow it.
    await this.requests.detail(user, requestId);
    const items = await this.prisma.accessProvisioningAttempt.findMany({
      where: { tenantId: user.tenantId, requestId },
      orderBy: [{ operation: 'asc' }, { attemptNo: 'asc' }],
      select: ATTEMPT_SELECT,
    });
    return { items };
  }

  /** Apply an outcome to the attempt row (and the request when it is final). */
  private async settle(
    tenantId: string,
    attempt: {
      id: string;
      requestId: string;
      operation: AccessProvisioningOperation;
      providerKey: string;
    },
    outcome: ProvisioningOutcome,
    actorUserId: string | null,
  ) {
    const status: AccessProvisioningAttemptStatus =
      outcome.kind === 'CONFIRMED'
        ? AccessProvisioningAttemptStatus.CONFIRMED
        : outcome.kind === 'FAILED'
          ? AccessProvisioningAttemptStatus.FAILED
          : outcome.kind === 'UNCERTAIN'
            ? AccessProvisioningAttemptStatus.UNCERTAIN
            : AccessProvisioningAttemptStatus.PENDING;
    const final = status !== AccessProvisioningAttemptStatus.PENDING;
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.accessProvisioningAttempt.updateMany({
        where: {
          id: attempt.id,
          tenantId,
          // Only an unanswered or uncertain attempt can still be settled.
          status: {
            in: [
              AccessProvisioningAttemptStatus.PENDING,
              AccessProvisioningAttemptStatus.UNCERTAIN,
            ],
          },
        },
        data: {
          status,
          settledAt: final ? new Date() : null,
          externalReference:
            outcome.kind === 'CONFIRMED' ? outcome.externalReference : null,
          failureReason:
            outcome.kind === 'FAILED' || outcome.kind === 'UNCERTAIN'
              ? outcome.reason
              : null,
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'ACCESS_ATTEMPT_ALREADY_SETTLED',
          message: 'This provisioning attempt has already been settled.',
        });
      }
      await this.audit.log(
        {
          tenantId,
          actorUserId,
          action: AUDIT.SETTLED,
          entityType: 'AccessProvisioningAttempt',
          entityId: attempt.id,
          beforeSnapshot: { status: 'PENDING_OR_UNCERTAIN' },
          afterSnapshot: { status, provider: attempt.providerKey },
        },
        tx,
      );
    });
    if (outcome.kind === 'CONFIRMED') {
      await this.requests.settleFromProvider(
        tenantId,
        attempt.requestId,
        {
          kind: 'CONFIRMED',
          operation: attempt.operation,
          reference: outcome.externalReference,
        },
        attempt.providerKey,
      );
    } else if (outcome.kind === 'FAILED') {
      await this.requests.settleFromProvider(
        tenantId,
        attempt.requestId,
        { kind: 'FAILED', reason: outcome.reason },
        attempt.providerKey,
      );
    }
  }

  /**
   * Send the change to the resource's provider. A retry after an uncertain or failed attempt
   * is a new attempt with the SAME idempotency key; an attempt still waiting for an answer
   * blocks a new one.
   */
  async dispatch(user: AuthenticatedUser, dto: DispatchProvisioningDto) {
    const row = await this.requests.assertMayProvision(user, dto.requestId);
    const operation = dto.operation as AccessProvisioningOperation;
    const expected =
      operation === 'PROVISION'
        ? AccessRequestStatus.PROVISION_PENDING
        : AccessRequestStatus.REVOKE_PENDING;
    if (row.status !== expected) {
      throw new ConflictException({
        code: 'ACCESS_REQUEST_STATE_CHANGED',
        message: `This request is now ${row.status.replace(/_/g, ' ').toLowerCase()}; reload it.`,
      });
    }
    const provider = this.registry.get(row.resource.providerKey);
    if (!provider) {
      throw new ConflictException({
        code: 'ACCESS_PROVIDER_UNAVAILABLE',
        message: 'This resource names a provider that is not available.',
      });
    }
    const idempotencyKey = `${row.id}:${operation}`;
    const last = await this.prisma.accessProvisioningAttempt.findFirst({
      where: { tenantId: user.tenantId, requestId: row.id, operation },
      orderBy: { attemptNo: 'desc' },
      select: { attemptNo: true, status: true },
    });
    if (last?.status === AccessProvisioningAttemptStatus.PENDING) {
      throw new ConflictException({
        code: 'ACCESS_ATTEMPT_IN_FLIGHT',
        message: 'The last attempt is still waiting for an answer.',
      });
    }
    const attemptNo = (last?.attemptNo ?? 0) + 1;
    let attemptId: string;
    try {
      attemptId = await this.prisma.$transaction(async (tx) => {
        const created = await tx.accessProvisioningAttempt.create({
          data: {
            tenantId: user.tenantId,
            requestId: row.id,
            operation,
            providerKey: provider.key,
            idempotencyKey,
            attemptNo,
            requestedById: user.userId,
          },
          select: { id: true },
        });
        await this.audit.log(
          {
            tenantId: user.tenantId,
            actorUserId: user.userId,
            action: AUDIT.DISPATCHED,
            entityType: 'AccessProvisioningAttempt',
            entityId: created.id,
            beforeSnapshot: null,
            afterSnapshot: {
              requestId: row.id,
              operation,
              attemptNo,
              provider: provider.key,
            },
          },
          tx,
        );
        return created.id;
      });
    } catch (error) {
      // Two people sent it at the same moment: the second finds the attempt already taken.
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          code: 'ACCESS_ATTEMPT_IN_FLIGHT',
          message: 'The last attempt is still waiting for an answer.',
        });
      }
      throw error;
    }

    let outcome: ProvisioningOutcome;
    try {
      outcome = await provider.execute({
        tenantId: user.tenantId,
        attemptId,
        attemptNo,
        operation,
        idempotencyKey,
        resourceKey: row.resource.key,
        subjectId: row.employeeId,
        config: await this.configOf(user.tenantId, row.resourceId),
      });
    } catch {
      // An adapter that throws may or may not have applied the change: never success.
      outcome = {
        kind: 'UNCERTAIN',
        reason:
          'The provider did not answer; the change may or may not have been applied.',
      };
    }
    await this.settle(
      user.tenantId,
      {
        id: attemptId,
        requestId: row.id,
        operation,
        providerKey: provider.key,
      },
      outcome,
      user.userId,
    );
    return this.listAttempts(user, row.id);
  }

  private async configOf(tenantId: string, resourceId: string) {
    const found = await this.prisma.accessResource.findFirst({
      where: { id: resourceId, tenantId },
      select: { providerConfig: true },
    });
    return (found?.providerConfig ?? null) as Record<string, unknown> | null;
  }

  /* ---------- credentials ---------- */

  async createCredential(
    user: AuthenticatedUser,
    dto: CreateProvisioningCredentialDto,
  ) {
    if (!this.registry.get(dto.providerKey)) {
      throw new ConflictException({
        code: 'ACCESS_PROVIDER_UNKNOWN',
        message: 'That provisioning provider is not available.',
      });
    }
    const secret = randomBytes(32).toString('hex');
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.accessProvisioningCredential.create({
        data: {
          tenantId: user.tenantId,
          providerKey: dto.providerKey,
          label: dto.label,
          encryptedSecret: this.secrets.encrypt(secret),
          createdById: user.userId,
        },
        select: { id: true, providerKey: true, label: true, createdAt: true },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CREDENTIAL_CREATED,
          entityType: 'AccessProvisioningCredential',
          entityId: row.id,
          beforeSnapshot: null,
          // The secret is never audited.
          afterSnapshot: { providerKey: row.providerKey, label: row.label },
        },
        tx,
      );
      return row;
    });
    // The only time the secret leaves the server.
    return { ...created, secret };
  }

  async listCredentials(user: AuthenticatedUser) {
    const items = await this.prisma.accessProvisioningCredential.findMany({
      where: { tenantId: user.tenantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: {
        id: true,
        providerKey: true,
        label: true,
        createdAt: true,
        revokedAt: true,
      },
    });
    return { items };
  }

  async revokeCredential(user: AuthenticatedUser, id: string) {
    const found = await this.prisma.accessProvisioningCredential.findFirst({
      where: { id, tenantId: user.tenantId },
      select: { id: true, revokedAt: true },
    });
    if (!found) throw new NotFoundException('Credential not found.');
    if (found.revokedAt) return { id, revoked: true };
    await this.prisma.$transaction(async (tx) => {
      await tx.accessProvisioningCredential.updateMany({
        where: { id, tenantId: user.tenantId, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: user.userId },
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CREDENTIAL_REVOKED,
          entityType: 'AccessProvisioningCredential',
          entityId: id,
          beforeSnapshot: { revoked: false },
          afterSnapshot: { revoked: true },
        },
        tx,
      );
    });
    return { id, revoked: true };
  }

  /* ---------- the signed callback ---------- */

  private unauthorized(): never {
    // One answer for every reason (no credential, revoked, bad signature, stale clock), so
    // the response tells a caller nothing about which part was wrong or which tenant exists.
    throw new UnauthorizedException({
      code: 'ACCESS_CALLBACK_REJECTED',
      message: 'The callback was not accepted.',
    });
  }

  async callback(dto: ProvisioningCallbackDto, now: Date = new Date()) {
    const credential = await this.prisma.accessProvisioningCredential.findFirst(
      {
        where: { id: dto.credentialId, revokedAt: null },
        select: {
          id: true,
          tenantId: true,
          providerKey: true,
          encryptedSecret: true,
        },
      },
    );
    if (!credential) this.unauthorized();
    const skew = Math.abs(Math.floor(now.getTime() / 1000) - dto.timestamp);
    if (skew > CLOCK_WINDOW_SECONDS) this.unauthorized();
    let secret: string;
    try {
      secret = this.secrets.decrypt(credential.encryptedSecret);
    } catch {
      return this.unauthorized();
    }
    const expected = Buffer.from(signCallback(secret, dto), 'hex');
    const given = Buffer.from(dto.signature, 'hex');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      this.unauthorized();
    }

    // Authentic. A tenant that no longer holds the module gets the same refusal, so the
    // public route cannot keep a lapsed module's workflow moving.
    if ((await this.entitlements.mode()) === 'ENFORCE') {
      const decision = await this.entitlements.decide(credential.tenantId, [
        TENANT_FEATURE_KEYS.WORK_MANAGEMENT,
      ]);
      if (!decision.allowed) this.unauthorized();
    }

    // The attempt must be in the credential's own tenant and provider: a
    // credential confirms its own provider's attempts and nothing else.
    const attempt = await this.prisma.accessProvisioningAttempt.findFirst({
      where: {
        id: dto.attemptId,
        tenantId: credential.tenantId,
        providerKey: credential.providerKey,
      },
      select: {
        id: true,
        requestId: true,
        operation: true,
        providerKey: true,
        status: true,
      },
    });
    if (!attempt) this.unauthorized();

    // Each nonce once. A captured callback played again lands here.
    try {
      await this.prisma.accessProvisioningCallback.create({
        data: {
          tenantId: credential.tenantId,
          credentialId: credential.id,
          nonce: dto.nonce,
          attemptId: attempt.id,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          code: 'ACCESS_CALLBACK_REPLAY',
          message: 'This callback was already received.',
        });
      }
      throw error;
    }

    const wanted =
      dto.outcome === 'CONFIRMED'
        ? AccessProvisioningAttemptStatus.CONFIRMED
        : AccessProvisioningAttemptStatus.FAILED;
    if (attempt.status === wanted)
      return { status: attempt.status, settled: false };
    if (
      attempt.status !== AccessProvisioningAttemptStatus.PENDING &&
      attempt.status !== AccessProvisioningAttemptStatus.UNCERTAIN
    ) {
      throw new ConflictException({
        code: 'ACCESS_ATTEMPT_ALREADY_SETTLED',
        message: 'This provisioning attempt has already been settled.',
      });
    }
    const outcome: ProvisioningOutcome =
      dto.outcome === 'CONFIRMED'
        ? {
            kind: 'CONFIRMED',
            externalReference:
              (dto.reference ?? '').trim() || attempt.id.slice(0, 8),
          }
        : {
            kind: 'FAILED',
            reason:
              (dto.reason ?? '').trim() || 'The provider reported a failure.',
          };
    await this.settle(credential.tenantId, attempt, outcome, null);
    return { status: wanted, settled: true };
  }
}
