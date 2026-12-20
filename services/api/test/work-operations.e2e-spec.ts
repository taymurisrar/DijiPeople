/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped JSON */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TenantEntitlementService } from '../src/common/security/tenant-entitlement.service';
import { TenantSettingsResolverService } from '../src/modules/tenant-settings/tenant-settings-resolver.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-18.S2: the executive operations center, against a real database, real
 * guards, real HTTP. What is proved: every count reconciles to the list its drill
 * opens; alerts carry hand-calculated evidence against their named thresholds;
 * missing, old and partial evidence is labelled and never a quiet zero; each call
 * covers only the caller's reach; people are ordered by name and carry no score;
 * a cause nobody judged is never assumed; nothing crosses a tenant or a plan; and no
 * secret text, rate or out-of-reach person appears in any response.
 */
const SECRETS = {
  blockerReason: 'SECRET-BLOCKER-REASON-281',
  itemDescription: 'SECRET-ITEM-DESCRIPTION-282',
  rate: '876.5432',
};

type Drill = { route: string; query: Record<string, string> };
type Tile = {
  key: string;
  value: number | null;
  state: string;
  reason?: string;
  drill: Drill | null;
  scope: { kind: string; count: number | null };
  breakdown?: Array<{
    key: string;
    label: string;
    value: number;
    drill: Drill | null;
  }>;
};

describeWithDatabase()('Operations center (e2e)', () => {
  jest.setTimeout(900_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let entitlements: TenantEntitlementService;
  let tenantId: string;
  let otherTenantId: string;
  let ceo: HttpActor;
  let mgr: HttpActor;
  let ana: HttpActor;
  let cy: HttpActor;
  let quiet: HttpActor;
  let outsider: HttpActor;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);
  const planIds: string[] = [];
  const projects: Record<string, string> = {};

  const DAY = 86_400_000;
  const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
  const rw = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];
  const today00 = new Date(
    `${new Date().toISOString().slice(0, 10)}T00:00:00Z`,
  );
  const isWeekday = (d: Date) => d.getUTCDay() >= 1 && d.getUTCDay() <= 5;
  /** Standard Monday-to-Friday days in [from, to). */
  const weekdays = (from: Date, to: Date) => {
    let n = 0;
    for (let t = from.getTime(); t < to.getTime(); t += DAY) {
      if (isWeekday(new Date(t))) n += 1;
    }
    return n;
  };
  // The health window: the 30 UTC days ending today.
  const windowFrom = new Date(today00.getTime() - 29 * DAY);
  const windowTo = new Date(today00.getTime() + DAY);
  const capacityMinutes = weekdays(windowFrom, windowTo) * 480;
  // The allocation window: 30 days from today's start.
  const netAhead =
    weekdays(today00, new Date(today00.getTime() + 30 * DAY)) * 480;

  const get = (actor: HttpActor, path: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');

  const ok = async (actor: HttpActor, path: string) => {
    const res = await get(actor, path);
    expect([path, res.status]).toEqual([path, 200]);
    return res.body;
  };
  const tileOf = (body: { tiles: Tile[] }, key: string): Tile => {
    const found = body.tiles.find((t) => t.key === key);
    if (!found) throw new Error(`No tile ${key}`);
    return found;
  };

  /** The total of the list a drill opens, read through the real list endpoint. */
  const listTotal = async (actor: HttpActor, drill: Drill) => {
    const q = drill.query;
    const pass = (names: string[]) =>
      names
        .filter((n) => q[n] !== undefined)
        .map((n) => `${n}=${encodeURIComponent(q[n])}`);
    switch (drill.route) {
      case '/work': {
        const params = [
          ...(q.scope === 'reach' ? [] : ['mine=true']),
          ...pass([
            'open',
            'pastDue',
            'status',
            'unassigned',
            'ownerEmployeeId',
          ]),
          'take=1',
        ];
        return (await ok(actor, `/work-items?${params.join('&')}`)).total;
      }
      case '/work/blockers':
        return (
          await ok(
            actor,
            `/work-blockers?${[
              ...pass([
                'status',
                'overdue',
                'raisedTo',
                'cause',
                'ownerEmployeeId',
                'workOwnerEmployeeId',
              ]),
              'take=1',
            ].join('&')}`,
          )
        ).total;
      case '/approvals':
        return (
          await ok(
            actor,
            `/approvals?${[...pass(['status', 'submittedBefore', 'moduleKey']), 'pageSize=1'].join('&')}`,
          )
        ).total;
      default:
        return undefined as never;
    }
  };

  const reconcile = async (actor: HttpActor, tiles: Tile[]) => {
    const checked: string[] = [];
    for (const tile of tiles) {
      if (tile.drill && tile.drill.route !== '/work/operations') {
        if (tile.state === 'UNAVAILABLE') {
          expect(tile.value).toBeNull();
        } else {
          expect({
            tile: tile.key,
            value: tile.value,
          }).toEqual({
            tile: tile.key,
            value: await listTotal(actor, tile.drill),
          });
          checked.push(tile.key);
        }
      }
      for (const entry of tile.breakdown ?? []) {
        if (!entry.drill || entry.drill.route === '/work/operations') continue;
        expect({
          entry: `${tile.key}/${entry.key}`,
          value: entry.value,
        }).toEqual({
          entry: `${tile.key}/${entry.key}`,
          value: await listTotal(actor, entry.drill),
        });
        checked.push(`${tile.key}/${entry.key}`);
      }
    }
    return checked;
  };

  const sheetFor = async (
    forTenant: string,
    employeeId: string,
    date: Date,
  ) => {
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const existing = await prisma.timesheet.findFirst({
      where: { tenantId: forTenant, employeeId, year, month },
      select: { id: true },
    });
    if (existing) return existing.id;
    return (
      await prisma.timesheet.create({
        data: {
          tenantId: forTenant,
          employeeId,
          year,
          month,
          periodStart: new Date(Date.UTC(year, month - 1, 1)),
          periodEnd: new Date(Date.UTC(year, month, 0)),
        },
        select: { id: true },
      })
    ).id;
  };
  const approvedEntry = async (
    forTenant: string,
    employeeId: string,
    date: Date,
    hours: string,
  ) => {
    const day = new Date(date.toISOString().slice(0, 10) + 'T00:00:00Z');
    await prisma.timesheetEntry.create({
      data: {
        tenantId: forTenant,
        timesheetId: await sheetFor(forTenant, employeeId, day),
        employeeId,
        date: day,
        dayOfWeek: 'MONDAY',
        entryType: 'ON_WORK',
        approvalStatus: 'APPROVED',
        hours,
      } as never,
    });
  };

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
    app.useGlobalFilters(app.get(HttpExceptionFilter));
    await app.init();
    prisma = app.get(PrismaService);
    entitlements = app.get(TenantEntitlementService);
    fixtures = new DbFixtures(prisma, 'wops');
    actors = new HttpActors(app, suffix);

    const tenant = await fixtures.createTenant('wops');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unitA = await fixtures.createBusinessUnit(tenantId, org, 'a');
    const unitB = await fixtures.createBusinessUnit(tenantId, org, 'b');
    const unitQ = await fixtures.createBusinessUnit(tenantId, org, 'q');

    const baseKeys = ['work-items.read', 'work-items.write', 'projects.read'];
    const mk = async (
      label: string,
      unit: string,
      level: SecurityAccessLevel,
      keys: string[],
      forTenant = tenantId,
    ) => {
      const made = await scopedActor(prisma, actors, {
        tenantId: forTenant,
        unit,
        label,
        suffix,
        keys,
        level,
        privileges: rw,
        employee: { lastName: `Surname${label}${suffix}` },
      });
      emp[label] = made.employeeId;
      return made.actor;
    };
    ceo = await mk('ceo', unitA, SecurityAccessLevel.TENANT, [
      ...baseKeys,
      'approvals.manage',
      'dashboard.view',
    ]);
    mgr = await mk('mgr', unitA, SecurityAccessLevel.BUSINESS_UNIT, baseKeys);
    ana = await mk('ana', unitA, SecurityAccessLevel.SELF, [
      'work-items.read',
      'work-items.write',
    ]);
    await mk('dee', unitA, SecurityAccessLevel.SELF, ['work-items.read']);
    cy = await mk('cy', unitB, SecurityAccessLevel.SELF, ['work-items.read']);
    quiet = await mk('quiet', unitQ, SecurityAccessLevel.BUSINESS_UNIT, [
      'work-items.read',
    ]);
    // Project reads and (for the approvals list) user preferences, by role.
    for (const [label, level] of [
      ['ceo', SecurityAccessLevel.TENANT],
      ['mgr', SecurityAccessLevel.BUSINESS_UNIT],
    ] as const) {
      const role = await prisma.role.findFirstOrThrow({
        where: { tenantId, key: `sa-${label}-${suffix}` },
        select: { id: true },
      });
      await prisma.rolePrivilege.create({
        data: {
          tenantId,
          roleId: role.id,
          entityKey: ENTITY_KEYS.PROJECTS,
          privilege: SecurityPrivilege.READ,
          accessLevel: level,
        },
      });
      if (label === 'ceo') {
        await prisma.rolePrivilege.create({
          data: {
            tenantId,
            roleId: role.id,
            entityKey: ENTITY_KEYS.USER_PREFERENCES,
            privilege: SecurityPrivilege.READ,
            accessLevel: SecurityAccessLevel.TENANT,
          },
        });
      }
    }

    const other = await fixtures.createTenant('wopsx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      SecurityAccessLevel.TENANT,
      baseKeys,
      other.id,
    );
    const outsiderRole = await prisma.role.findFirstOrThrow({
      where: { tenantId: other.id, key: `sa-outsider-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.create({
      data: {
        tenantId: other.id,
        roleId: outsiderRole.id,
        entityKey: ENTITY_KEYS.PROJECTS,
        privilege: SecurityPrivilege.READ,
        accessLevel: SecurityAccessLevel.TENANT,
      },
    });

    // ----- work, hand-seeded so every figure can be counted by eye.
    const item = (
      owner: string | null,
      title: string,
      extra: Record<string, unknown> = {},
      forTenant = tenantId,
    ) =>
      prisma.workItem.create({
        data: {
          tenantId: forTenant,
          kind: 'TASK',
          title: `${title} ${suffix}`,
          description: SECRETS.itemDescription,
          ownerEmployeeId: owner,
          ...extra,
        } as never,
        select: { id: true },
      });
    const a1 = await item(emp.ana, 'A1 overdue', {
      status: 'OPEN',
      dueAt: daysAgo(2),
    });
    const a2 = await item(emp.ana, 'A2 in progress', {
      status: 'IN_PROGRESS',
    });
    const a3 = await item(emp.ana, 'A3 blocked', {
      status: 'BLOCKED',
      dueAt: daysAgo(1),
    });
    const a4 = await item(emp.ana, 'A4 done', {
      status: 'DONE',
      startedAt: daysAgo(5),
      completedAt: daysAgo(1),
    });
    const m1 = await item(emp.mgr, 'M1 overdue', {
      status: 'OPEN',
      dueAt: daysAgo(3),
    });
    const c1 = await item(emp.cy, 'C1 overdue', {
      status: 'OPEN',
      dueAt: daysAgo(1),
    });
    await item(null, 'U1 unowned', { status: 'OPEN', createdById: mgr.id });
    await item(emp.outsider, 'X1 other tenant', { status: 'OPEN' }, other.id);

    // Ana contributes to A1 (estimate = 150 % of the net capacity ahead) and to A2
    // (no estimate: counted apart, never as zero).
    await prisma.workItemContributor.create({
      data: {
        tenantId,
        workItemId: a1.id,
        employeeId: emp.ana,
        estimateMinutes: (netAhead * 3) / 2,
      },
    });
    await prisma.workItemContributor.create({
      data: { tenantId, workItemId: a2.id, employeeId: emp.ana },
    });

    // ----- blockers, with the cause a person judged on each.
    const blocker = (data: Record<string, unknown>) =>
      prisma.workItemBlocker.create({
        data: { tenantId, reason: SECRETS.blockerReason, ...data } as never,
        select: { id: true },
      });
    await blocker({
      workItemId: a3.id,
      category: 'EXTERNAL_PARTY',
      cause: 'EXTERNAL',
      raisedAt: daysAgo(8),
    });
    await blocker({
      workItemId: m1.id,
      category: 'OTHER',
      cause: 'UNDETERMINED',
      ownerEmployeeId: emp.mgr,
      dueAt: daysAgo(1),
      raisedAt: daysAgo(2),
    });
    await blocker({
      workItemId: c1.id,
      category: 'WAITING_ON_PERSON',
      cause: 'MANAGEMENT',
      ownerEmployeeId: emp.ana,
      raisedAt: daysAgo(3),
    });
    await blocker({
      workItemId: a2.id,
      category: 'OTHER',
      cause: 'WORKER_CONTROLLABLE',
      status: 'RESOLVED',
      raisedAt: daysAgo(6),
      resolvedAt: daysAgo(4),
    });
    await prisma.workItemOwnerChange.create({
      data: {
        tenantId,
        workItemId: a1.id,
        toEmployeeId: emp.ana,
        createdAt: daysAgo(3),
      },
    });
    void a4;

    // ----- approvals: two kinds of request, three pending, two over the threshold.
    for (const [moduleKey, age] of [
      ['wopsa', 10],
      ['wopsa', 1],
      ['wopsb', 5],
    ] as const) {
      await prisma.approvalRequest.create({
        data: {
          tenantId,
          moduleKey,
          entityType: 'test',
          entityId: randomUUID(),
          title: `Request ${suffix}`,
          submittedByUserId: ceo.id,
          status: 'PENDING',
          submittedAtUtc: daysAgo(age),
        },
      });
    }

    // ----- time evidence: Ana worked 12 hours on each of her six latest weekdays
    // before today (240 minutes past her 480-minute day each); Cy has only an old
    // entry; another tenant's person has one twenty days old.
    let given = 0;
    for (let back = 1; given < 6 && back < 29; back += 1) {
      const day = new Date(today00.getTime() - back * DAY);
      if (!isWeekday(day)) continue;
      await approvedEntry(tenantId, emp.ana, day, '12.00');
      given += 1;
    }
    await approvedEntry(tenantId, emp.cy, daysAgo(20), '4.00');
    await approvedEntry(other.id, emp.outsider, daysAgo(20), '4.00');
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

    // ----- projects for the forecast.
    const project = async (name: string, data: Record<string, unknown> = {}) =>
      (
        await prisma.project.create({
          data: {
            tenantId,
            businessUnitId: unitA,
            name: `${name} ${suffix}`,
            ...data,
          } as never,
          select: { id: true },
        })
      ).id;
    projects.late = await project('Late', {
      endDate: new Date(today00.getTime() - DAY),
    });
    projects.open = await project('Open ended');
    projects.empty = await project('Unestimated');
    const pItem = async (projectKey: string, estimate: number | null) => {
      const created = await item(emp.ana, `P ${projectKey}`, {
        status: 'OPEN',
        projectId: projects[projectKey],
      });
      await prisma.workItemContributor.create({
        data: {
          tenantId,
          workItemId: created.id,
          employeeId: emp.ana,
          estimateMinutes: estimate,
        },
      });
    };
    await pItem('late', 2400);
    await pItem('open', 960);
    await pItem('empty', null);
  });

  afterAll(async () => {
    try {
      entitlements?.invalidateAll();
      for (const id of [tenantId, otherTenantId]) {
        await prisma.workQualityReview.deleteMany({ where: { tenantId: id } });
        await prisma.laborRate.deleteMany({ where: { tenantId: id } });
        await prisma.approvalRequest.deleteMany({ where: { tenantId: id } });
        await prisma.workItemBlocker.deleteMany({ where: { tenantId: id } });
        await prisma.workItemOwnerChange.deleteMany({
          where: { tenantId: id },
        });
        await prisma.workItemContributor.deleteMany({
          where: { tenantId: id },
        });
        await prisma.workItem.deleteMany({ where: { tenantId: id } });
        await prisma.project.deleteMany({ where: { tenantId: id } });
        await prisma.timesheetEntry.deleteMany({ where: { tenantId: id } });
        await prisma.timesheet.deleteMany({ where: { tenantId: id } });
      }
      await prisma.employee.deleteMany({
        where: { tenantId: { in: [tenantId, otherTenantId] } },
      });
      await actors.cleanup();
      await fixtures.cleanup();
      if (planIds.length) {
        await prisma.plan.deleteMany({ where: { id: { in: planIds } } });
      }
    } finally {
      await app.close();
    }
  });

  // ------------------------------------------------------------------ reach

  describe('reach', () => {
    it('refuses the overview and accountability to someone whose reach is only themselves', async () => {
      for (const path of [
        '/work-operations/overview',
        '/work-operations/accountability',
      ]) {
        for (const actor of [ana, cy]) {
          const res = await get(actor, path);
          expect([path, res.status]).toEqual([path, 403]);
          expect(res.body.code ?? res.body.errorCode).toBe(
            'WORK_OPERATIONS_REACH_REQUIRED',
          );
        }
      }
      expect(
        (await get(ana, '/work-operations/overview')).body.message,
      ).not.toMatch(/Surname/);
    });

    it('rejects an anonymous caller and unknown query fields', async () => {
      expect(
        (await request(app.getHttpServer()).get('/work-operations/overview'))
          .status,
      ).toBe(401);
      expect(
        (await get(mgr, '/work-operations/health-alerts?rule=BOSS')).status,
      ).toBe(400);
      expect(
        (await get(mgr, '/work-operations/health-alerts?tenantId=x')).status,
      ).toBe(400);
    });

    it('states who each view covered', async () => {
      expect((await ok(mgr, '/work-operations/overview')).scope).toEqual({
        kind: 'REACH',
        count: 4,
      });
      expect((await ok(ceo, '/work-operations/overview')).scope).toEqual({
        kind: 'TENANT',
        count: 6,
      });
    });
  });

  // --------------------------------------------------------------- overview

  describe('overview: bottlenecks and approval delays', () => {
    it('gives the executive hand-counted figures', async () => {
      const body = await ok(ceo, '/work-operations/overview');
      // Ana A3 only; the others are not blocked.
      expect(tileOf(body, 'blocked_work').value).toBe(1);
      expect(tileOf(body, 'unassigned_work').value).toBe(1);
      // Open blockers raised over seven days ago: A3's, from eight days back.
      expect(tileOf(body, 'aged_blockers').value).toBe(1);
      const causes = tileOf(body, 'blockers_by_cause');
      expect(causes.value).toBe(3);
      expect(
        Object.fromEntries(
          (causes.breakdown ?? []).map((b) => [b.key, b.value]),
        ),
      ).toEqual({
        'cause:UNDETERMINED': 1,
        'cause:WORKER_CONTROLLABLE': 0,
        'cause:TEAM_CONTROLLABLE': 0,
        'cause:MANAGEMENT': 1,
        'cause:EXTERNAL': 1,
      });
      // Pending over three days: wopsa at 10 days and wopsb at 5; wopsa at 1 is not.
      const delays = tileOf(body, 'approval_delays');
      expect(delays.value).toBe(2);
      expect(
        Object.fromEntries(
          (delays.breakdown ?? []).map((b) => [b.key, b.value]),
        ),
      ).toEqual({ 'module:wopsa': 1, 'module:wopsb': 1 });
    });

    it('reconciles every drillable figure to the list it opens, for each reach', async () => {
      for (const actor of [ceo, mgr]) {
        const body = await ok(actor, '/work-operations/overview');
        const checked = await reconcile(actor, body.tiles);
        expect(checked.length).toBeGreaterThan(8);
      }
    });

    it('labels a figure the caller cannot read as unavailable, never zero', async () => {
      const body = await ok(mgr, '/work-operations/overview');
      const delays = tileOf(body, 'approval_delays');
      expect(delays.state).toBe('UNAVAILABLE');
      expect(delays.value).toBeNull();
      expect(typeof delays.reason).toBe('string');
    });

    it('shows a manager only the work of their unit', async () => {
      const body = await ok(mgr, '/work-operations/overview');
      // A3 is blocked work in unit A; Cy's C1 is out of reach.
      expect(tileOf(body, 'blocked_work').value).toBe(1);
      // M1's blocker and A3's blocker: Cy's blocker waits on Ana but sits on work
      // the manager cannot see.
      expect(tileOf(body, 'blockers_by_cause').value).toBe(2);
      expect(JSON.stringify(body)).not.toMatch(/Surnamecy/);
    });
  });

  // ------------------------------------------------------------ health alerts

  describe('workforce health alerts', () => {
    const alertsOf = async (actor: HttpActor, qs = '') =>
      (await ok(actor, `/work-operations/health-alerts${qs}`)) as {
        state: string;
        reason?: string;
        thresholds: Record<string, unknown>;
        alerts: Array<{
          rule: string;
          employeeId: string;
          state: string;
          reason?: string;
          evidence: Record<string, number>;
          threshold: unknown;
          explanation: string;
          drill: Drill;
        }>;
        notEvaluated: { noCapacity: number };
      };

    it('raises sustained overtime from hand-calculated evidence', async () => {
      const body = await alertsOf(ceo);
      const hit = body.alerts.find(
        (a) => a.rule === 'SUSTAINED_OVERTIME' && a.employeeId === emp.ana,
      );
      expect(hit).toBeDefined();
      // Six days of 720 recognised against a 480-minute day: 6 x 240 past capacity.
      expect(hit!.evidence).toEqual({
        overtimeMinutes: 1440,
        overtimeDays: 6,
        overtimePercentOfCapacity: Math.round((1440 * 100) / capacityMinutes),
        capacityMinutes,
      });
      expect(hit!.threshold).toEqual({
        percentOfCapacityAtLeast: 10,
        daysAtLeast: 5,
      });
      // No schedule: the capacity is assumed, and the alert says so.
      expect(hit!.state).toBe('PARTIAL');
      expect(hit!.reason).toMatch(/no schedule or an assumed one/);
    });

    it('raises missing time as missing evidence, not idleness', async () => {
      const body = await alertsOf(ceo);
      const hit = body.alerts.find(
        (a) => a.rule === 'MISSING_TIME' && a.employeeId === emp.dee,
      );
      expect(hit).toBeDefined();
      // Dee has no evidence, no blocker and no outage: all of capacity is missing.
      expect(hit!.evidence).toMatchObject({
        missingMinutes: capacityMinutes,
        missingPercentOfCapacity: 100,
        recognisedMinutes: 0,
        capacityMinutes,
      });
      expect(hit!.explanation).toMatch(/not proof of idleness/);
    });

    it('raises over-allocation and counts unestimated work apart', async () => {
      const body = await alertsOf(ceo);
      const hit = body.alerts.find(
        (a) => a.rule === 'OVER_ALLOCATION' && a.employeeId === emp.ana,
      );
      expect(hit).toBeDefined();
      expect(hit!.evidence).toMatchObject({
        // A1 at 1.5 x the net capacity ahead, plus the two project items estimated at
        // 2400 and 960 minutes; A2 and the unestimated project item have none.
        committedMinutes: (netAhead * 3) / 2 + 2400 + 960,
        netCapacityMinutes: netAhead,
        loadPercent: Math.round((((netAhead * 3) / 2 + 3360) * 100) / netAhead),
        unestimatedItems: 2,
      });
      expect(hit!.state).toBe('PARTIAL');
      expect(hit!.reason).toMatch(/no estimate/);
    });

    /** Writes tenant settings straight to the store, then drops the resolver cache. */
    const setSetting = async (
      category: string,
      key: string,
      value: string | number,
    ) => {
      await prisma.tenantSetting.upsert({
        where: { tenantId_category_key: { tenantId, category, key } },
        create: { tenantId, category, key, value },
        update: { value },
      });
      app.get(TenantSettingsResolverService).invalidateTenantCache(tenantId);
    };
    const clearSettings = async (category: string, keys: string[]) => {
      await prisma.tenantSetting.deleteMany({
        where: { tenantId, category, key: { in: keys } },
      });
      app.get(TenantSettingsResolverService).invalidateTenantCache(tenantId);
    };

    it('reads its thresholds from the tenant settings and says which it used', async () => {
      const keys = ['workOpsOvertimePercent', 'workOpsOverAllocationPercent'];
      try {
        // Ana: 1 440 overtime minutes is far under 90 % of capacity, and her load is
        // (1.5 x net + 3 360) / net, about 182 %, under 500 %.
        await setSetting('system', 'workOpsOvertimePercent', 90);
        await setSetting('system', 'workOpsOverAllocationPercent', 500);
        const tight = await alertsOf(ceo);
        expect(tight.thresholds).toMatchObject({
          SUSTAINED_OVERTIME: { percentOfCapacityAtLeast: 90, daysAtLeast: 5 },
          OVER_ALLOCATION: { loadPercentAtLeast: 500 },
        });
        expect(
          tight.alerts.some(
            (a) => a.rule === 'SUSTAINED_OVERTIME' && a.employeeId === emp.ana,
          ),
        ).toBe(false);
        expect(
          tight.alerts.some(
            (a) => a.rule === 'OVER_ALLOCATION' && a.employeeId === emp.ana,
          ),
        ).toBe(false);
        // The missing-time alert, whose threshold was not touched, is unchanged.
        expect(
          tight.alerts.some(
            (a) => a.rule === 'MISSING_TIME' && a.employeeId === emp.dee,
          ),
        ).toBe(true);
      } finally {
        await clearSettings('system', keys);
      }
      // Back to the shipped defaults: Ana's alerts return with the original threshold.
      const back = await alertsOf(ceo);
      expect(back.thresholds).toMatchObject({
        SUSTAINED_OVERTIME: { percentOfCapacityAtLeast: 10, daysAtLeast: 5 },
        MISSING_TIME: {
          percentOfCapacityAtLeast: 50,
          capacityMinutesAtLeast: 2400,
        },
        OVER_ALLOCATION: { loadPercentAtLeast: 110 },
      });
      expect(
        back.alerts.some(
          (a) => a.rule === 'SUSTAINED_OVERTIME' && a.employeeId === emp.ana,
        ),
      ).toBe(true);
    });

    it('ignores a stored threshold outside its bounds instead of widening an alert', async () => {
      try {
        await setSetting('system', 'workOpsOvertimePercent', 0);
        await setSetting('system', 'workOpsOverAllocationPercent', 99999);
        const body = await alertsOf(ceo);
        expect(body.thresholds).toMatchObject({
          SUSTAINED_OVERTIME: { percentOfCapacityAtLeast: 10 },
          OVER_ALLOCATION: { loadPercentAtLeast: 110 },
        });
      } finally {
        await clearSettings('system', [
          'workOpsOvertimePercent',
          'workOpsOverAllocationPercent',
        ]);
      }
    });

    it('cuts its window on the tenant wall clock, not UTC days', async () => {
      const utc = await alertsOf(ceo);
      expect(utc).toMatchObject({
        window: { basis: 'WORK_ZONE_DAYS', timeZone: 'UTC' },
      });
      try {
        await setSetting('organization', 'timezone', 'Pacific/Kiritimati');
        const body = (await alertsOf(ceo)) as unknown as {
          window: { from: string; to: string; timeZone: string };
        };
        // UTC+14: the local date is never the UTC date for part of every day, and the
        // window is thirty local days ending on the local today.
        const localToday = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Pacific/Kiritimati',
        }).format(new Date());
        expect(body.window.timeZone).toBe('Pacific/Kiritimati');
        expect(body.window.to).toBe(localToday);
        const days =
          (Date.parse(`${body.window.to}T00:00:00Z`) -
            Date.parse(`${body.window.from}T00:00:00Z`)) /
          DAY;
        expect(days).toBe(29);
      } finally {
        await clearSettings('organization', ['timezone']);
      }
    });

    it('labels evidence older than the threshold as stale', async () => {
      // The other tenant's only evidence is twenty days old.
      const body = await alertsOf(outsider);
      expect(body.state).toBe('STALE');
      expect(body.reason).toMatch(/older than 7 days/);
      for (const a of body.alerts) expect(a.state).toBe('STALE');
    });

    it('covers an employee with their own alerts only', async () => {
      const body = await alertsOf(ana);
      expect(body.alerts.length).toBeGreaterThan(0);
      for (const a of body.alerts) expect(a.employeeId).toBe(emp.ana);
      const asked = await alertsOf(ana, `?employeeId=${emp.cy}`);
      expect(asked.alerts).toEqual([]);
      expect(asked.state).toBe('UNAVAILABLE');
      expect(JSON.stringify(asked)).not.toMatch(/Surnamecy/);
    });

    it('filters by rule and reconciles the overview tile to the alert list', async () => {
      const only = await alertsOf(ceo, '?rule=OVER_ALLOCATION');
      expect(new Set(only.alerts.map((a) => a.rule))).toEqual(
        new Set(['OVER_ALLOCATION']),
      );
      for (const actor of [ceo, mgr]) {
        const all = await alertsOf(actor);
        const tile = tileOf(
          await ok(actor, '/work-operations/overview'),
          'health_alerts',
        );
        expect(tile.value).toBe(all.alerts.length);
        for (const entry of tile.breakdown ?? []) {
          expect(entry.value).toBe(
            all.alerts.filter((a) => `rule:${a.rule}` === entry.key).length,
          );
        }
      }
    });

    it('never puts a score or a rank on a person', async () => {
      const text = JSON.stringify(await alertsOf(ceo));
      expect(text).not.toMatch(/"(score|rank|rating|grade)"/i);
    });
  });

  // ----------------------------------------------------------- accountability

  describe('manager accountability', () => {
    const rowsOf = async (actor: HttpActor) =>
      (await ok(actor, '/work-operations/accountability')) as {
        ordering: string;
        state: string;
        rows: Array<{
          employeeId: string;
          name: string;
          overdueWork: { value: number; drill: Drill };
          overdueBlockers: { value: number; drill: Drill };
          openBlockersOnWork: {
            value: number;
            drill: Drill;
            byCause: Record<string, number>;
            causeDrills: Record<string, Drill>;
          };
          readings: string[];
        }>;
      };

    it('lists people in name order with no score, and only those in reach', async () => {
      const body = await rowsOf(mgr);
      expect(body.ordering).toBe('NAME');
      const names = body.rows.map((r) => r.name);
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
      expect(body.rows.map((r) => r.employeeId).sort()).toEqual(
        [emp.ana, emp.ceo, emp.dee, emp.mgr].sort(),
      );
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/"(score|rank|rating|grade)"/i);
      expect(text).not.toMatch(/Surnamecy|Surnamequiet/);
    });

    it('gives hand-counted figures per person and reconciles each to its list', async () => {
      const body = await rowsOf(ceo);
      const row = (id: string) => body.rows.find((r) => r.employeeId === id)!;
      // Ana: A1 and A3 are past due; A3's external blocker is the one on her work.
      expect(row(emp.ana).overdueWork.value).toBe(2);
      expect(row(emp.ana).overdueBlockers.value).toBe(0);
      expect(row(emp.ana).openBlockersOnWork.byCause).toMatchObject({
        external: 1,
        undetermined: 0,
      });
      // Mgr: M1 past due, with its undetermined blocker owned and overdue.
      expect(row(emp.mgr).overdueWork.value).toBe(1);
      expect(row(emp.mgr).overdueBlockers.value).toBe(1);
      expect(row(emp.mgr).openBlockersOnWork.byCause).toMatchObject({
        undetermined: 1,
        external: 0,
      });
      // Cy: C1 past due, behind a management-judged blocker.
      expect(row(emp.cy).overdueWork.value).toBe(1);
      expect(row(emp.cy).openBlockersOnWork.byCause).toMatchObject({
        management: 1,
      });
      expect(row(emp.dee).overdueWork.value).toBe(0);
      for (const r of body.rows) {
        expect(r.overdueWork.value).toBe(
          await listTotal(ceo, r.overdueWork.drill),
        );
        expect(r.overdueBlockers.value).toBe(
          await listTotal(ceo, r.overdueBlockers.drill),
        );
        expect(r.openBlockersOnWork.value).toBe(
          await listTotal(ceo, r.openBlockersOnWork.drill),
        );
        for (const [cause, drill] of Object.entries(
          r.openBlockersOnWork.causeDrills,
        )) {
          const counted = {
            UNDETERMINED: r.openBlockersOnWork.byCause.undetermined,
            WORKER_CONTROLLABLE:
              r.openBlockersOnWork.byCause.workerControllable,
            TEAM_CONTROLLABLE: r.openBlockersOnWork.byCause.teamControllable,
            MANAGEMENT: r.openBlockersOnWork.byCause.management,
            EXTERNAL: r.openBlockersOnWork.byCause.external,
          }[cause];
          expect({ who: r.name, cause, n: counted }).toEqual({
            who: r.name,
            cause,
            n: await listTotal(ceo, drill),
          });
        }
      }
    });

    it('keeps underallocation, external blockers and unjudged causes apart', async () => {
      const body = await rowsOf(ceo);
      const reads = (id: string) =>
        body.rows.find((r) => r.employeeId === id)!.readings;
      // Ana: overdue work behind an external blocker, and nothing assumed about her.
      expect(reads(emp.ana)).toContain('EXTERNALLY_BLOCKED');
      expect(reads(emp.ana)).not.toContain('UNDER_ALLOCATED');
      expect(reads(emp.ana)).not.toContain('LOW_RECOGNISED_OUTPUT');
      // Mgr: the cause was never judged, so it is not assumed.
      expect(reads(emp.mgr)).toContain('BLOCKER_CAUSE_NOT_JUDGED');
      expect(reads(emp.mgr)).not.toContain('EXTERNALLY_BLOCKED');
      // Cy: management-judged cause counts as outside the person.
      expect(reads(emp.cy)).toContain('EXTERNALLY_BLOCKED');
      // Dee: scheduled time and no work at all.
      expect(reads(emp.dee)).toContain('UNDER_ALLOCATED');
      // Assumed capacity is stated, not hidden.
      expect(reads(emp.dee)).toContain('EVIDENCE_MISSING');
    });
  });

  // ----------------------------------------------------------------- timeline

  describe('employee timeline', () => {
    const timeline = (actor: HttpActor, qs = '') =>
      get(actor, `/work-operations/timeline${qs}`);

    it('gives an employee their own events, newest first, with what is not recorded', async () => {
      const res = await timeline(ana);
      expect(res.status).toBe(200);
      expect(res.body.employee).toMatchObject({ id: emp.ana, isSelf: true });
      const kinds = (res.body.events as Array<{ kind: string }>).map(
        (e) => e.kind,
      );
      const count = (k: string) => kinds.filter((x) => x === k).length;
      expect([
        count('WORK_ASSIGNED'),
        count('WORK_STARTED'),
        count('WORK_COMPLETED'),
        count('BLOCKER_RAISED'),
        count('BLOCKER_RESOLVED'),
      ]).toEqual([1, 1, 1, 2, 1]);
      const times = (res.body.events as Array<{ at: string }>).map((e) => e.at);
      expect(times).toEqual([...times].sort().reverse());
      // Ana holds no work-quality.read, so review outcomes are withheld and said so.
      expect(res.body.notRecorded).toEqual([
        'STATUS_CHANGES_OTHER_THAN_START_AND_COMPLETION',
        'REVIEW_OUTCOMES_NEED_WORK_QUALITY_READ',
      ]);
      expect(kinds.some((k) => k.startsWith('REVIEW_'))).toBe(false);
      expect(JSON.stringify(res.body)).not.toContain(SECRETS.blockerReason);
    });

    it('adds review outcomes to the timeline only for a caller who may read work quality', async () => {
      const rubric = await prisma.workQualityRubric.create({
        data: {
          tenantId,
          key: `op-rubric-${suffix}`,
          name: 'Operations rubric',
        },
        select: { id: true },
      });
      const version = await prisma.workQualityRubricVersion.create({
        data: {
          tenantId,
          rubricId: rubric.id,
          version: 1,
          status: 'PUBLISHED',
          definition: { criteria: [] },
        },
        select: { id: true },
      });
      const item = await prisma.workItem.findFirstOrThrow({
        where: { tenantId, ownerEmployeeId: emp.ana },
        select: { id: true },
      });
      const base = {
        tenantId,
        workItemId: item.id,
        rubricVersionId: version.id,
        subjectEmployeeId: emp.ana,
        status: 'REVIEWED' as const,
      };
      // Three reviewed samples at hand-picked moments, one waived and one pending, none
      // of which may appear, and one reviewed three days from the window's far edge.
      await prisma.workQualityReview.createMany({
        data: [
          { ...base, outcome: 'ACCEPTED', reviewedAt: daysAgo(3) },
          { ...base, outcome: 'REWORK', reviewedAt: daysAgo(2) },
          { ...base, outcome: 'DEFECT', reviewedAt: daysAgo(1) },
          { ...base, status: 'WAIVED' as const, reviewedAt: daysAgo(1) },
          { ...base, status: 'PENDING' as const, reviewedAt: null },
        ],
      });
      // work-items.read alone (a manager in reach): no review events, and it is said.
      const plain = await timeline(mgr, `?employeeId=${emp.ana}`);
      expect(
        (plain.body.events as Array<{ kind: string }>).some((e) =>
          e.kind.startsWith('REVIEW_'),
        ),
      ).toBe(false);
      expect(plain.body.notRecorded).toContain(
        'REVIEW_OUTCOMES_NEED_WORK_QUALITY_READ',
      );
      // The same manager once they hold work-quality.read.
      const role = await prisma.role.findFirstOrThrow({
        where: { tenantId, key: `sa-mgr-${suffix}` },
        select: { id: true },
      });
      const permission = await prisma.permission.upsert({
        where: { tenantId_key: { tenantId, key: 'work-quality.read' } },
        update: {},
        create: { tenantId, key: 'work-quality.read', name: 'Read quality' },
        select: { id: true },
      });
      const link = await prisma.rolePermission.create({
        data: { tenantId, roleId: role.id, permissionId: permission.id },
        select: { id: true },
      });
      try {
        const full = await timeline(mgr, `?employeeId=${emp.ana}`);
        expect(full.status).toBe(200);
        const reviews = (
          full.body.events as Array<{ kind: string; at: string }>
        ).filter((e) => e.kind.startsWith('REVIEW_'));
        // Newest first; waived and pending samples are not events.
        expect(reviews.map((e) => e.kind)).toEqual([
          'REVIEW_DEFECT',
          'REVIEW_REWORK',
          'REVIEW_ACCEPTED',
        ]);
        expect(full.body.notRecorded).not.toContain(
          'REVIEW_OUTCOMES_NEED_WORK_QUALITY_READ',
        );
        // A manager outside Ana's reach still cannot read her timeline at all.
        expect((await timeline(quiet, `?employeeId=${emp.ana}`)).status).toBe(
          404,
        );
      } finally {
        await prisma.rolePermission.delete({ where: { id: link.id } });
      }
    });

    it('lets a manager read someone in reach and no one else', async () => {
      const res = await timeline(mgr, `?employeeId=${emp.ana}`);
      expect(res.status).toBe(200);
      expect(res.body.employee.isSelf).toBe(false);
      expect((await timeline(mgr, `?employeeId=${emp.cy}`)).status).toBe(404);
      expect((await timeline(ana, `?employeeId=${emp.mgr}`)).status).toBe(404);
      expect((await timeline(quiet, `?employeeId=${emp.ana}`)).status).toBe(
        404,
      );
    });

    it('does not cross tenants', async () => {
      expect((await timeline(ceo, `?employeeId=${emp.outsider}`)).status).toBe(
        404,
      );
      expect((await timeline(outsider, `?employeeId=${emp.ana}`)).status).toBe(
        404,
      );
    });

    it('refuses an empty or oversized period with the catalog code', async () => {
      const from = new Date().toISOString();
      const to = daysAgo(1).toISOString();
      const res = await timeline(ana, `?from=${from}&to=${to}`);
      expect(res.status).toBe(400);
      expect(res.body.errorCode ?? res.body.code).toBe(
        'WORK_OPERATIONS_PERIOD_INVALID',
      );
      const wide = await timeline(
        ana,
        `?from=${daysAgo(200).toISOString()}&to=${new Date().toISOString()}`,
      );
      expect(wide.status).toBe(400);
    });
  });

  // ----------------------------------------------------------------- forecast

  describe('delivery forecast', () => {
    it('reads the same forecast the planning page does and sets it beside the planned end', async () => {
      const body = await ok(ceo, '/work-operations/forecast');
      const row = (key: string) =>
        body.projects.find(
          (p: { projectId: string }) => p.projectId === projects[key],
        );
      for (const key of ['late', 'open']) {
        const planning = await ok(
          ceo,
          `/work-planning/projects/${projects[key]}/forecast`,
        );
        expect(row(key).forecast).toEqual(planning.forecast);
      }
      // Planned end was yesterday: even every net minute cannot land earlier.
      expect(row('late').againstPlan).toBe('PAST_PLANNED_END_AT_FULL_CAPACITY');
      expect(row('open').againstPlan).toBe('NO_PLANNED_END');
      // No estimate: unavailable with a reason, not a date and not zero.
      expect(row('empty').state).toBe('UNAVAILABLE');
      expect(row('empty').forecast).toMatchObject({ available: false });
      expect(typeof row('empty').reason).toBe('string');
      const names = body.projects.map(
        (p: { projectName: string }) => p.projectName,
      );
      expect(names).toEqual(
        [...names].sort((a: string, b: string) => a.localeCompare(b)),
      );
    });

    it('is refused without people reach or the project read permission', async () => {
      expect((await get(ana, '/work-operations/forecast')).status).toBe(403);
      expect((await get(quiet, '/work-operations/forecast')).status).toBe(403);
    });

    it('does not show another tenant or a project outside reach', async () => {
      const body = await ok(mgr, '/work-operations/forecast');
      expect(JSON.stringify(body)).not.toMatch(/X1 other tenant/);
      const other = await get(outsider, '/work-operations/forecast');
      expect(other.status).toBe(200);
      expect(other.body.projects).toEqual([]);
    });
  });

  // ------------------------------------------------------------------ leakage

  describe('no leakage', () => {
    it('carries no secret text, rate or out-of-reach person in any response for a manager', async () => {
      const texts: string[] = [];
      for (const path of [
        '/work-operations/overview',
        '/work-operations/accountability',
        '/work-operations/health-alerts',
        `/work-operations/timeline?employeeId=${emp.ana}`,
        '/work-operations/forecast',
      ]) {
        texts.push(JSON.stringify(await ok(mgr, path)));
      }
      const all = texts.join('\n');
      for (const secret of Object.values(SECRETS)) {
        expect(all).not.toContain(secret);
      }
      expect(all).not.toMatch(/Surnamecy|Surnamequiet|Surnameoutsider/);
    });

    it("keeps an employee's own responses free of other people", async () => {
      const text = JSON.stringify([
        await ok(ana, '/work-operations/health-alerts'),
        await ok(ana, '/work-operations/timeline'),
      ]);
      expect(text).not.toMatch(/Surname(cy|mgr|dee|ceo|quiet|outsider)/);
      expect(text).not.toContain(SECRETS.rate);
    });
  });

  // -------------------------------------------------------------- entitlement

  describe('plan entitlement', () => {
    it('serves work-management plans the overview and keeps the forecast for work-intelligence', async () => {
      const plan = async (label: string, features: Record<string, boolean>) => {
        const created = await prisma.plan.create({
          data: {
            key: `wops-${label}-${suffix}`,
            name: `Ops ${label}`,
            features: {
              create: Object.entries(features).map(
                ([featureKey, isEnabled]) => ({
                  featureKey,
                  isEnabled,
                }),
              ),
            },
          },
          select: { id: true },
        });
        planIds.push(created.id);
        return created.id;
      };
      await prisma.subscription.create({
        data: {
          tenantId,
          planId: await plan('starter', { payroll: true }),
          status: 'ACTIVE',
          startDate: new Date(),
        },
      });
      await prisma.subscription.create({
        data: {
          tenantId: otherTenantId,
          planId: await plan('growth', { 'work-management': true }),
          status: 'ACTIVE',
          startDate: new Date(),
        },
      });
      const stub = jest
        .spyOn(entitlements, 'mode')
        .mockResolvedValue('ENFORCE');
      entitlements.invalidateAll();
      try {
        const refused = await get(ceo, '/work-operations/overview');
        expect(refused.status).toBe(403);
        expect(refused.body.errorCode).toBe('TENANT_FEATURE_NOT_ENTITLED');
        expect((await get(outsider, '/work-operations/overview')).status).toBe(
          200,
        );
        const noForecast = await get(outsider, '/work-operations/forecast');
        expect(noForecast.status).toBe(403);
      } finally {
        stub.mockRestore();
        entitlements.invalidateAll();
      }
    });
  });
});
