import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { EmailService } from '../src/modules/notifications/email/email.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import {
  buildWiredWorkflowEvent,
  type WiredWorkflowEventId,
} from '../src/modules/workflows/workflow-registry';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors } from './helpers/http-actors';

/**
 * DP-MASTER WP-03.S6.
 *
 * EVIDENCE CLASS: database-backed integration. Real PostgreSQL and the real
 * transactional outbox. The producers (leave, loans, claims, recruitment) all
 * write their workflow event through `NotificationsService
 * .enqueueWorkflowEventInTransaction(tx, ...)`; this proves that seam against a
 * real transaction, with a real domain write beside the event so that "the
 * event and the state commit or roll back together" is observed rather than
 * inferred. The per-producer wiring (the call is made with the producer's own
 * transaction client, after the domain write, before commit) is asserted by the
 * producers' unit specs.
 */
describeWithDatabase()(
  'Transactional workflow enqueue by producers (e2e, DB)',
  () => {
    jest.setTimeout(600_000);

    let moduleRef: TestingModule;
    let app: INestApplication;
    let prisma: PrismaService;
    let notifications: NotificationsService;
    let fixtures: DbFixtures;
    let actors: HttpActors;
    let tenantId: string;
    let organizationId: string;
    let originalName: string;
    const suffix = randomUUID().slice(0, 6);
    const eventIds: Record<
      'leave' | 'loan' | 'claim' | 'recruitment',
      WiredWorkflowEventId
    > = {
      leave: 'LEAVE_SUBMITTED_APPROVER',
      loan: 'LOAN_APPROVAL_REQUESTED',
      claim: 'CLAIM_APPROVAL_REQUESTED',
      recruitment: 'RECRUITMENT_STAGE_CHANGED',
    };

    /** One event per producer shape, each with its own stable transition id. */
    const eventFor = (
      producer: 'leave' | 'loan' | 'claim' | 'recruitment',
      transitionId: string,
    ) =>
      buildWiredWorkflowEvent(eventIds[producer], {
        tenantId,
        actorUserId: null,
        relatedEntityId: `${producer}-${suffix}`,
        transitionId,
        metadata: {},
      });

    const eventCount = () =>
      prisma.outboxEvent.count({
        where: { tenantId, eventType: 'WORKFLOW_EVENT_RECEIVED' },
      });

    const orgName = async () =>
      (
        await prisma.organization.findUniqueOrThrow({
          where: { id: organizationId },
          select: { name: true },
        })
      ).name;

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
      notifications = app.get(NotificationsService);
      fixtures = new DbFixtures(prisma, 'wftx');
      actors = new HttpActors(app, suffix);
      const tenant = await fixtures.createTenant('wftx');
      tenantId = tenant.id;
      organizationId = await fixtures.createOrganization(tenantId);
      originalName = await orgName();
    });

    beforeEach(async () => {
      process.env.WORKFLOW_EXECUTION_MODE = 'durable';
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.organization.update({
        where: { id: organizationId },
        data: { name: originalName },
      });
    });

    afterEach(() => {
      delete process.env.WORKFLOW_EXECUTION_MODE;
    });

    afterAll(async () => {
      try {
        await prisma.outboxEvent.deleteMany({ where: { tenantId } });
        await actors.cleanup();
        await fixtures.cleanup();
      } finally {
        await app.close();
      }
    });

    describe.each(['leave', 'loan', 'claim', 'recruitment'] as const)(
      '%s producer shape',
      (producer) => {
        it('a rolled-back transaction leaves neither the state change nor the event', async () => {
          await expect(
            prisma.$transaction(async (tx) => {
              await tx.organization.update({
                where: { id: organizationId },
                data: { name: `${originalName}-${producer}-rolled-back` },
              });
              const enqueued =
                await notifications.enqueueWorkflowEventInTransaction(
                  tx,
                  eventFor(producer, `rollback:${producer}`),
                );
              expect(enqueued).toBe(true);
              throw new Error('the business change failed');
            }),
          ).rejects.toThrow('the business change failed');

          expect(await eventCount()).toBe(0);
          expect(await orgName()).toBe(originalName);
        });

        it('a fault after the domain write and the enqueue, before commit, leaves no event', async () => {
          // The failing statement is the LAST thing in the transaction, after
          // both writes: this is the crash window the post-commit path had.
          await expect(
            prisma.$transaction(async (tx) => {
              await tx.organization.update({
                where: { id: organizationId },
                data: { name: `${originalName}-${producer}-fault` },
              });
              await notifications.enqueueWorkflowEventInTransaction(
                tx,
                eventFor(producer, `fault:${producer}`),
              );
              await tx.$executeRaw`SELECT 1/0`;
            }),
          ).rejects.toThrow();

          expect(await eventCount()).toBe(0);
          expect(await orgName()).toBe(originalName);
        });

        it('a committed transaction leaves the state and exactly one event; a replayed transition id adds none', async () => {
          const id = `commit:${producer}`;
          const run = () =>
            prisma.$transaction(async (tx) => {
              await tx.organization.update({
                where: { id: organizationId },
                data: { name: `${originalName}-${producer}-committed` },
              });
              return notifications.enqueueWorkflowEventInTransaction(
                tx,
                eventFor(producer, id),
              );
            });

          expect(await run()).toBe(true);
          expect(await orgName()).toBe(`${originalName}-${producer}-committed`);
          expect(await eventCount()).toBe(1);

          // A retried request announces the same transition again.
          expect(await run()).toBe(true);
          expect(await eventCount()).toBe(1);
        });
      },
    );

    it('outside durable mode nothing is written in the transaction and the caller is told to dispatch after commit', async () => {
      delete process.env.WORKFLOW_EXECUTION_MODE;
      const enqueued = await prisma.$transaction((tx) =>
        notifications.enqueueWorkflowEventInTransaction(
          tx,
          eventFor('leave', 'inline:leave'),
        ),
      );
      expect(enqueued).toBe(false);
      expect(await eventCount()).toBe(0);
    });

    it('a transition with no stable id is not enqueued (it runs inline, never under an invented identity)', async () => {
      const enqueued = await prisma.$transaction((tx) =>
        notifications.enqueueWorkflowEventInTransaction(
          tx,
          eventFor('claim', '  '),
        ),
      );
      expect(enqueued).toBe(false);
      expect(await eventCount()).toBe(0);
    });

    it('a failing event never undoes the committed originating record', async () => {
      // The event is durable and independent: whatever happens to its delivery
      // later (retry, failure queue), the record that caused it stays.
      await prisma.$transaction(async (tx) => {
        await tx.organization.update({
          where: { id: organizationId },
          data: { name: `${originalName}-kept` },
        });
        await notifications.enqueueWorkflowEventInTransaction(
          tx,
          eventFor('loan', 'kept:loan'),
        );
      });
      await prisma.outboxEvent.updateMany({
        where: { tenantId },
        data: { status: 'FAILED', lastError: 'delivery failed permanently' },
      });
      expect(await orgName()).toBe(`${originalName}-kept`);
      expect(await eventCount()).toBe(1);
    });
  },
);
