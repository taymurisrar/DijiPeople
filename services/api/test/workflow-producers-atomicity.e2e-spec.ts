import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import type { AuthenticatedUser } from '../src/common/interfaces/authenticated-request.interface';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ApprovalsService } from '../src/modules/approvals/approvals.service';
import { ApprovalMatrixResolverService } from '../src/modules/approvals/approval-matrix-resolver.service';
import { ClaimsService } from '../src/modules/claims/claims.service';
import { LoansService } from '../src/modules/loans/loans.service';
import { EmailService } from '../src/modules/notifications/email/email.service';
import { OutboxDispatcherService } from '../src/modules/outbox/outbox-dispatcher.service';
import { WorkflowDispatchService } from '../src/modules/workflows/workflow-dispatch.service';
import { WorkflowRuntimeService } from '../src/modules/workflows/workflow-runtime.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';

/**
 * DP-MASTER WP-03.S6 (residual producers).
 *
 * EVIDENCE CLASS: database-backed integration. The real LoansService and
 * ClaimsService run against real PostgreSQL, the real approvals engine and the
 * real transactional outbox. Only two things are substituted, both on purpose:
 * the approval-route resolver (which needs a configured approval matrix, not
 * the subject here) and the injected faults.
 *
 * Owner decision under test: with WORKFLOW_EXECUTION_MODE=durable the workflow
 * event is written in the producer's own transaction. A failure to enqueue
 * ROLLS THE BUSINESS CHANGE BACK (domain row, approval state and audit all
 * unchanged); a failure in delivery after commit never does.
 */
describeWithDatabase()(
  'Workflow producers: atomic durable enqueue (e2e, DB)',
  () => {
    jest.setTimeout(600_000);

    let moduleRef: TestingModule;
    let app: INestApplication;
    let prisma: PrismaService;
    let loans: LoansService;
    let claims: ClaimsService;
    let approvals: ApprovalsService;
    let resolver: ApprovalMatrixResolverService;
    let dispatch: WorkflowDispatchService;
    let outboxDispatcher: OutboxDispatcherService;
    let fixtures: DbFixtures;
    const suffix = randomUUID().slice(0, 6);
    const identityIds: string[] = [];

    let tenantId: string;
    let otherTenantId: string;
    let businessUnitId: string;
    let employeeId: string;
    let employeeUserId: string;
    let approverUserId: string;
    let approver: AuthenticatedUser;
    let otherTenantApprover: AuthenticatedUser;
    let claimTypeId: string;

    const asUser = (userId: string, tenant: string): AuthenticatedUser => ({
      userId,
      tenantId: tenant,
      email: `${userId}@example.test`,
      roleIds: [],
      roleKeys: ['admin'],
      permissionKeys: [],
    });

    const makeUser = async (tenant: string, bu: string, label: string) => {
      const email = `wp3b-${label}-${suffix}@example.test`;
      const identity = await prisma.identity.upsert({
        where: { email },
        update: {},
        create: { email, passwordHash: 'not-used-in-this-test' },
        select: { id: true },
      });
      identityIds.push(identity.id);
      const user = await prisma.user.create({
        data: {
          tenantId: tenant,
          businessUnitId: bu,
          firstName: 'Wp3b',
          lastName: label,
          email,
          passwordHash: 'not-used-in-this-test',
          identityId: identity.id,
        },
        select: { id: true },
      });
      return user.id;
    };

    const outboxFor = (aggregateId: string) =>
      prisma.outboxEvent.findMany({
        where: { tenantId, aggregateId, eventType: 'WORKFLOW_EVENT_RECEIVED' },
      });

    /** A SUBMITTED loan with a live one-step approval assigned to `approver`. */
    const submittedLoan = async () => {
      const loan = await prisma.loanRequest.create({
        data: {
          tenantId,
          employeeId,
          requestNumber: `LN-${randomUUID().slice(0, 10)}`,
          status: 'SUBMITTED',
          requestedAmount: new Prisma.Decimal(1200),
          outstandingBalance: new Prisma.Decimal(1200),
          currencyCode: 'PKR',
          installmentCount: 3,
          requestedStartDate: new Date('2027-01-01'),
          createdByUserId: employeeUserId,
        },
      });
      await prisma.$transaction((tx) =>
        approvals.createWorkflow(
          {
            user: asUser(employeeUserId, tenantId),
            moduleKey: 'loan',
            entityType: 'loanRequest',
            entityId: loan.id,
            title: `Loan ${loan.requestNumber}`,
            submittedForEmployeeId: employeeId,
            steps: [
              {
                sequence: 1,
                approvalMode: 'ANY_ONE',
                candidateUserIds: [approverUserId],
              },
            ],
          },
          tx,
        ),
      );
      return loan.id;
    };

    const draftLoan = async () => {
      const loan = await prisma.loanRequest.create({
        data: {
          tenantId,
          employeeId,
          requestNumber: `LN-${randomUUID().slice(0, 10)}`,
          status: 'DRAFT',
          requestedAmount: new Prisma.Decimal(1200),
          outstandingBalance: new Prisma.Decimal(1200),
          currencyCode: 'PKR',
          installmentCount: 3,
          requestedStartDate: new Date('2027-01-01'),
          createdByUserId: employeeUserId,
        },
      });
      return loan.id;
    };

    const activeLoan = async () => {
      const loan = await prisma.loanRequest.create({
        data: {
          tenantId,
          employeeId,
          requestNumber: `LN-${randomUUID().slice(0, 10)}`,
          status: 'ACTIVE',
          requestedAmount: new Prisma.Decimal(1200),
          approvedAmount: new Prisma.Decimal(1200),
          outstandingBalance: new Prisma.Decimal(1200),
          currencyCode: 'PKR',
          installmentCount: 3,
          requestedStartDate: new Date('2027-01-01'),
          createdByUserId: employeeUserId,
        },
      });
      return loan.id;
    };

    const claimWithLine = async (status: 'DRAFT' | 'SUBMITTED') => {
      const claim = await prisma.claimRequest.create({
        data: {
          tenantId,
          employeeId,
          status,
          title: `Claim ${suffix}`,
          submittedAmount: new Prisma.Decimal(100),
          approvedAmount: new Prisma.Decimal(100),
          currencyCode: 'PKR',
        },
      });
      await prisma.claimLineItem.create({
        data: {
          tenantId,
          claimRequestId: claim.id,
          employeeId,
          claimTypeId,
          transactionDate: new Date('2026-12-01'),
          amount: new Prisma.Decimal(100),
          approvedAmount: new Prisma.Decimal(100),
          currencyCode: 'PKR',
        },
      });
      return claim.id;
    };

    const claimApproval = async (claimId: string, steps = 1) => {
      await prisma.$transaction((tx) =>
        approvals.createWorkflow(
          {
            user: asUser(employeeUserId, tenantId),
            moduleKey: 'claim',
            entityType: 'claimRequest',
            entityId: claimId,
            title: `Claim ${claimId}`,
            submittedForEmployeeId: employeeId,
            steps: Array.from({ length: steps }, (_, i) => ({
              sequence: i + 1,
              approvalMode: 'ANY_ONE' as const,
              candidateUserIds: [approverUserId],
            })),
          },
          tx,
        ),
      );
    };

    const approvalStatus = async (moduleKey: string, entityId: string) =>
      (
        await prisma.approvalRequest.findFirstOrThrow({
          where: { tenantId, moduleKey, entityId },
          select: { status: true },
        })
      ).status;

    interface Case {
      name: string;
      /** Prepare a record; returns its id. */
      prepare: () => Promise<string>;
      run: (id: string, user?: AuthenticatedUser) => Promise<unknown>;
      status: (id: string) => Promise<string>;
      /** The approval request state the producer must also leave untouched. */
      approval?: (id: string) => Promise<string>;
      before: string;
      after: string;
      eventKey: string;
      auditAction: string;
    }

    const loanStatus = async (id: string) =>
      (
        await prisma.loanRequest.findFirstOrThrow({
          where: { id, tenantId },
          select: { status: true },
        })
      ).status;
    const claimStatus = async (id: string) =>
      (
        await prisma.claimRequest.findFirstOrThrow({
          where: { id, tenantId },
          select: { status: true },
        })
      ).status;

    const cases = (): Case[] => [
      {
        name: 'loan submit',
        prepare: draftLoan,
        run: (id, user = approver) => loans.submit(user, id),
        status: loanStatus,
        before: 'DRAFT',
        after: 'SUBMITTED',
        eventKey: 'LOAN_APPROVAL_REQUESTED',
        auditAction: 'LOAN_REQUEST_SUBMITTED',
      },
      {
        name: 'loan approve',
        prepare: submittedLoan,
        run: (id, user = approver) =>
          loans.approve(user, id, { approvedAmount: 1200 } as never),
        status: loanStatus,
        approval: (id) => approvalStatus('loan', id),
        before: 'SUBMITTED',
        after: 'ACTIVE',
        eventKey: 'LOAN_APPROVED',
        auditAction: 'LOAN_REQUEST_APPROVED',
      },
      {
        name: 'loan reject',
        prepare: submittedLoan,
        run: (id, user = approver) =>
          loans.reject(user, id, { reason: 'Not eligible' } as never),
        status: loanStatus,
        approval: (id) => approvalStatus('loan', id),
        before: 'SUBMITTED',
        after: 'REJECTED',
        eventKey: 'LOAN_REJECTED',
        auditAction: 'LOAN_REQUEST_REJECTED',
      },
      {
        name: 'loan settle',
        prepare: activeLoan,
        run: (id, user = approver) => loans.settle(user, id),
        status: loanStatus,
        before: 'ACTIVE',
        after: 'SETTLED',
        eventKey: 'LOAN_SETTLED',
        auditAction: 'LOAN_EARLY_SETTLED',
      },
      {
        name: 'claim submit',
        prepare: () => claimWithLine('DRAFT'),
        run: (id, user = approver) => claims.submitClaim(user, id),
        status: claimStatus,
        before: 'DRAFT',
        after: 'SUBMITTED',
        eventKey: 'CLAIM_APPROVAL_REQUESTED',
        auditAction: 'CLAIM_SUBMITTED',
      },
      {
        name: 'claim approve (final)',
        prepare: async () => {
          const id = await claimWithLine('SUBMITTED');
          await claimApproval(id);
          return id;
        },
        run: (id, user = approver) => claims.approveManager(user, id, {}),
        status: claimStatus,
        approval: (id) => approvalStatus('claim', id),
        before: 'SUBMITTED',
        after: 'PAYROLL_APPROVED',
        eventKey: 'CLAIM_APPROVED',
        auditAction: 'CLAIM_APPROVED',
      },
      {
        name: 'claim approve (intermediate step raises approval-requested)',
        prepare: async () => {
          const id = await claimWithLine('SUBMITTED');
          await claimApproval(id, 2);
          return id;
        },
        run: (id, user = approver) => claims.approveManager(user, id, {}),
        status: claimStatus,
        approval: async (id) =>
          `${await approvalStatus('claim', id)}/${
            (
              await prisma.approvalRequest.findFirstOrThrow({
                where: { tenantId, moduleKey: 'claim', entityId: id },
                select: { currentStepId: true },
              })
            ).currentStepId
          }`,
        before: 'SUBMITTED',
        after: 'MANAGER_APPROVED',
        eventKey: 'CLAIM_APPROVAL_REQUESTED',
        auditAction: 'CLAIM_APPROVAL_STEP_APPROVED',
      },
      {
        name: 'claim reject',
        prepare: async () => {
          const id = await claimWithLine('SUBMITTED');
          await claimApproval(id);
          return id;
        },
        run: (id, user = approver) =>
          claims.rejectClaim(user, id, { reason: 'Not covered' } as never),
        status: claimStatus,
        approval: (id) => approvalStatus('claim', id),
        before: 'SUBMITTED',
        after: 'REJECTED',
        eventKey: 'CLAIM_REJECTED',
        auditAction: 'CLAIM_REJECTED',
      },
    ];

    const auditCount = (entityId: string, action: string) =>
      prisma.auditLog.count({ where: { tenantId, entityId, action } });

    beforeAll(async () => {
      moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(EmailService)
        .useValue({})
        .compile();
      app = moduleRef.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({ whitelist: true, transform: true }),
      );
      await app.init();
      prisma = app.get(PrismaService);
      loans = app.get(LoansService);
      claims = app.get(ClaimsService);
      approvals = app.get(ApprovalsService);
      resolver = app.get(ApprovalMatrixResolverService);
      dispatch = app.get(WorkflowDispatchService);
      outboxDispatcher = app.get(OutboxDispatcherService);
      fixtures = new DbFixtures(prisma, 'wp3b');

      const tenant = await fixtures.createTenantWithBusinessUnit('wp3b');
      const other = await fixtures.createTenantWithBusinessUnit('wp3b-other');
      tenantId = tenant.id;
      otherTenantId = other.id;
      businessUnitId = tenant.businessUnitId;

      employeeUserId = await makeUser(tenantId, businessUnitId, 'emp');
      approverUserId = await makeUser(tenantId, businessUnitId, 'appr');
      const otherUserId = await makeUser(
        otherTenantId,
        other.businessUnitId,
        'other',
      );
      approver = asUser(approverUserId, tenantId);
      otherTenantApprover = asUser(otherUserId, otherTenantId);

      const employee = await prisma.employee.create({
        data: {
          tenantId,
          businessUnitId,
          userId: employeeUserId,
          employeeCode: `WP3B-${suffix}`,
          firstName: 'Wp3b',
          lastName: 'Employee',
          email: `wp3b-emp-${suffix}@example.test`,
          phone: '+97400000000',
          hireDate: new Date('2020-01-01T00:00:00.000Z'),
          employmentStatus: 'ACTIVE',
          workMode: 'HYBRID',
        },
        select: { id: true },
      });
      employeeId = employee.id;
      const claimType = await prisma.claimType.create({
        data: { tenantId, code: `WP3B-${suffix}`, name: 'WP3B claim type' },
        select: { id: true },
      });
      claimTypeId = claimType.id;
    });

    beforeEach(() => {
      process.env.WORKFLOW_EXECUTION_MODE = 'durable';
      jest.spyOn(resolver, 'resolveApprovalRoute').mockResolvedValue([
        {
          sequence: 1,
          approvalMode: 'ANY_ONE',
          approverRoleId: null,
          candidateUserIds: [approverUserId],
        },
      ] as never);
    });

    afterEach(() => {
      delete process.env.WORKFLOW_EXECUTION_MODE;
      jest.restoreAllMocks();
    });

    afterAll(async () => {
      try {
        await prisma.outboxEvent.deleteMany({
          where: { tenantId: { in: [tenantId, otherTenantId] } },
        });
        await fixtures.cleanup();
        await prisma.identity.deleteMany({
          where: { id: { in: identityIds } },
        });
      } finally {
        await app.close();
      }
    });

    describe.each(cases().map((c) => [c.name] as const))('%s', (name) => {
      const find = () => cases().find((c) => c.name === name) as Case;

      it('a failed enqueue rolls the business change back: record, approval and audit unchanged, no event', async () => {
        const c = find();
        const id = await c.prepare();
        const approvalBefore = c.approval ? await c.approval(id) : null;
        const auditBefore = await auditCount(id, c.auditAction);
        jest
          .spyOn(dispatch, 'enqueue')
          .mockRejectedValue(new Error('injected: outbox write failed'));

        await expect(c.run(id)).rejects.toThrow(
          'injected: outbox write failed',
        );

        expect(await c.status(id)).toBe(c.before);
        if (c.approval) expect(await c.approval(id)).toBe(approvalBefore);
        expect(await auditCount(id, c.auditAction)).toBe(auditBefore);
        expect(await outboxFor(id)).toHaveLength(0);
      });

      it('commits the change and exactly one durable event in the same transaction', async () => {
        const c = find();
        const id = await c.prepare();

        await c.run(id);

        expect(await c.status(id)).toBe(c.after);
        const events = await outboxFor(id);
        expect(events).toHaveLength(1);
        const payload = events[0].payload as Record<string, unknown>;
        expect(payload).toMatchObject({
          eventCode: c.eventKey,
          tenantId,
          relatedEntityId: id,
        });
        expect(typeof payload.transitionId).toBe('string');
        expect((payload.transitionId as string).length).toBeGreaterThan(0);
      });

      it('a replayed transition id adds no second event', async () => {
        const c = find();
        const id = await c.prepare();
        await c.run(id);
        const [stored] = await outboxFor(id);

        const replay = await prisma.$transaction((tx) =>
          dispatch.enqueue(tx, stored.payload as never),
        );

        expect(replay.deduplicated).toBe(true);
        expect(await outboxFor(id)).toHaveLength(1);
      });

      it('a delivery failure after commit never undoes the record', async () => {
        const c = find();
        const id = await c.prepare();
        await c.run(id);
        jest
          .spyOn(app.get(WorkflowRuntimeService), 'execute')
          .mockRejectedValue(new Error('injected: workflow delivery failed'));

        await outboxDispatcher.drain(50);

        expect(await c.status(id)).toBe(c.after);
        const [event] = await outboxFor(id);
        expect(event.status).not.toBe('PROCESSED');
        expect(await outboxFor(id)).toHaveLength(1);
      });

      it('is tenant-isolated: another tenant cannot act, and nothing is written', async () => {
        const c = find();
        const id = await c.prepare();

        await expect(c.run(id, otherTenantApprover)).rejects.toThrow();

        expect(await c.status(id)).toBe(c.before);
        expect(await outboxFor(id)).toHaveLength(0);
        expect(
          await prisma.outboxEvent.count({
            where: { tenantId: otherTenantId, aggregateId: id },
          }),
        ).toBe(0);
      });

      it('outside durable mode nothing is enqueued in the transaction', async () => {
        delete process.env.WORKFLOW_EXECUTION_MODE;
        const c = find();
        const id = await c.prepare();
        const enqueue = jest.spyOn(dispatch, 'enqueue');

        await c.run(id);

        expect(enqueue).not.toHaveBeenCalled();
        expect(await c.status(id)).toBe(c.after);
      });
    });
  },
);
