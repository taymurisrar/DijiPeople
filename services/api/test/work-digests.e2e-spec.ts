/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- supertest response bodies are untyped JSON */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TenantEntitlementService } from '../src/common/security/tenant-entitlement.service';
import { NotificationOrchestratorService } from '../src/modules/notifications/notification-orchestrator.service';
import { WorkDigestRunsService } from '../src/modules/work-digests/work-digest-runs.service';
import {
  MAX_RUNS_PER_TENANT_PER_TICK,
  WorkDigestScheduler,
} from '../src/modules/work-digests/work-digest.scheduler';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-29.S1: stakeholder updates and digests, against a real database, real
 * guards, real HTTP. What is proved: who may hold which audience; that a digest holds
 * only what its subscriber could already read; that a customer report is redacted and
 * is never delivered before its exact content is approved; that one run exists per
 * subscription per period however many callers race; suppression; a failed delivery
 * is visible and retried without ever delivering twice; nothing crosses a tenant; and
 * the scheduler is off by default, isolates tenants and caps its fan-out.
 */
const SECRETS = {
  blockerReason: 'SECRET-BLOCKER-REASON-91',
  itemDescription: 'SECRET-ITEM-DESCRIPTION-92',
  dailyBody: 'SECRET-DAILY-BODY-93',
  meetingNotes: 'SECRET-MEETING-NOTES-94',
  decisionText: 'SECRET-DECISION-TEXT-95',
  decisionContext: 'SECRET-DECISION-CONTEXT-96',
  rate: '987.6543',
};

describeWithDatabase()('Stakeholder digests (e2e)', () => {
  jest.setTimeout(900_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let orchestrator: NotificationOrchestratorService;
  let scheduler: WorkDigestScheduler;
  let runs: WorkDigestRunsService;
  let entitlements: TenantEntitlementService;
  let tenantId: string;
  let otherTenantId: string;
  let ceo: HttpActor;
  let hr: HttpActor;
  let mgr: HttpActor;
  let ana: HttpActor;
  let cy: HttpActor;
  let quiet: HttpActor;
  let outsider: HttpActor;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);
  const proj: Record<string, string> = {};
  const customer: Record<string, string> = {};
  let dispatchSpy: jest.SpyInstance;

  const call = (
    actor: HttpActor,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body ? req.send(body) : req;
  };
  const keys = ['work-items.read', 'work-items.write'];
  const rw = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];
  const yesterdayNoon = () => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 1);
    d.setUTCHours(12, 0, 0, 0);
    return d;
  };
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

  const grantProjects = async (
    label: string,
    level: SecurityAccessLevel,
    privileges: SecurityPrivilege[],
    forTenant = tenantId,
  ) => {
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: privileges.map((privilege) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey: ENTITY_KEYS.PROJECTS,
        privilege,
        accessLevel: level,
      })),
    });
  };

  const subscribe = (actor: HttpActor, body: Record<string, unknown>) =>
    call(actor, 'post', '/work-digests/subscriptions', {
      cadence: 'DAILY',
      ...body,
    });
  const generate = (actor: HttpActor, subscriptionId: string) =>
    call(
      actor,
      'post',
      `/work-digests/generate-now?subscriptionId=${subscriptionId}`,
    );
  const content = async (actor: HttpActor, runId: string) => {
    const res = await call(actor, 'get', `/work-digests/runs/${runId}`);
    expect(res.status).toBe(200);
    return res.body;
  };
  const sectionIds = (body: any, key: string): string[] =>
    (body.content.sections.find((s: any) => s.key === key)?.items ?? []).map(
      (i: any) => i.id,
    );
  const sent = () =>
    dispatchSpy.mock.calls.filter(
      ([input]) =>
        (input as { eventCode?: string }).eventCode === 'work.digest.ready',
    );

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
    orchestrator = app.get(NotificationOrchestratorService);
    scheduler = app.get(WorkDigestScheduler);
    runs = app.get(WorkDigestRunsService);
    entitlements = app.get(TenantEntitlementService);
    fixtures = new DbFixtures(prisma, 'wdig');
    actors = new HttpActors(app, suffix);
    await prisma.notificationEvent.upsert({
      where: { code: 'work.digest.ready' },
      update: {},
      create: {
        code: 'work.digest.ready',
        name: 'Work digest ready',
        description: 'test row',
        category: 'TASKS',
        enabledByDefault: true,
        supportedChannels: ['IN_APP', 'EMAIL'],
        systemDefined: true,
      },
    });

    const tenant = await fixtures.createTenant('wdig');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unitA = await fixtures.createBusinessUnit(tenantId, org, 'a');
    const unitB = await fixtures.createBusinessUnit(tenantId, org, 'b');
    const unitQ = await fixtures.createBusinessUnit(tenantId, org, 'q');
    const mk = async (
      label: string,
      unit: string,
      level: SecurityAccessLevel,
      readOnly = false,
    ) => {
      const made = await scopedActor(prisma, actors, {
        tenantId,
        unit,
        label,
        suffix,
        keys: readOnly ? ['work-items.read'] : keys,
        level,
        privileges: readOnly ? [SecurityPrivilege.READ] : rw,
      });
      emp[label] = made.employeeId;
      return made.actor;
    };
    // The real CEO role reads work and cannot write it.
    ceo = await mk('ceo', unitA, SecurityAccessLevel.TENANT, true);
    hr = await mk('hr', unitA, SecurityAccessLevel.TENANT);
    mgr = await mk('mgr', unitA, SecurityAccessLevel.BUSINESS_UNIT);
    ana = await mk('ana', unitA, SecurityAccessLevel.SELF);
    cy = await mk('cy', unitB, SecurityAccessLevel.SELF);
    quiet = await mk('quiet', unitQ, SecurityAccessLevel.BUSINESS_UNIT);
    await grantProjects('ceo', SecurityAccessLevel.TENANT, [
      SecurityPrivilege.READ,
    ]);
    await grantProjects('hr', SecurityAccessLevel.TENANT, rw);
    await grantProjects('mgr', SecurityAccessLevel.BUSINESS_UNIT, rw);
    await grantProjects('ana', SecurityAccessLevel.SELF, [
      SecurityPrivilege.READ,
    ]);
    await grantProjects('quiet', SecurityAccessLevel.BUSINESS_UNIT, rw);

    const other = await fixtures.createTenant('wdigx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    const made = await scopedActor(prisma, actors, {
      tenantId: other.id,
      unit: unitX,
      label: 'outsider',
      suffix,
      keys,
      level: SecurityAccessLevel.TENANT,
      privileges: rw,
    });
    outsider = made.actor;
    emp.outsider = made.employeeId;
    await grantProjects('outsider', SecurityAccessLevel.TENANT, rw, other.id);

    // Customers and projects: C1 has one project the manager manages; C2 has a
    // second one in a unit the manager does not reach.
    for (const [key, code] of [
      ['c1', 'C1'],
      ['c2', 'C2'],
    ] as const) {
      const c = await prisma.customer.create({
        data: {
          tenantId,
          name: `Customer ${code} ${suffix}`,
          code: `${code}-${suffix}`,
        },
        select: { id: true },
      });
      customer[key] = c.id;
    }
    const project = async (
      key: string,
      name: string,
      unit: string,
      customerId: string,
    ) => {
      const p = await prisma.project.create({
        data: {
          tenantId,
          organizationId: org,
          businessUnitId: unit,
          customerId,
          name: `${name} ${suffix}`,
          code: `${key}-${suffix}`,
        },
        select: { id: true },
      });
      proj[key] = p.id;
    };
    await project('pA', 'Atlas', unitA, customer.c1);
    await project('pA2', 'Borealis', unitA, customer.c2);
    await project('pB', 'Cirrus', unitB, customer.c2);

    // Work: a milestone with tasks in Atlas; overdue items and blockers in both units.
    const past = daysAgo(3);
    const milestone = await prisma.workItem.create({
      data: {
        tenantId,
        kind: 'MILESTONE',
        title: `Milestone Alpha ${suffix}`,
        status: 'IN_PROGRESS',
        projectId: proj.pA,
        dueAt: past,
        ownerEmployeeId: emp.mgr,
      },
      select: { id: true },
    });
    proj.milestone = milestone.id;
    const task = (
      title: string,
      owner: string,
      extra: Record<string, unknown> = {},
    ) =>
      prisma.workItem.create({
        data: {
          tenantId,
          kind: 'TASK',
          title: `${title} ${suffix}`,
          description: SECRETS.itemDescription,
          ownerEmployeeId: owner,
          projectId: proj.pA,
          milestoneId: milestone.id,
          ...extra,
        },
        select: { id: true },
      });
    const wi1 = await task('Anas overdue task', emp.ana, {
      status: 'IN_PROGRESS',
      dueAt: past,
    });
    await task('Done task one', emp.ana, { status: 'DONE' });
    await task('Done task two', emp.mgr, { status: 'DONE' });
    const wi2 = await prisma.workItem.create({
      data: {
        tenantId,
        kind: 'TASK',
        title: `Cys overdue task ${suffix}`,
        status: 'IN_PROGRESS',
        ownerEmployeeId: emp.cy,
        projectId: proj.pB,
        dueAt: past,
      },
      select: { id: true },
    });
    const blocker = (workItemId: string, level: number) =>
      prisma.workItemBlocker.create({
        data: {
          tenantId,
          workItemId,
          category: 'EXTERNAL_PARTY',
          reason: SECRETS.blockerReason,
          escalationLevel: level,
        },
        select: { id: true },
      });
    proj.b1 = (await blocker(wi1.id, 1)).id;
    proj.b2 = (await blocker(wi2.id, 2)).id;

    // Decisions: one in the window in Atlas, one open without an owner.
    const meeting = await prisma.meetingRecord.create({
      data: {
        tenantId,
        title: `Sync ${suffix}`,
        scheduledAt: daysAgo(2),
        notes: SECRETS.meetingNotes,
        createdById: mgr.id,
        facilitatorEmployeeId: emp.mgr,
      },
      select: { id: true },
    });
    const decision = (data: Record<string, unknown>) =>
      prisma.workDecision.create({
        data: {
          tenantId,
          decision: SECRETS.decisionText,
          context: SECRETS.decisionContext,
          createdById: mgr.id,
          ...data,
        } as never,
        select: { id: true },
      });
    proj.d1 = (
      await decision({
        title: `Adopt vendor ${suffix}`,
        status: 'DECIDED',
        decidedAt: yesterdayNoon(),
        ownerEmployeeId: emp.mgr,
        projectId: proj.pA,
        meetingId: meeting.id,
      })
    ).id;
    proj.d2 = (
      await decision({
        title: `Budget cut ${suffix}`,
        status: 'PROPOSED',
        ownerEmployeeId: null,
      })
    ).id;

    // Private material that must never reach a digest.
    await prisma.dailyUpdate.create({
      data: {
        tenantId,
        employeeId: emp.ana,
        forDate: new Date(`${daysAgo(1).toISOString().slice(0, 10)}T00:00:00Z`),
        status: 'SUBMITTED',
        summary: SECRETS.dailyBody,
      },
    });
    await prisma.laborRate.create({
      data: {
        tenantId,
        employeeId: emp.ana,
        kind: 'COST',
        amount: SECRETS.rate,
        currency: 'USD',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
      },
    });
  });

  beforeEach(() => {
    dispatchSpy = jest.spyOn(orchestrator, 'dispatch');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    try {
      for (const id of [tenantId, otherTenantId]) {
        await prisma.digestRun.deleteMany({ where: { tenantId: id } });
        await prisma.digestSubscription.deleteMany({ where: { tenantId: id } });
        await prisma.notification.deleteMany({ where: { tenantId: id } });
        await prisma.laborRate.deleteMany({ where: { tenantId: id } });
        await prisma.dailyUpdate.deleteMany({ where: { tenantId: id } });
        await prisma.decisionAction.deleteMany({ where: { tenantId: id } });
        await prisma.workDecision.deleteMany({ where: { tenantId: id } });
        await prisma.meetingRecord.deleteMany({ where: { tenantId: id } });
        await prisma.workItemBlocker.deleteMany({ where: { tenantId: id } });
        await prisma.workItem.deleteMany({
          where: { tenantId: id, kind: { not: 'MILESTONE' } },
        });
        await prisma.workItem.deleteMany({ where: { tenantId: id } });
        await prisma.project.deleteMany({ where: { tenantId: id } });
        await prisma.customer.deleteMany({ where: { tenantId: id } });
      }
      await prisma.employee.deleteMany({
        where: { tenantId: { in: [tenantId, otherTenantId] } },
      });
      await actors.cleanup();
      await fixtures.cleanup();
    } finally {
      await app.close();
    }
  });

  // ---------------------------------------------------------- subscriptions

  describe('subscriptions', () => {
    it('refuses an audience the caller does not reach and allows the ones they do', async () => {
      // The employee reaches only themselves and no project they are not on.
      for (const body of [
        { audience: 'EXECUTIVE' },
        { audience: 'MANAGER' },
        { audience: 'PROJECT', projectId: proj.pA },
        { audience: 'CUSTOMER', customerId: customer.c1 },
      ]) {
        const refused = await subscribe(ana, body);
        expect([body.audience, refused.status]).toEqual([body.audience, 403]);
        expect(refused.body.code).toBe('WORK_DIGEST_AUDIENCE_FORBIDDEN');
      }
      // The business-unit manager.
      expect((await subscribe(mgr, { audience: 'EXECUTIVE' })).status).toBe(
        403,
      );
      expect((await subscribe(mgr, { audience: 'MANAGER' })).status).toBe(201);
      expect(
        (await subscribe(mgr, { audience: 'PROJECT', projectId: proj.pA }))
          .status,
      ).toBe(201);
      expect(
        (await subscribe(mgr, { audience: 'PROJECT', projectId: proj.pB }))
          .status,
      ).toBe(403);
      expect(
        (
          await subscribe(mgr, {
            audience: 'CUSTOMER',
            customerId: customer.c1,
          })
        ).status,
      ).toBe(201);
      // Customer C2 includes a project outside the manager's reach.
      expect(
        (
          await subscribe(mgr, {
            audience: 'CUSTOMER',
            customerId: customer.c2,
          })
        ).status,
      ).toBe(403);
      // Tenant-wide read but no project manage reach.
      expect((await subscribe(ceo, { audience: 'EXECUTIVE' })).status).toBe(
        201,
      );
      expect(
        (
          await subscribe(ceo, {
            audience: 'CUSTOMER',
            customerId: customer.c1,
          })
        ).status,
      ).toBe(403);
      // Tenant-wide on both.
      expect((await subscribe(hr, { audience: 'EXECUTIVE' })).status).toBe(201);
      expect(
        (await subscribe(hr, { audience: 'CUSTOMER', customerId: customer.c2 }))
          .status,
      ).toBe(201);
    });

    it('validates the shape of a subscription', async () => {
      const cases: Array<[Record<string, unknown>, number, string?]> = [
        [
          { audience: 'MANAGER', cadence: 'WEEKLY', timezone: 'Mars/Olympus' },
          400,
          'WORK_DIGEST_TIMEZONE_INVALID',
        ],
        [
          { audience: 'MANAGER', cadence: 'WEEKLY', sendWeekdays: [1, 1] },
          400,
          'WORK_DIGEST_WEEKDAYS_INVALID',
        ],
        [{ audience: 'MANAGER', cadence: 'WEEKLY', sendWeekdays: [8] }, 400],
        [{ audience: 'MANAGER', cadence: 'WEEKLY', sendMinutes: 2000 }, 400],
        [{ audience: 'MANAGER', cadence: 'HOURLY' }, 400],
        [
          { audience: 'MANAGER', cadence: 'WEEKLY', tenantId: otherTenantId },
          400,
        ],
        [
          { audience: 'PROJECT', cadence: 'WEEKLY' },
          400,
          'WORK_DIGEST_PROJECT_REQUIRED',
        ],
        [
          { audience: 'CUSTOMER', cadence: 'WEEKLY' },
          400,
          'WORK_DIGEST_CUSTOMER_REQUIRED',
        ],
        [
          { audience: 'MANAGER', cadence: 'WEEKLY', projectId: proj.pA },
          400,
          'WORK_DIGEST_NARROWING_INVALID',
        ],
      ];
      for (const [body, status, code] of cases) {
        const res = await call(
          mgr,
          'post',
          '/work-digests/subscriptions',
          body,
        );
        expect([JSON.stringify(body), res.status]).toEqual([
          JSON.stringify(body),
          status,
        ]);
        if (code) expect(res.body.code).toBe(code);
      }
    });

    it('answers a duplicate with a clear 409, even when the same request races itself', async () => {
      const body = { audience: 'MANAGER', cadence: 'MONTHLY' };
      const racers = await Promise.all(
        Array.from({ length: 5 }, () => subscribe(mgr, body)),
      );
      const statuses = racers.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 409, 409, 409, 409]);
      expect(
        racers
          .filter((r) => r.status === 409)
          .every((r) => r.body.code === 'WORK_DIGEST_SUBSCRIPTION_EXISTS'),
      ).toBe(true);
      expect(
        await prisma.digestSubscription.count({
          where: {
            tenantId,
            userId: mgr.id,
            audience: 'MANAGER',
            cadence: 'MONTHLY',
          },
        }),
      ).toBe(1);
    });

    it('lets only the subscriber edit or delete their own, and audits it', async () => {
      const made = await subscribe(ana, {
        audience: 'MANAGER',
        cadence: 'DAILY',
      });
      expect(made.status).toBe(403);
      const mine = await call(mgr, 'get', '/work-digests/subscriptions');
      const monthly = mine.body.items.find((s: any) => s.cadence === 'MONTHLY');
      expect(monthly).toBeTruthy();
      // Someone else's subscription is not theirs to edit or delete.
      expect(
        (
          await call(hr, 'patch', `/work-digests/subscriptions/${monthly.id}`, {
            sendMinutes: 60,
          })
        ).status,
      ).toBe(404);
      expect(
        (await call(hr, 'delete', `/work-digests/subscriptions/${monthly.id}`))
          .status,
      ).toBe(404);
      const edited = await call(
        mgr,
        'patch',
        `/work-digests/subscriptions/${monthly.id}`,
        {
          sendMinutes: 60,
          timezone: 'Pacific/Auckland',
          sendWeekdays: [2, 1],
        },
      );
      expect(edited.status).toBe(200);
      expect(edited.body).toMatchObject({
        sendMinutes: 60,
        timezone: 'Pacific/Auckland',
        sendWeekdays: [1, 2],
      });
      const audit = await prisma.auditLog.count({
        where: {
          tenantId,
          entityType: 'DigestSubscription',
          entityId: monthly.id,
        },
      });
      expect(audit).toBeGreaterThanOrEqual(1);
      expect(
        (await call(mgr, 'delete', `/work-digests/subscriptions/${monthly.id}`))
          .status,
      ).toBe(200);
    });
  });

  // ---------------------------------------------------------------- content

  describe('content is scoped to its subscriber', () => {
    let mgrManagerSub: string;
    let ceoExecSub: string;
    let mgrProjectSub: string;

    beforeAll(async () => {
      const list = await call(mgr, 'get', '/work-digests/subscriptions');
      mgrManagerSub = list.body.items.find(
        (s: any) => s.audience === 'MANAGER' && s.cadence === 'DAILY',
      ).id;
      mgrProjectSub = list.body.items.find(
        (s: any) => s.audience === 'PROJECT',
      ).id;
      const c = await call(ceo, 'get', '/work-digests/subscriptions');
      ceoExecSub = c.body.items.find((s: any) => s.audience === 'EXECUTIVE').id;
    });

    it('a manager digest holds exactly the blockers the manager can list, and none from another unit', async () => {
      dispatchSpy.mockResolvedValue({} as never);
      const made = await generate(mgr, mgrManagerSub);
      expect(made.status).toBe(201);
      const body = await content(mgr, made.body.run.id);
      const listed = await call(mgr, 'get', '/work-blockers?status=OPEN');
      const listedIds = listed.body.items.map((b: any) => b.id).sort();
      expect(listedIds).toEqual([proj.b1]);
      expect(sectionIds(body, 'blockers').sort()).toEqual(listedIds);
      expect(sectionIds(body, 'blockers')).not.toContain(proj.b2);
      // Overdue work follows the same reach.
      const titles = JSON.stringify(body.content);
      expect(titles).toContain('Anas overdue task');
      expect(titles).not.toContain('Cys overdue task');
    });

    it('an executive digest holds both units, decisions with owners, and an aggregate utilization only', async () => {
      dispatchSpy.mockResolvedValue({} as never);
      const made = await generate(ceo, ceoExecSub);
      expect(made.status).toBe(201);
      const body = await content(ceo, made.body.run.id);
      expect(sectionIds(body, 'risks-escalated').sort()).toEqual(
        [proj.b1, proj.b2].sort(),
      );
      expect(sectionIds(body, 'decisions-made')).toContain(proj.d1);
      const open = body.content.sections.find(
        (s: any) => s.key === 'decisions-open',
      ).items;
      expect(open.find((i: any) => i.id === proj.d2)).toMatchObject({
        detail: 'No owner',
        exception: true,
      });
      const utilization = body.content.metrics.find(
        (m: any) => m.key === 'utilization',
      );
      expect(utilization).toBeTruthy();
      // Aggregate only: no per-person figure anywhere in the body.
      expect(JSON.stringify(body.content)).not.toMatch(
        /capacityMinutes|employeeId|"people"/,
      );
      expect(sectionIds(body, 'milestones-overdue')).toContain(proj.milestone);
    });

    it('a tenant-wide reader lists the same blockers the digest holds', async () => {
      const listed = await call(ceo, 'get', '/work-blockers?status=OPEN');
      expect(listed.body.items.map((b: any) => b.id).sort()).toEqual(
        [proj.b1, proj.b2].sort(),
      );
    });

    it('offers a customer to subscribe to only when every project of it is manageable', async () => {
      const names = async (actor: HttpActor) =>
        (await call(actor, 'get', '/work-digests/customer-options')).body.items
          .map((c: any) => c.id)
          .sort();
      expect(await names(mgr)).toEqual([customer.c1]);
      expect(await names(hr)).toEqual([customer.c1, customer.c2].sort());
      expect(await names(ana)).toEqual([]);
      expect(await names(outsider)).toEqual([]);
    });

    it('a project digest carries delivery measures and drill-through ids for that project only', async () => {
      dispatchSpy.mockResolvedValue({} as never);
      const made = await generate(mgr, mgrProjectSub);
      const body = await content(mgr, made.body.run.id);
      expect(body.content.title).toContain('Atlas');
      expect(sectionIds(body, 'milestones')).toEqual([proj.milestone]);
      expect(sectionIds(body, 'decisions-made')).toEqual([proj.d1]);
      expect(sectionIds(body, 'blockers')).toEqual([proj.b1]);
      // 2 of 3 tasks are done, hand-counted from the fixtures.
      expect(
        body.content.metrics.find((m: any) => m.key === 'percent-done').value,
      ).toBe(67);
    });

    it('no private evidence reaches any digest', async () => {
      const all = await prisma.digestRun.findMany({
        where: { tenantId },
        select: { content: true },
      });
      expect(all.length).toBeGreaterThanOrEqual(3);
      const json = JSON.stringify(all);
      for (const secret of Object.values(SECRETS)) {
        expect([secret, json.includes(secret)]).toEqual([secret, false]);
      }
    });

    it('a person who loses the reach no longer reads what it allowed', async () => {
      const run = await prisma.digestRun.findFirstOrThrow({
        where: { tenantId, subscriptionId: mgrManagerSub },
        select: { id: true },
      });
      await prisma.rolePrivilege.updateMany({
        where: {
          tenantId,
          role: { key: `sa-mgr-${suffix}` },
          entityKey: ENTITY_KEYS.EMPLOYEES,
        },
        data: { accessLevel: SecurityAccessLevel.SELF },
      });
      try {
        expect(
          (await call(mgr, 'get', `/work-digests/runs/${run.id}`)).status,
        ).toBe(404);
      } finally {
        await prisma.rolePrivilege.updateMany({
          where: {
            tenantId,
            role: { key: `sa-mgr-${suffix}` },
            entityKey: ENTITY_KEYS.EMPLOYEES,
          },
          data: { accessLevel: SecurityAccessLevel.BUSINESS_UNIT },
        });
      }
    });
  });

  // --------------------------------------------------- idempotency, delivery

  describe('delivery', () => {
    it('one run per subscription per period however many callers race, delivered once', async () => {
      const made = await subscribe(hr, {
        audience: 'EXECUTIVE',
        cadence: 'WEEKLY',
      });
      expect(made.status).toBe(201);
      const subscriptionId = made.body.id;
      dispatchSpy.mockResolvedValue({} as never);
      const responses = await Promise.all(
        Array.from({ length: 6 }, () => generate(hr, subscriptionId)),
      );
      expect(responses.every((r) => r.status === 201)).toBe(true);
      const ids = new Set(responses.map((r) => r.body.run.id));
      expect(ids.size).toBe(1);
      expect(
        await prisma.digestRun.count({ where: { tenantId, subscriptionId } }),
      ).toBe(1);
      expect(sent().length).toBe(1);
      expect(responses.filter((r) => r.body.created).length).toBe(1);
      const row = await prisma.digestRun.findFirstOrThrow({
        where: { subscriptionId },
      });
      expect(row.status).toBe('DELIVERED');
      expect(row.deliveredAt).toBeTruthy();
    });

    it('creates a real in-app notification for the subscriber', async () => {
      const made = await subscribe(hr, {
        audience: 'EXECUTIVE',
        cadence: 'MONTHLY',
      });
      expect(made.status).toBe(201);
      const res = await generate(hr, made.body.id);
      expect(res.body.run.status).toBe('DELIVERED');
      const rows = await prisma.notification.findMany({
        where: { tenantId, eventCode: 'work.digest.ready' },
        select: { id: true, title: true },
      });
      expect(rows.length).toBeGreaterThanOrEqual(1);
    });

    it('a digest identical to the last one delivered is suppressed and not sent', async () => {
      const made = await subscribe(quiet, {
        audience: 'MANAGER',
        cadence: 'DAILY',
      });
      expect(made.status).toBe(201);
      dispatchSpy.mockResolvedValue({} as never);
      const sub = await prisma.digestSubscription.findFirstOrThrow({
        where: { id: made.body.id },
      });
      const first = await runs.generate(sub, new Date(), null);
      expect(first.run.status).toBe('DELIVERED');
      const callsAfterFirst = sent().length;
      const second = await runs.generate(
        sub,
        new Date(Date.now() + 86_400_000),
        null,
      );
      expect(second.created).toBe(true);
      expect(second.run.status).toBe('SUPPRESSED');
      const stored = await call(
        quiet,
        'get',
        `/work-digests/runs/${second.run.id}`,
      );
      expect(stored.body.suppressionReason).toBe('UNCHANGED');
      expect(sent().length).toBe(callsAfterFirst);
      const list = await call(
        quiet,
        'get',
        '/work-digests/runs?status=SUPPRESSED',
      );
      expect(list.body.items.map((r: any) => r.id)).toContain(second.run.id);
    });

    it('an exception-only digest with no exception is recorded as suppressed, not sent', async () => {
      const made = await subscribe(quiet, {
        audience: 'MANAGER',
        cadence: 'EXCEPTION_ONLY',
      });
      expect(made.status).toBe(201);
      dispatchSpy.mockResolvedValue({} as never);
      const res = await generate(quiet, made.body.id);
      expect(res.body.run.status).toBe('SUPPRESSED');
      expect(sent().length).toBe(0);
      const stored = await call(
        quiet,
        'get',
        `/work-digests/runs/${res.body.run.id}`,
      );
      expect(stored.body.suppressionReason).toBe('NO_EXCEPTIONS');
    });

    it('an exception-only digest that has exceptions is sent, with only the exceptions', async () => {
      const made = await subscribe(mgr, {
        audience: 'MANAGER',
        cadence: 'EXCEPTION_ONLY',
      });
      expect(made.status).toBe(201);
      dispatchSpy.mockResolvedValue({} as never);
      const res = await generate(mgr, made.body.id);
      expect(res.body.run.status).toBe('DELIVERED');
      const body = await content(mgr, res.body.run.id);
      const items = body.content.sections.flatMap((s: any) => s.items);
      expect(items.length).toBeGreaterThan(0);
      expect(items.every((i: any) => i.exception)).toBe(true);
    });

    it('a failed delivery is visible with its reason, retried once, and never delivered twice', async () => {
      const made = await subscribe(hr, {
        audience: 'EXECUTIVE',
        cadence: 'EXCEPTION_ONLY',
      });
      expect(made.status).toBe(201);
      dispatchSpy.mockRejectedValueOnce(
        new Error('mail relay refused the message'),
      );
      const first = await generate(hr, made.body.id);
      expect(first.body.run.status).toBe('FAILED');
      expect(first.body.run.failureReason).toContain('mail relay refused');
      const listed = await call(hr, 'get', '/work-digests/runs?status=FAILED');
      expect(
        listed.body.items.find((r: any) => r.id === first.body.run.id),
      ).toMatchObject({
        status: 'FAILED',
        failureReason: expect.stringContaining('mail relay refused'),
      });
      const attempts = sent().length;
      dispatchSpy.mockResolvedValue({} as never);
      const retries = await Promise.all(
        Array.from({ length: 4 }, () =>
          call(hr, 'post', `/work-digests/runs/${first.body.run.id}/retry`),
        ),
      );
      expect(retries.every((r) => r.status === 201)).toBe(true);
      expect(sent().length).toBe(attempts + 1);
      expect(retries.filter((r) => r.body.retried).length).toBe(1);
      const after = await prisma.digestRun.findFirstOrThrow({
        where: { id: first.body.run.id },
      });
      expect(after.status).toBe('DELIVERED');
      expect(after.failureReason).toBeNull();
      // A later retry changes nothing.
      const again = await call(
        hr,
        'post',
        `/work-digests/runs/${first.body.run.id}/retry`,
      );
      expect(again.body.retried).toBe(false);
      expect(sent().length).toBe(attempts + 1);
    });

    it('sends email through the notifications module with every declared variable, and reports a refused email as failed', async () => {
      const made = await subscribe(hr, {
        audience: 'PROJECT',
        projectId: proj.pA,
        cadence: 'DAILY',
        channel: 'EMAIL',
      });
      expect(made.status).toBe(201);
      dispatchSpy.mockResolvedValueOnce({
        email: { sent: false, skipped: false, status: 'FAILED' },
      } as never);
      const first = await generate(hr, made.body.id);
      expect(first.body.run.status).toBe('FAILED');
      expect(first.body.run.failureReason).toContain('email was not sent');
      dispatchSpy.mockResolvedValue({
        email: { sent: true, skipped: false, status: 'SENT' },
      } as never);
      const retry = await call(
        hr,
        'post',
        `/work-digests/runs/${first.body.run.id}/retry`,
      );
      expect(retry.body.run.status).toBe('DELIVERED');
      const email = sent().at(-1)![0] as any;
      expect(email.channels).toEqual(['EMAIL']);
      expect(Object.keys(email.email.variables).sort()).toEqual(
        [
          'digestTitle',
          'itemCount',
          'periodLabel',
          'recipientName',
          'summaryLine',
          'tenantName',
        ].sort(),
      );
      expect(email.email.recipient).toBe(hr.email);
    });
  });

  // ---------------------------------------------------------- customer report

  describe('customer report', () => {
    let customerSub: string;

    beforeAll(async () => {
      const list = await call(mgr, 'get', '/work-digests/subscriptions');
      customerSub = list.body.items.find(
        (s: any) => s.audience === 'CUSTOMER',
      ).id;
    });

    it('is held for approval, redacted, and not delivered', async () => {
      dispatchSpy.mockResolvedValue({} as never);
      const res = await generate(mgr, customerSub);
      expect(res.status).toBe(201);
      expect(res.body.run).toMatchObject({
        status: 'PENDING_APPROVAL',
        requiresApproval: true,
        approvedAt: null,
      });
      expect(sent().length).toBe(0);
      const body = await content(mgr, res.body.run.id);
      const json = JSON.stringify(body.content);
      // 2 of 3 tasks are done: 67 percent, an aggregate and nothing else.
      expect(
        body.content.metrics.find((m: any) => m.key === 'percent-done').value,
      ).toBe(67);
      for (const word of [
        'ana',
        'mgr',
        'Test',
        'cy',
        'blocker',
        SECRETS.blockerReason,
        SECRETS.rate,
        'effort',
        'hours',
      ]) {
        expect([word, json.includes(word)]).toEqual([word, false]);
      }
      for (const s of body.content.sections) {
        for (const item of s.items) expect(item.id).toBeNull();
      }
    });

    it('only a person with manage reach over the customer reads or approves it', async () => {
      const run = await prisma.digestRun.findFirstOrThrow({
        where: { tenantId, subscriptionId: customerSub },
      });
      for (const actor of [ana, ceo, cy, quiet, outsider]) {
        expect([
          actor.id,
          (await call(actor, 'get', `/work-digests/runs/${run.id}`)).status,
        ]).toEqual([actor.id, 404]);
        const refused = await call(
          actor,
          'post',
          `/work-digests/runs/${run.id}/approve`,
          {
            contentHash: run.contentHash,
          },
        );
        expect([actor.id, refused.status]).toEqual([
          actor.id,
          actor === ceo ? 403 : 404, // a read-only role is stopped at the guard
        ]);
      }
      expect(
        (await call(hr, 'get', `/work-digests/runs/${run.id}`)).status,
      ).toBe(200);
      const queue = await call(hr, 'get', '/work-digests/runs?scope=approvals');
      expect(queue.body.items.map((r: any) => r.id)).toContain(run.id);
      const none = await call(ceo, 'get', '/work-digests/runs?scope=approvals');
      expect(none.body.items.map((r: any) => r.id)).not.toContain(run.id);
      expect(sent().length).toBe(0);
    });

    it('refuses an approval of content that is not the content now held, then delivers exactly once on approval', async () => {
      const run = await prisma.digestRun.findFirstOrThrow({
        where: { tenantId, subscriptionId: customerSub },
      });
      const stale = await call(
        hr,
        'post',
        `/work-digests/runs/${run.id}/approve`,
        {
          contentHash: 'a'.repeat(64),
        },
      );
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe('WORK_DIGEST_CONTENT_CHANGED');
      expect(
        (
          await call(hr, 'post', `/work-digests/runs/${run.id}/approve`, {
            contentHash: 'nope',
          })
        ).status,
      ).toBe(400);
      expect(sent().length).toBe(0);

      dispatchSpy.mockResolvedValue({} as never);
      const approved = await call(
        hr,
        'post',
        `/work-digests/runs/${run.id}/approve`,
        {
          contentHash: run.contentHash,
        },
      );
      expect(approved.status).toBe(201);
      expect(approved.body.run).toMatchObject({
        status: 'DELIVERED',
        approvedById: hr.id,
      });
      expect(approved.body.run.approvedAt).toBeTruthy();
      expect(sent().length).toBe(1);
      const sentTo = sent()[0][0].inApp.recipientUserIds;
      expect(sentTo).toEqual([mgr.id]);
      // Approving again changes nothing and sends nothing.
      const again = await call(
        hr,
        'post',
        `/work-digests/runs/${run.id}/approve`,
        {
          contentHash: run.contentHash,
        },
      );
      expect(again.body.approved).toBe(false);
      expect(sent().length).toBe(1);
    });

    it('a content change after approval invalidates the approval and holds the report again', async () => {
      // A second customer report (weekly) so this run is its own.
      const second = await subscribe(mgr, {
        audience: 'CUSTOMER',
        cadence: 'WEEKLY',
        customerId: customer.c1,
      });
      expect(second.status).toBe(201);
      dispatchSpy.mockResolvedValue({} as never);
      const made = await generate(mgr, second.body.id);
      const run = await prisma.digestRun.findFirstOrThrow({
        where: { id: made.body.run.id },
      });
      expect(run.status).toBe('PENDING_APPROVAL');

      // Approve, but the delivery fails: the approval stands on the failed run.
      dispatchSpy.mockRejectedValueOnce(new Error('relay down'));
      const failed = await call(
        hr,
        'post',
        `/work-digests/runs/${run.id}/approve`,
        {
          contentHash: run.contentHash,
        },
      );
      expect(failed.body.run.status).toBe('FAILED');
      expect(failed.body.run.approvedAt).toBeTruthy();

      // The facts move: another task of Atlas is finished.
      const extra = await prisma.workItem.create({
        data: {
          tenantId,
          kind: 'TASK',
          title: `Late finish ${suffix}`,
          status: 'DONE',
          projectId: proj.pA,
          milestoneId: proj.milestone,
          ownerEmployeeId: emp.mgr,
        },
        select: { id: true },
      });
      const before = sent().length;
      const retry = await call(
        mgr,
        'post',
        `/work-digests/runs/${run.id}/retry`,
      );
      expect(retry.body.run).toMatchObject({
        status: 'PENDING_APPROVAL',
        approvedAt: null,
        approvedById: null,
      });
      expect(retry.body.run.contentHash).not.toBe(run.contentHash);
      expect(sent().length).toBe(before);

      // The old hash no longer approves; the new one does.
      const old = await call(
        hr,
        'post',
        `/work-digests/runs/${run.id}/approve`,
        { contentHash: run.contentHash },
      );
      expect(old.status).toBe(409);
      const fresh = await call(
        hr,
        'post',
        `/work-digests/runs/${run.id}/approve`,
        {
          contentHash: retry.body.run.contentHash,
        },
      );
      expect(fresh.body.run.status).toBe('DELIVERED');
      expect(sent().length).toBe(before + 1);
      await prisma.workItem.delete({ where: { id: extra.id } });
    });

    it('a waiting report whose facts move is rebuilt, so the content shown is the content approved', async () => {
      const third = await subscribe(mgr, {
        audience: 'CUSTOMER',
        cadence: 'MONTHLY',
        customerId: customer.c1,
      });
      expect(third.status).toBe(201);
      dispatchSpy.mockResolvedValue({} as never);
      const made = await generate(mgr, third.body.id);
      const oldHash = made.body.run.contentHash;
      const extra = await prisma.workItem.create({
        data: {
          tenantId,
          kind: 'TASK',
          title: `Another ${suffix}`,
          status: 'OPEN',
          projectId: proj.pA,
          milestoneId: proj.milestone,
          ownerEmployeeId: emp.mgr,
        },
        select: { id: true },
      });
      try {
        const again = await generate(mgr, third.body.id);
        expect(again.body.created).toBe(false);
        expect(again.body.run.id).toBe(made.body.run.id);
        expect(again.body.run.contentHash).not.toBe(oldHash);
        const stale = await call(
          hr,
          'post',
          `/work-digests/runs/${made.body.run.id}/approve`,
          { contentHash: oldHash },
        );
        expect(stale.status).toBe(409);
        expect(sent().length).toBe(0);
      } finally {
        await prisma.workItem.delete({ where: { id: extra.id } });
      }
    });
  });

  // ------------------------------------------------------------- management

  describe('management view', () => {
    it('lets a person with write reach list and switch off others subscriptions but never read their content', async () => {
      const managed = await call(
        hr,
        'get',
        '/work-digests/subscriptions?scope=managed',
      );
      expect(managed.status).toBe(200);
      const theirs = managed.body.items.filter((s: any) => s.userId === mgr.id);
      expect(theirs.length).toBeGreaterThan(0);
      expect(managed.body.items.every((s: any) => s.userId !== hr.id)).toBe(
        true,
      );
      const target = theirs.find(
        (s: any) => s.audience === 'MANAGER' && s.cadence === 'DAILY',
      );
      const off = await call(
        hr,
        'post',
        `/work-digests/subscriptions/${target.id}/disable`,
      );
      expect(off.status).toBe(201);
      expect(off.body.isActive).toBe(false);
      // A switched-off subscription cannot be generated.
      expect((await generate(mgr, target.id)).status).toBe(409);
      await call(mgr, 'patch', `/work-digests/subscriptions/${target.id}`, {
        isActive: true,
      });

      const runsList = await call(
        hr,
        'get',
        '/work-digests/runs?scope=managed',
      );
      expect(runsList.status).toBe(200);
      expect(runsList.body.items.length).toBeGreaterThan(0);
      expect(runsList.body.items.every((r: any) => !('content' in r))).toBe(
        true,
      );
      const someRun = runsList.body.items.find(
        (r: any) => r.subscriberUserId === mgr.id && !r.requiresApproval,
      );
      expect(
        (await call(hr, 'get', `/work-digests/runs/${someRun.id}`)).status,
      ).toBe(404);
      // A person with no write reach over anyone sees nothing and can disable nothing.
      expect(
        (await call(ana, 'get', '/work-digests/subscriptions?scope=managed'))
          .body.items,
      ).toEqual([]);
      expect(
        (
          await call(
            ana,
            'post',
            `/work-digests/subscriptions/${target.id}/disable`,
          )
        ).status,
      ).toBe(404);
      // Nobody reaches their own through the managed route.
      const own = await call(
        mgr,
        'get',
        '/work-digests/subscriptions?scope=managed',
      );
      expect(own.body.items.every((s: any) => s.userId !== mgr.id)).toBe(true);
    });
  });

  // ---------------------------------------------------------- cross tenant

  describe('tenant isolation', () => {
    it('another tenant sees and changes nothing here, with the same 404 as a missing record', async () => {
      const run = await prisma.digestRun.findFirstOrThrow({
        where: { tenantId, status: 'DELIVERED' },
        select: { id: true, subscriptionId: true, contentHash: true },
      });
      const missing = randomUUID();
      for (const id of [run.id, missing]) {
        expect([
          id,
          (await call(outsider, 'get', `/work-digests/runs/${id}`)).status,
        ]).toEqual([id, 404]);
        expect([
          id,
          (await call(outsider, 'post', `/work-digests/runs/${id}/retry`))
            .status,
        ]).toEqual([id, 404]);
        expect(
          (
            await call(outsider, 'post', `/work-digests/runs/${id}/approve`, {
              contentHash: 'a'.repeat(64),
            })
          ).status,
        ).toBe(404);
      }
      for (const id of [run.subscriptionId, missing]) {
        expect(
          (
            await call(outsider, 'patch', `/work-digests/subscriptions/${id}`, {
              sendMinutes: 5,
            })
          ).status,
        ).toBe(404);
        expect(
          (await call(outsider, 'delete', `/work-digests/subscriptions/${id}`))
            .status,
        ).toBe(404);
        expect(
          (
            await call(
              outsider,
              'post',
              `/work-digests/subscriptions/${id}/disable`,
            )
          ).status,
        ).toBe(404);
        expect((await generate(outsider, id)).status).toBe(404);
      }
      expect(
        (await call(outsider, 'get', '/work-digests/runs')).body.items,
      ).toEqual([]);
      expect(
        (await call(outsider, 'get', '/work-digests/subscriptions')).body.items,
      ).toEqual([]);
      // Another tenant's project or customer is not theirs to subscribe to.
      expect(
        (await subscribe(outsider, { audience: 'PROJECT', projectId: proj.pA }))
          .status,
      ).toBe(403);
      expect(
        (
          await subscribe(outsider, {
            audience: 'CUSTOMER',
            customerId: customer.c1,
          })
        ).status,
      ).toBe(400);
    });
  });

  // -------------------------------------------------------------- scheduler

  describe('scheduler', () => {
    it('does nothing in the background unless WORK_DIGEST_ENABLED=true', () => {
      expect(scheduler.isEnabled()).toBe(false);
      expect((scheduler as unknown as { timer: unknown }).timer).toBeNull();
    });

    it('creates each due run once however often it ticks, and skips what is not due', async () => {
      const own = await call(hr, 'get', '/work-digests/subscriptions');
      const a = {
        body: own.body.items.find(
          (s: any) => s.audience === 'EXECUTIVE' && s.cadence === 'DAILY',
        ),
      };
      expect(a.body).toBeTruthy();
      expect(
        (
          await call(hr, 'patch', `/work-digests/subscriptions/${a.body.id}`, {
            sendMinutes: 0,
          })
        ).status,
      ).toBe(200);
      // Due only on a weekday that is not today.
      const today = new Date().getUTCDay() || 7;
      const otherDay = today === 1 ? 2 : 1;
      const later = await subscribe(ceo, {
        audience: 'EXECUTIVE',
        cadence: 'WEEKLY',
        sendWeekdays: [otherDay],
        sendMinutes: 0,
      });
      expect(later.status).toBe(201);
      dispatchSpy.mockResolvedValue({} as never);
      const now = new Date();
      const first = await scheduler.tick({ now, tenantIds: [tenantId] });
      const second = await scheduler.tick({ now, tenantIds: [tenantId] });
      expect(first.created).toBeGreaterThanOrEqual(1);
      expect(second.created).toBe(0);
      expect(
        await prisma.digestRun.count({ where: { subscriptionId: a.body.id } }),
      ).toBe(1);
      expect(
        await prisma.digestRun.count({
          where: { subscriptionId: later.body.id },
        }),
      ).toBe(0);
    });

    it('one failing tenant does not stop another', async () => {
      const mine = await subscribe(outsider, {
        audience: 'EXECUTIVE',
        cadence: 'DAILY',
        sendMinutes: 0,
      });
      expect(mine.status).toBe(201);
      // A subscription of tenant A that is due and has no run yet.
      const fresh = await subscribe(ceo, {
        audience: 'EXECUTIVE',
        cadence: 'EXCEPTION_ONLY',
        sendMinutes: 0,
      });
      expect(fresh.status).toBe(201);
      const real = runs.generate.bind(runs);
      jest
        .spyOn(runs, 'generate')
        .mockImplementation(async (sub, now, actor) => {
          if (sub.tenantId === tenantId) throw new Error('tenant A exploded');
          return real(sub, now, actor);
        });
      dispatchSpy.mockResolvedValue({} as never);
      const result = await scheduler.tick({
        now: new Date(),
        tenantIds: [tenantId, otherTenantId],
      });
      expect(result.failed).toBeGreaterThanOrEqual(1);
      expect(result.created).toBeGreaterThanOrEqual(1);
      expect(
        await prisma.digestRun.count({
          where: { subscriptionId: mine.body.id },
        }),
      ).toBe(1);
    });

    it('caps new runs per tenant per tick and carries the rest to the next tick', async () => {
      expect(MAX_RUNS_PER_TENANT_PER_TICK).toBe(50);
      const ids: string[] = [];
      // Subscriptions of tenant B: the cap applies to it alone.
      for (const cadence of ['DAILY', 'WEEKLY', 'MONTHLY', 'EXCEPTION_ONLY']) {
        const made = await subscribe(outsider, {
          audience: 'MANAGER',
          cadence,
          sendMinutes: 0,
        });
        expect(made.status).toBe(201);
        ids.push(made.body.id);
      }
      await prisma.digestRun.deleteMany({
        where: { subscriptionId: { in: ids } },
      });
      await prisma.digestSubscription.updateMany({
        where: { tenantId: otherTenantId, id: { notIn: ids } },
        data: { isActive: false },
      });
      dispatchSpy.mockResolvedValue({} as never);
      const now = new Date();
      const first = await scheduler.tick({
        now,
        tenantIds: [otherTenantId],
        maxRuns: 2,
      });
      expect(first.created).toBe(2);
      expect(first.deferred).toBe(2);
      const second = await scheduler.tick({
        now,
        tenantIds: [otherTenantId],
        maxRuns: 2,
      });
      expect(second.created).toBe(2);
      expect(second.deferred).toBe(0);
      const third = await scheduler.tick({
        now,
        tenantIds: [otherTenantId],
        maxRuns: 2,
      });
      expect(third.created).toBe(0);
      expect(
        await prisma.digestRun.count({
          where: { subscriptionId: { in: ids } },
        }),
      ).toBe(4);
    });

    it('skips a tenant that does not have work-management', async () => {
      jest
        .spyOn(entitlements, 'isOffered')
        .mockImplementation((id) => Promise.resolve(id !== otherTenantId));
      await prisma.digestRun.deleteMany({ where: { tenantId: otherTenantId } });
      const result = await scheduler.tick({
        now: new Date(),
        tenantIds: [otherTenantId],
      });
      expect(result.skippedNotEntitled).toBe(1);
      expect(result.created).toBe(0);
    });
  });
});
