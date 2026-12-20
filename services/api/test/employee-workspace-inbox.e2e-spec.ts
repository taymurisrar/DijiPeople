/* eslint-disable @typescript-eslint/no-unsafe-member-access -- supertest response bodies are untyped JSON */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TenantEntitlementService } from '../src/common/security/tenant-entitlement.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { roleActor } from './helpers/role-actors';

/**
 * WP-13.S1 (employee workspace + unified inbox work feed) and WP-22.S1 (bulk
 * inbox status), against real PostgreSQL through the real guards.
 *
 * Fixture: tenant A (plan sells everything used here) holds an approver, a peer
 * and a frontline employee; tenant B holds one approver; tenant C sits on a plan
 * that does not sell `leave`. The enforcement mode is stubbed to ENFORCE on this
 * app's own entitlement service instance, the same way entitlement-enforce does,
 * so no global setting is written.
 */
describeWithDatabase()('Employee workspace and unified inbox (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  const suffix = randomUUID().slice(0, 6);
  const planIds: string[] = [];
  const approvalIds: string[] = [];
  const notificationIds: string[] = [];
  const employeeIds: string[] = [];
  let eventCode = '';

  let approverA: HttpActor;
  let peerA: HttpActor;
  let frontlineA: HttpActor;
  let approverB: HttpActor;
  let approverC: HttpActor;
  let tenantA = '';
  let tenantC = '';
  const notif: Record<string, string> = {};

  const KEYS_BASE = ['dashboard.view', 'inbox.read', 'inbox.markRead'];
  const GRANTS = [
    {
      entityKey: ENTITY_KEYS.USER_PREFERENCES,
      privileges: [SecurityPrivilege.READ, SecurityPrivilege.WRITE],
    },
  ];

  const call = (
    method: 'get' | 'post',
    actor: HttpActor,
    path: string,
    body?: unknown,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body === undefined ? req : req.send(body as object);
  };

  async function plan(label: string, features: string[]) {
    const created = await prisma.plan.create({
      data: {
        key: `ws-${label}-${suffix}`,
        name: `Workspace ${label}`,
        features: {
          create: features.map((featureKey) => ({
            featureKey,
            isEnabled: true,
          })),
        },
      },
      select: { id: true },
    });
    planIds.push(created.id);
    return created.id;
  }

  async function tenant(label: string, planId: string) {
    const t = await fixtures.createTenant(label);
    const org = await fixtures.createOrganization(t.id);
    const unit = await fixtures.createBusinessUnit(t.id, org);
    await prisma.subscription.create({
      data: { tenantId: t.id, planId, status: 'ACTIVE', startDate: new Date() },
    });
    return { id: t.id, unit };
  }

  async function linkEmployee(
    tenantId: string,
    unit: string,
    actor: HttpActor,
    code: string,
  ) {
    const e = await prisma.employee.create({
      data: {
        tenantId,
        businessUnitId: unit,
        userId: actor.id,
        employeeCode: `${code}-${suffix}`,
        firstName: 'Work',
        lastName: code,
        phone: '000',
        hireDate: new Date('2024-01-01'),
      },
      select: { id: true },
    });
    employeeIds.push(e.id);
  }

  async function approval(
    tenantId: string,
    moduleKey: string,
    title: string,
    submittedBy: HttpActor,
    assignees: HttpActor[],
  ) {
    const entityId = randomUUID();
    const req = await prisma.approvalRequest.create({
      data: {
        tenantId,
        moduleKey,
        entityType: `${moduleKey}Request`,
        entityId,
        title,
        submittedByUserId: submittedBy.id,
        status: 'PENDING',
      },
      select: { id: true },
    });
    approvalIds.push(req.id);
    const step = await prisma.approvalStep.create({
      data: {
        tenantId,
        approvalRequestId: req.id,
        stepOrder: 1,
        stepName: 'Review',
        approverResolverType: 'CUSTOM_USER',
      },
      select: { id: true },
    });
    for (const assignee of assignees) {
      await prisma.approvalAssignment.create({
        data: {
          tenantId,
          approvalRequestId: req.id,
          approvalStepId: step.id,
          assignedToUserId: assignee.id,
        },
      });
    }
    return { id: req.id, entityId };
  }

  async function notification(
    key: string,
    tenantId: string,
    recipient: HttpActor,
    relatedEntityId?: string,
  ) {
    const row = await prisma.notification.create({
      data: {
        tenantId,
        recipientUserId: recipient.id,
        eventCode,
        category: 'SYSTEM',
        title: `Notice ${key}`,
        status: 'UNREAD',
        ...(relatedEntityId ? { relatedEntityId } : {}),
      },
      select: { id: true },
    });
    notificationIds.push(row.id);
    notif[key] = row.id;
  }

  const statusOf = async (key: string) =>
    (
      await prisma.notification.findUniqueOrThrow({
        where: { id: notif[key] },
        select: { status: true },
      })
    ).status;

  let approvalA: { id: string; entityId: string };
  let approvalB: { id: string; entityId: string };

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);
    fixtures = new DbFixtures(prisma, 'ws-inbox');
    actors = new HttpActors(app, suffix);
    jest
      .spyOn(app.get(TenantEntitlementService), 'mode')
      .mockResolvedValue('ENFORCE');

    // A seeded catalog event: the notification row only needs a valid code.
    const event = await prisma.notificationEvent.findFirstOrThrow({
      select: { code: true },
    });
    eventCode = event.code;

    const fullPlan = await plan('full', [
      'leave',
      'attendance',
      'onboarding',
      'work-management',
      'notifications',
      'timesheets',
      'payroll',
    ]);
    const noLeavePlan = await plan('noleave', [
      'attendance',
      'notifications',
      'timesheets',
    ]);
    const a = await tenant('wsa', fullPlan);
    const b = await tenant('wsb', fullPlan);
    const c = await tenant('wsc', noLeavePlan);
    tenantA = a.id;
    tenantC = c.id;

    const approverKeys = [
      ...KEYS_BASE,
      'approvals.readAssigned',
      'attendance.read',
      'leave-requests.create',
      'onboarding.read',
    ];
    const mk = (
      t: { id: string; unit: string },
      label: string,
      keys: string[],
    ) =>
      roleActor(prisma, actors, {
        tenantId: t.id,
        unit: t.unit,
        label,
        suffix,
        keys,
        grants: GRANTS,
      });
    approverA = await mk(a, 'apra', approverKeys);
    peerA = await mk(a, 'peera', approverKeys);
    frontlineA = await mk(a, 'fronta', [...KEYS_BASE, 'attendance.read']);
    approverB = await mk(b, 'aprb', approverKeys);
    approverC = await mk(c, 'aprc', approverKeys);
    await linkEmployee(a.id, a.unit, approverA, 'apra');
    await linkEmployee(a.id, a.unit, frontlineA, 'fronta');
    await linkEmployee(c.id, c.unit, approverC, 'aprc');

    approvalA = await approval(a.id, 'claim', 'Claim for approverA', peerA, [
      approverA,
    ]);
    // Same tenant, different assignee: approverA must never see it.
    await approval(a.id, 'claim', 'Claim for peerA', approverA, [peerA]);
    approvalB = await approval(b.id, 'claim', 'Claim in tenant B', approverB, [
      approverB,
    ]);
    // Tenant C: one approval in a module its plan sells, one in a module it does not.
    await approval(c.id, 'claim', 'Claim in C', approverC, [approverC]);
    await approval(c.id, 'leave', 'Leave in C', approverC, [approverC]);

    await notification('own', a.id, approverA, approvalA.entityId);
    await notification('own2', a.id, approverA);
    await notification('peer', a.id, peerA);
    await notification('foreign', b.id, approverB);
  });

  afterAll(async () => {
    await prisma.notificationInteractionLog.deleteMany({
      where: { notificationId: { in: notificationIds } },
    });
    await prisma.notificationRecipient.deleteMany({
      where: { notificationId: { in: notificationIds } },
    });
    await prisma.notification.deleteMany({
      where: { id: { in: notificationIds } },
    });
    await prisma.approvalAction.deleteMany({
      where: { approvalRequestId: { in: approvalIds } },
    });
    await prisma.approvalAssignment.deleteMany({
      where: { approvalRequestId: { in: approvalIds } },
    });
    await prisma.approvalStep.deleteMany({
      where: { approvalRequestId: { in: approvalIds } },
    });
    await prisma.approvalRequest.deleteMany({
      where: { id: { in: approvalIds } },
    });
    await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
    await prisma.subscription.deleteMany({
      where: { planId: { in: planIds } },
    });
    await prisma.planFeature.deleteMany({ where: { planId: { in: planIds } } });
    await prisma.plan.deleteMany({ where: { id: { in: planIds } } });
    await actors.cleanup();
    await fixtures.cleanup();
    await app.close();
  });

  describe('GET /inbox/work', () => {
    it("returns only the caller's own pending approvals, with unread state", async () => {
      const res = await call('get', approverA, '/inbox/work');
      expect(res.status).toBe(200);
      const keys = res.body.items.map((item: { key: string }) => item.key);
      expect(keys).toEqual([`approval:${approvalA.id}`]);
      expect(res.body.items[0].unread).toBe(true);
      expect(res.body.total).toBe(1);
      expect(res.body.unreadCount).toBe(1);
    });

    it('never shows another assignee, another tenant, or a foreign id', async () => {
      const mine = await call('get', approverA, '/inbox/work');
      expect(JSON.stringify(mine.body)).not.toContain(approvalB.id);
      const theirs = await call('get', approverB, '/inbox/work');
      expect(theirs.status).toBe(200);
      expect(theirs.body.items.map((i: { key: string }) => i.key)).toEqual([
        `approval:${approvalB.id}`,
      ]);
    });

    it('gives a caller without approvals privileges an empty queue, not an error', async () => {
      const res = await call('get', frontlineA, '/inbox/work');
      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([]);
      expect(res.body.total).toBe(0);
    });

    it('drops approvals from a module the tenant plan does not sell (ENFORCE)', async () => {
      const res = await call('get', approverC, '/inbox/work');
      expect(res.status).toBe(200);
      const titles = res.body.items.map((i: { title: string }) => i.title);
      expect(titles).toEqual(['Claim in C']);
    });

    it('rejects unknown parameters and bad values', async () => {
      expect((await call('get', approverA, '/inbox/work?foo=1')).status).toBe(
        400,
      );
      expect(
        (await call('get', approverA, '/inbox/work?kind=bogus')).status,
      ).toBe(400);
      expect(
        (await call('get', approverA, '/inbox/work?pageSize=500')).status,
      ).toBe(400);
    });

    it('filters to unread and pages a single kind', async () => {
      const unread = await call('get', approverA, '/inbox/work?unread=true');
      expect(unread.body.items).toHaveLength(1);
      const paged = await call(
        'get',
        approverA,
        '/inbox/work?kind=approval&page=2&pageSize=1',
      );
      expect(paged.status).toBe(200);
      expect(paged.body.items).toEqual([]);
      expect(paged.body.total).toBe(1);
    });
  });

  describe('POST /inbox/bulk', () => {
    it("updates only the caller's own rows and answers NOT_FOUND for the rest", async () => {
      const missing = randomUUID();
      const res = await call('post', approverA, '/inbox/bulk', {
        ids: [notif.own, notif.peer, notif.foreign, missing],
        status: 'READ',
      });
      expect(res.status).toBe(201);
      expect(res.body.updated).toBe(1);
      const byId = Object.fromEntries(
        res.body.results.map((r: { id: string }) => [r.id, r]),
      );
      expect(byId[notif.own].ok).toBe(true);
      for (const id of [notif.peer, notif.foreign, missing]) {
        expect(byId[id]).toMatchObject({ ok: false, reason: 'NOT_FOUND' });
      }
      expect(await statusOf('own')).toBe('READ');
      expect(await statusOf('peer')).toBe('UNREAD');
      expect(await statusOf('foreign')).toBe('UNREAD');
    });

    it('refuses the whole call when the caller lacks the privilege for that status', async () => {
      const res = await call('post', frontlineA, '/inbox/bulk', {
        ids: [notif.own2],
        status: 'ARCHIVED',
      });
      expect(res.status).toBe(403);
      expect(await statusOf('own2')).toBe('UNREAD');
    });

    it('validates the body', async () => {
      expect(
        (
          await call('post', approverA, '/inbox/bulk', {
            ids: [],
            status: 'READ',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call('post', approverA, '/inbox/bulk', {
            ids: Array.from({ length: 51 }, () => randomUUID()),
            status: 'READ',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call('post', approverA, '/inbox/bulk', {
            ids: [notif.own],
            status: 'DELETE',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call('post', approverA, '/inbox/bulk', {
            ids: [notif.own],
            status: 'READ',
            tenantId: tenantA,
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('GET /dashboard/summary employee workspace', () => {
    const sectionKeys = async (actor: HttpActor) => {
      const res = await call('get', actor, '/dashboard/summary');
      expect(res.status).toBe(200);
      const view = res.body.views.find(
        (v: { key: string }) => v.key === 'employee',
      );
      expect(view).toBeDefined();
      return view.sections.map((s: { key: string }) => s.key) as string[];
    };

    it('shows a frontline employee only what their privileges reach', async () => {
      const keys = await sectionKeys(frontlineA);
      expect(keys).toEqual(
        expect.arrayContaining(['snapshot', 'attendance', 'tasks', 'actions']),
      );
      for (const hidden of [
        'payroll',
        'timesheets',
        'approvals',
        'leave',
        'requests',
      ]) {
        expect(keys).not.toContain(hidden);
      }
    });

    it('adds approvals for an assigned approver', async () => {
      const keys = await sectionKeys(approverA);
      expect(keys).toContain('approvals');
      expect(keys).toContain('leave');
    });

    it('hides a module the plan does not sell even when the privilege is held (ENFORCE)', async () => {
      const keys = await sectionKeys(approverC);
      expect(keys).not.toContain('leave');
      expect(keys).toContain('attendance');
      expect(tenantC).not.toEqual(tenantA);
    });
  });
});
