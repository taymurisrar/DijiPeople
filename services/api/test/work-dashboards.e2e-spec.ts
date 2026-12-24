/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- supertest response bodies are untyped JSON */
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
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-18.S1: role dashboards, against a real database, real guards, real
 * HTTP. What is proved: each role sees only the view its reach allows; every tile is
 * computed under the caller's own scope; every drillable tile equals the total of
 * the list its `drill` opens (the reconciliation); missing or old evidence is
 * labelled and never a quiet zero; no person, rate or evidence text is ever in a
 * tile; and nothing crosses a tenant or a plan.
 */
const SECRETS = {
  blockerReason: 'SECRET-BLOCKER-REASON-181',
  itemDescription: 'SECRET-ITEM-DESCRIPTION-182',
  dailyBody: 'SECRET-DAILY-BODY-183',
  handoverNote: 'SECRET-HANDOVER-NOTE-184',
  decisionText: 'SECRET-DECISION-TEXT-185',
  decisionContext: 'SECRET-DECISION-CONTEXT-186',
  rate: '987.6543',
};

type Drill = { route: string; query: Record<string, string> };
type Tile = {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  asOf: string;
  scope: { kind: string; count: number | null };
  state: 'OK' | 'UNAVAILABLE' | 'STALE' | 'PARTIAL';
  reason?: string;
  drill: Drill | null;
  breakdown?: Array<{
    key: string;
    label: string;
    value: number;
    drill: Drill | null;
  }>;
  range?: { min: number; max: number } | null;
  explanation?: string;
  basis?: string;
};

describeWithDatabase()('Role dashboards (e2e)', () => {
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
  let hr: HttpActor;
  let mgr: HttpActor;
  let ana: HttpActor;
  let cy: HttpActor;
  let quiet: HttpActor;
  let outsider: HttpActor;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);
  const planIds: string[] = [];

  const DAY = 86_400_000;
  const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
  const rw = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];

  const get = (actor: HttpActor, path: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');

  const dash = async (actor: HttpActor, role?: string) => {
    const res = await get(
      actor,
      `/work-dashboards/me${role ? `?role=${role}` : ''}`,
    );
    return res;
  };
  const view = async (actor: HttpActor, role?: string) => {
    const res = await dash(actor, role);
    expect(res.status).toBe(200);
    return res.body as {
      role: string;
      availableRoles: string[];
      asOf: string;
      scope: { kind: string; count: number };
      tiles: Tile[];
    };
  };
  const tileOf = (body: { tiles: Tile[] }, key: string): Tile => {
    const found = body.tiles.find((t) => t.key === key);
    if (!found) throw new Error(`No tile ${key}`);
    return found;
  };

  /** The total of the list a drill opens, read through the real list endpoint. */
  const listTotal = async (
    actor: HttpActor,
    drill: Drill,
  ): Promise<number | null> => {
    const q = drill.query;
    const pass = (names: string[]) =>
      names
        .filter((n) => q[n] !== undefined)
        .map((n) => `${n}=${encodeURIComponent(q[n])}`);
    switch (drill.route) {
      case '/work': {
        // `scope=reach` is what turns My Work into the wider list.
        const params = [
          ...(q.scope === 'reach' ? [] : ['mine=true']),
          ...pass([
            'open',
            'pastDue',
            'overdue',
            'status',
            'createdBefore',
            'createdAfter',
          ]),
          'take=1',
        ];
        const res = await get(actor, `/work-items?${params.join('&')}`);
        expect(res.status).toBe(200);
        return res.body.total;
      }
      case '/work/blockers': {
        const res = await get(
          actor,
          `/work-blockers?${[...pass(['status', 'mine', 'overdue']), 'take=1'].join('&')}`,
        );
        expect(res.status).toBe(200);
        return res.body.total;
      }
      case '/work/decisions': {
        const path = q.openActions
          ? '/work-decisions/open-actions?take=1'
          : `/work-decisions?${[...pass(['status']), 'take=1'].join('&')}`;
        const res = await get(actor, path);
        expect(res.status).toBe(200);
        return res.body.total;
      }
      case '/approvals': {
        const res = await get(
          actor,
          `/approvals?${[...pass(['status', 'submittedBefore']), 'pageSize=1'].join('&')}`,
        );
        expect(res.status).toBe(200);
        return res.body.total;
      }
      case '/work/duties': {
        const res = await get(
          actor,
          `/work-duties/handovers?${[...pass(['status']), 'take=1'].join('&')}`,
        );
        expect(res.status).toBe(200);
        return res.body.total;
      }
      case '/work/daily-updates': {
        const res = await get(actor, `/daily-updates/missing?date=${q.date}`);
        expect(res.status).toBe(200);
        return res.body.people.length;
      }
      case '/work/utilization': {
        const from = new Date(`${q.from}T00:00:00.000Z`);
        const to = new Date(`${q.to}T00:00:00.000Z`);
        to.setUTCDate(to.getUTCDate() + 1);
        const res = await get(
          actor,
          `/work-utilization?from=${from.toISOString()}&to=${to.toISOString()}${q.employeeId ? `&employeeId=${q.employeeId}` : ''}`,
        );
        expect(res.status).toBe(200);
        const people: Array<{
          capacityMinutes: number;
          recognisedMinutes: number;
        }> = res.body.people;
        const capacity = people.reduce((n, p) => n + p.capacityMinutes, 0);
        if (capacity <= 0) return null;
        const recognised = people.reduce((n, p) => n + p.recognisedMinutes, 0);
        return Math.round((recognised / capacity) * 100);
      }
      case '/work/roster': {
        const res = await get(
          actor,
          `/work-roster/coverage?from=${q.from}&to=${q.to}&minimum=${q.minimum}`,
        );
        expect(res.status).toBe(200);
        return res.body.days.filter((d: { short: boolean }) => d.short).length;
      }
      default:
        return undefined as never;
    }
  };

  /** Every drillable figure of a view must equal the list it drills to. */
  const reconcile = async (actor: HttpActor, body: { tiles: Tile[] }) => {
    const checked: string[] = [];
    for (const tile of body.tiles) {
      if (tile.drill && tile.drill.route !== '/work/daily-update') {
        if (tile.state === 'UNAVAILABLE') {
          expect(tile.value).toBeNull();
        } else {
          const total = await listTotal(actor, tile.drill);
          expect({ tile: tile.key, value: tile.value }).toEqual({
            tile: tile.key,
            value: total,
          });
          checked.push(tile.key);
        }
      }
      for (const entry of tile.breakdown ?? []) {
        if (!entry.drill) continue;
        const total = await listTotal(actor, entry.drill);
        expect({
          entry: `${tile.key}/${entry.key}`,
          value: entry.value,
        }).toEqual({ entry: `${tile.key}/${entry.key}`, value: total });
        checked.push(`${tile.key}/${entry.key}`);
      }
    }
    return checked;
  };

  const sheetFor = async (employeeId: string, date: Date) => {
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const existing = await prisma.timesheet.findFirst({
      where: { tenantId, employeeId, year, month },
      select: { id: true },
    });
    if (existing) return existing.id;
    return (
      await prisma.timesheet.create({
        data: {
          tenantId,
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

  const approvedEntry = async (employeeId: string, date: Date) => {
    const day = new Date(date.toISOString().slice(0, 10) + 'T00:00:00Z');
    await prisma.timesheetEntry.create({
      data: {
        tenantId,
        timesheetId: await sheetFor(employeeId, day),
        employeeId,
        date: day,
        dayOfWeek: 'MONDAY',
        entryType: 'ON_WORK',
        approvalStatus: 'APPROVED',
        hours: '4.00',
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
    // As main.ts does: the refusal contract (`errorCode`) is what is asserted.
    app.useGlobalFilters(app.get(HttpExceptionFilter));
    await app.init();
    prisma = app.get(PrismaService);
    entitlements = app.get(TenantEntitlementService);
    fixtures = new DbFixtures(prisma, 'wdsh');
    actors = new HttpActors(app, suffix);

    const tenant = await fixtures.createTenant('wdsh');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unitA = await fixtures.createBusinessUnit(tenantId, org, 'a');
    const unitB = await fixtures.createBusinessUnit(tenantId, org, 'b');
    const unitQ = await fixtures.createBusinessUnit(tenantId, org, 'q');

    const baseKeys = [
      'work-items.read',
      'work-items.write',
      'daily-updates.read',
      'roster.manage',
      'dashboard.view',
    ];
    const mk = async (
      label: string,
      unit: string,
      level: SecurityAccessLevel,
      keys: string[],
      privileges = rw,
      forTenant = tenantId,
    ) => {
      const made = await scopedActor(prisma, actors, {
        tenantId: forTenant,
        unit,
        label,
        suffix,
        keys,
        level,
        privileges,
        // A surname nobody else shares, so a leak of a person is findable in a body.
        employee: { lastName: `Surname${label}${suffix}` },
      });
      emp[label] = made.employeeId;
      return made.actor;
    };
    // The real CEO role reads work and cannot change anybody's roster.
    ceo = await mk(
      'ceo',
      unitA,
      SecurityAccessLevel.TENANT,
      [...baseKeys, 'approvals.manage'],
      [SecurityPrivilege.READ],
    );
    hr = await mk('hr', unitA, SecurityAccessLevel.TENANT, [
      ...baseKeys,
      'approvals.manage',
    ]);
    mgr = await mk('mgr', unitA, SecurityAccessLevel.BUSINESS_UNIT, baseKeys);
    ana = await mk('ana', unitA, SecurityAccessLevel.SELF, [
      'work-items.read',
      'work-items.write',
      'daily-updates.read',
    ]);
    cy = await mk('cy', unitB, SecurityAccessLevel.SELF, [
      'work-items.read',
      'work-items.write',
      'daily-updates.read',
    ]);
    // A business-unit manager with neither daily updates, roster nor approvals.
    quiet = await mk('quiet', unitQ, SecurityAccessLevel.BUSINESS_UNIT, [
      'work-items.read',
      'work-items.write',
    ]);
    // The approvals list sits behind the dashboard permission and a user-preferences read.
    for (const label of ['ceo', 'hr']) {
      const role = await prisma.role.findFirstOrThrow({
        where: { tenantId, key: `sa-${label}-${suffix}` },
        select: { id: true },
      });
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

    const other = await fixtures.createTenant('wdshx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      SecurityAccessLevel.TENANT,
      baseKeys,
      rw,
      other.id,
    );

    // ----- work: hand-seeded so every expected number can be counted by eye.
    const item = (
      owner: string,
      title: string,
      createdDaysAgo: number,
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
          createdAt: daysAgo(createdDaysAgo),
          ...extra,
        } as never,
        select: { id: true },
      });
    const a1 = await item(emp.ana, 'A1 old overdue', 40, {
      status: 'OPEN',
      dueAt: daysAgo(2),
    });
    await item(emp.ana, 'A2 in progress', 3, { status: 'IN_PROGRESS' });
    await item(emp.ana, 'A3 done', 3, { status: 'DONE' });
    await item(emp.ana, 'A4 sla breach', 5, {
      status: 'IN_PROGRESS',
      resolutionDueAt: daysAgo(1),
    });
    await item(emp.mgr, 'M1 in review', 10, {
      status: 'IN_REVIEW',
      dueAt: new Date(Date.now() + 5 * DAY),
    });
    await item(emp.mgr, 'M2 blocked', 1, { status: 'BLOCKED' });
    await item(emp.cy, 'C1 overdue', 2, {
      status: 'OPEN',
      dueAt: daysAgo(1),
    });
    const c2 = await item(emp.cy, 'C2 sla breach', 20, {
      status: 'IN_PROGRESS',
      resolutionDueAt: daysAgo(3),
    });
    await item(
      emp.outsider,
      'X1 other tenant',
      4,
      { status: 'OPEN' },
      other.id,
    );

    // ----- blockers: one overdue on Ana's task, one waiting on Ana for Cy's task.
    const blocker = (data: Record<string, unknown>, forTenant = tenantId) =>
      prisma.workItemBlocker.create({
        data: {
          tenantId: forTenant,
          reason: SECRETS.blockerReason,
          ...data,
        } as never,
        select: { id: true },
      });
    await blocker({
      workItemId: a1.id,
      category: 'EXTERNAL_PARTY',
      dueAt: daysAgo(1),
      raisedAt: daysAgo(6),
      escalationLevel: 1,
    });
    await blocker({
      workItemId: c2.id,
      category: 'EQUIPMENT_OR_SYSTEM_DOWNTIME',
      ownerEmployeeId: emp.ana,
      raisedAt: daysAgo(4),
      escalationLevel: 2,
    });
    await blocker({
      workItemId: a1.id,
      category: 'OTHER',
      status: 'RESOLVED',
      raisedAt: daysAgo(8),
      resolvedAt: daysAgo(7),
    });

    // ----- decisions: one proposed, one decided with an overdue action (A1).
    const decision = (data: Record<string, unknown>) =>
      prisma.workDecision.create({
        data: {
          tenantId,
          decision: SECRETS.decisionText,
          context: SECRETS.decisionContext,
          createdById: hr.id,
          ...data,
        } as never,
        select: { id: true },
      });
    const d1 = await decision({
      title: `Adopt vendor ${suffix}`,
      status: 'DECIDED',
      decidedAt: daysAgo(2),
      ownerEmployeeId: emp.mgr,
    });
    await decision({
      title: `Budget cut ${suffix}`,
      status: 'PROPOSED',
      ownerEmployeeId: null,
    });
    await prisma.decisionAction.create({
      data: { tenantId, decisionId: d1.id, workItemId: a1.id },
    });

    // ----- approvals: two pending, one older than the three-day threshold.
    for (const [title, age] of [
      ['Old request', 10],
      ['New request', 1],
    ] as const) {
      await prisma.approvalRequest.create({
        data: {
          tenantId,
          moduleKey: 'wdsh',
          entityType: 'test',
          entityId: randomUUID(),
          title: `${title} ${suffix}`,
          submittedByUserId: hr.id,
          status: 'PENDING',
          submittedAtUtc: daysAgo(age),
        },
      });
    }

    // ----- daily updates are on; Ana reported yesterday, the rest of unit A did not.
    await prisma.dailyUpdatePolicy.create({
      data: {
        tenantId,
        enabled: true,
        workingDays: [1, 2, 3, 4, 5, 6, 7],
        deadlineMinutes: 60,
        timezone: 'UTC',
      },
    });
    const yesterday = new Date(
      `${daysAgo(1).toISOString().slice(0, 10)}T00:00:00Z`,
    );
    await prisma.dailyUpdate.create({
      data: {
        tenantId,
        employeeId: emp.ana,
        forDate: yesterday,
        status: 'SUBMITTED',
        summary: SECRETS.dailyBody,
      },
    });

    // ----- handovers: one to Ana, one between people she cannot see.
    await prisma.dutyHandover.create({
      data: {
        tenantId,
        fromEmployeeId: emp.mgr,
        toEmployeeId: emp.ana,
        note: SECRETS.handoverNote,
      },
    });
    await prisma.dutyHandover.create({
      data: {
        tenantId,
        fromEmployeeId: emp.cy,
        toEmployeeId: emp.quiet,
        note: SECRETS.handoverNote,
      },
    });

    // ----- evidence: Ana reported yesterday, Cy only twenty days ago.
    await approvedEntry(emp.ana, daysAgo(1));
    await approvedEntry(emp.cy, daysAgo(20));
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

  afterAll(async () => {
    try {
      entitlements?.invalidateAll();
      for (const id of [tenantId, otherTenantId]) {
        await prisma.laborRate.deleteMany({ where: { tenantId: id } });
        await prisma.dutyHandover.deleteMany({ where: { tenantId: id } });
        await prisma.approvalRequest.deleteMany({ where: { tenantId: id } });
        await prisma.dailyUpdate.deleteMany({ where: { tenantId: id } });
        await prisma.dailyUpdatePolicy.deleteMany({ where: { tenantId: id } });
        await prisma.decisionAction.deleteMany({ where: { tenantId: id } });
        await prisma.workDecision.deleteMany({ where: { tenantId: id } });
        await prisma.workItemBlocker.deleteMany({ where: { tenantId: id } });
        await prisma.workItem.deleteMany({ where: { tenantId: id } });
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

  // ------------------------------------------------------------------ roles

  describe('role views', () => {
    it('gives each person the highest view their reach allows, and lists the ones they may switch to', async () => {
      const ceoView = await view(ceo);
      expect([ceoView.role, ceoView.availableRoles]).toEqual([
        'EXECUTIVE',
        ['EXECUTIVE', 'MANAGER', 'EMPLOYEE'],
      ]);
      expect((await view(hr)).role).toBe('EXECUTIVE');
      const mgrView = await view(mgr);
      expect([mgrView.role, mgrView.availableRoles]).toEqual([
        'MANAGER',
        ['MANAGER', 'EMPLOYEE'],
      ]);
      const anaView = await view(ana);
      expect([anaView.role, anaView.availableRoles]).toEqual([
        'EMPLOYEE',
        ['EMPLOYEE'],
      ]);
    });

    it('refuses a role view the reach does not allow with a clear error code', async () => {
      for (const [actor, role] of [
        [ana, 'EXECUTIVE'],
        [ana, 'MANAGER'],
        [cy, 'MANAGER'],
        [mgr, 'EXECUTIVE'],
        [quiet, 'EXECUTIVE'],
      ] as const) {
        const res = await dash(actor, role);
        expect([role, res.status]).toEqual([role, 403]);
        expect(res.body.code ?? res.body.errorCode).toBe(
          'WORK_DASHBOARD_ROLE_FORBIDDEN',
        );
      }
      // A lower view is always allowed.
      expect((await view(ceo, 'EMPLOYEE')).role).toBe('EMPLOYEE');
      expect((await view(ceo, 'MANAGER')).role).toBe('MANAGER');
    });

    it('rejects an unknown role and an anonymous caller', async () => {
      expect((await dash(hr, 'BOSS')).status).toBe(400);
      const anon = await request(app.getHttpServer()).get(
        '/work-dashboards/me',
      );
      expect(anon.status).toBe(401);
    });
  });

  // ---------------------------------------------------------------- contract

  describe('tile contract', () => {
    it('gives every tile a label, a scope, an as-of time and a drill, and explains every non-current state', async () => {
      for (const [actor, role] of [
        [ceo, 'EXECUTIVE'],
        [mgr, 'MANAGER'],
        [quiet, 'MANAGER'],
        [ana, 'EMPLOYEE'],
        [cy, 'EMPLOYEE'],
      ] as const) {
        const body = await view(actor, role);
        expect(body.tiles.length).toBeGreaterThan(3);
        for (const tile of body.tiles) {
          expect(tile.label.length).toBeGreaterThan(0);
          expect(typeof tile.scope.kind).toBe('string');
          expect(Number.isNaN(Date.parse(tile.asOf))).toBe(false);
          expect(['OK', 'UNAVAILABLE', 'STALE', 'PARTIAL']).toContain(
            tile.state,
          );
          if (tile.state !== 'OK') {
            expect({ key: tile.key, reason: typeof tile.reason }).toEqual({
              key: tile.key,
              reason: 'string',
            });
          }
          // Unavailable is never a number: not a quiet zero.
          if (tile.state === 'UNAVAILABLE') expect(tile.value).toBeNull();
          if (tile.drill) expect(tile.drill.route.startsWith('/')).toBe(true);
        }
      }
    });
  });

  // ------------------------------------------------------------------- scope

  describe('scope', () => {
    it('shows an employee only their own work, blockers waiting on them and handovers addressed to them', async () => {
      const body = await view(ana);
      expect(body.scope).toEqual({ kind: 'SELF', count: 1 });
      expect(tileOf(body, 'my_open_tasks').value).toBe(3);
      expect(tileOf(body, 'my_overdue_tasks').value).toBe(1);
      // The blocker on Cy's task that waits on Ana, and not the one on her own task.
      expect(tileOf(body, 'my_blockers').value).toBe(1);
      expect(tileOf(body, 'my_handovers').value).toBe(1);
      // Every figure says whom it covered; handovers are read through their own rule.
      for (const tile of body.tiles) {
        expect(tile.scope.kind).toBe(
          tile.key === 'my_handovers' ? 'HANDOVERS_VISIBLE' : 'SELF',
        );
      }
      const cyView = await view(cy);
      expect(tileOf(cyView, 'my_open_tasks').value).toBe(2);
      expect(tileOf(cyView, 'my_overdue_tasks').value).toBe(1);
    });

    it("shows a manager exactly the work in their business unit, not the other unit's", async () => {
      const body = await view(mgr);
      expect(body.scope.kind).toBe('REACH');
      // ceo, hr, mgr and ana: four people in unit A.
      expect(body.scope.count).toBe(4);
      expect(tileOf(body, 'backlog_open').value).toBe(5);
      expect(tileOf(body, 'overdue_work').value).toBe(1);
      expect(tileOf(body, 'sla_breaches').value).toBe(1);
      expect(tileOf(body, 'open_blockers').value).toBe(1);
      expect(tileOf(body, 'overdue_blockers').value).toBe(1);
      // Everyone in unit A but Ana owed an update yesterday.
      expect(tileOf(body, 'missing_updates').value).toBe(3);
      expect(tileOf(body, 'roster_coverage').value).toBe(7);
    });

    it('shows a tenant-wide reader the whole tenant and nothing of another', async () => {
      for (const actor of [ceo, hr]) {
        const body = await view(actor, 'EXECUTIVE');
        expect(body.scope).toEqual({ kind: 'TENANT', count: 6 });
        expect(tileOf(body, 'backlog_open').value).toBe(7);
        expect(tileOf(body, 'overdue_work').value).toBe(2);
        expect(tileOf(body, 'sla_breaches').value).toBe(2);
        expect(tileOf(body, 'open_blockers').value).toBe(2);
        expect(tileOf(body, 'overdue_blockers').value).toBe(1);
        expect(tileOf(body, 'open_decisions').value).toBe(1);
        const actions = tileOf(body, 'decisions_open_actions');
        expect(actions.value).toBe(1);
        expect(
          actions.breakdown?.find((b) => b.key === 'overdue_actions')?.value,
        ).toBe(1);
        const approvals = tileOf(body, 'approval_delays');
        expect(approvals.value).toBe(1);
        expect(
          approvals.breakdown?.find((b) => b.key === 'pending')?.value,
        ).toBe(2);
      }
    });

    it('breaks the open backlog down by status and by age band, and the parts add up to the whole', async () => {
      const body = await view(hr);
      const backlog = tileOf(body, 'backlog_open');
      const part = (prefix: string) =>
        (backlog.breakdown ?? [])
          .filter((b) => b.key.startsWith(prefix))
          .reduce((n, b) => n + b.value, 0);
      expect(backlog.value).toBe(7);
      expect(part('status:')).toBe(7);
      expect(part('age:')).toBe(7);
      expect(
        Object.fromEntries(
          (backlog.breakdown ?? []).map((b) => [b.key, b.value]),
        ),
      ).toMatchObject({
        'status:OPEN': 2,
        'status:IN_PROGRESS': 3,
        'status:BLOCKED': 1,
        'status:IN_REVIEW': 1,
        'age:LT_7D': 4,
        'age:D7_30': 2,
        'age:GT_30D': 1,
      });
      // Open blockers by category, from the same visible work.
      const blockers = tileOf(body, 'open_blockers');
      expect(
        (blockers.breakdown ?? []).find(
          (b) => b.key === 'category:EXTERNAL_PARTY',
        )?.value,
      ).toBe(1);
    });

    it("never counts another tenant's work, and sees only its own tenant's", async () => {
      const body = await view(outsider, 'EXECUTIVE');
      expect(body.scope.kind).toBe('TENANT');
      expect(body.scope.count).toBe(1);
      expect(tileOf(body, 'backlog_open').value).toBe(1);
      expect(tileOf(body, 'open_blockers').value).toBe(0);
      expect(tileOf(body, 'open_decisions').value).toBe(0);
      // And the first tenant never sees the outsider's item.
      expect(tileOf(await view(hr), 'backlog_open').value).toBe(7);
    });
  });

  // ------------------------------------------------------------ reconciliation

  describe('reconciliation: a tile equals the list it drills to', () => {
    it('for every drillable tile and breakdown of every view', async () => {
      let total = 0;
      for (const [actor, role] of [
        [ceo, 'EXECUTIVE'],
        [hr, 'EXECUTIVE'],
        [mgr, 'MANAGER'],
        [hr, 'MANAGER'],
        [quiet, 'MANAGER'],
        [ana, 'EMPLOYEE'],
        [cy, 'EMPLOYEE'],
        [mgr, 'EMPLOYEE'],
        [outsider, 'EXECUTIVE'],
      ] as const) {
        const body = await view(actor, role);
        const checked = await reconcile(actor, body);
        expect(checked.length).toBeGreaterThan(0);
        total += checked.length;
      }
      // Hand-seeded data has real figures on most views, not a wall of zeros.
      expect(total).toBeGreaterThan(80);
    });

    it('covers the utilization aggregate, the roster shortfall, missing updates and approvals by name', async () => {
      const exec = await view(hr, 'EXECUTIVE');
      const names = await reconcile(hr, exec);
      for (const key of [
        'utilization',
        'approval_delays',
        'overdue_work',
        'sla_breaches',
        'open_blockers',
        'backlog_open',
        'decisions_open_actions',
        'open_decisions',
        'roster_coverage',
      ]) {
        expect(names).toContain(key);
      }
      const manager = await view(mgr, 'MANAGER');
      expect(await reconcile(mgr, manager)).toContain('missing_updates');
      expect(await reconcile(ana, await view(ana))).toContain('my_handovers');
    });
  });

  // ------------------------------------------------------- standing of a tile

  describe('missing and stale evidence is labelled, never a quiet zero', () => {
    it('is STALE when a person last reported long ago, and says so', async () => {
      const body = await view(cy);
      const util = tileOf(body, 'utilization');
      expect(util.state).toBe('STALE');
      expect(util.reason).toMatch(/older than 7 days/);
      // The figure is still there, labelled, not dropped.
      expect(typeof util.value).toBe('number');
    });

    it('is PARTIAL, with the basis spelled out, when capacity rests on an assumed week', async () => {
      const util = tileOf(await view(ana), 'utilization');
      expect(util.state).toBe('PARTIAL');
      expect(util.basis).toBe('NO_SCHEDULE');
      expect(util.explanation).toMatch(/standard Monday to Friday/);
      expect(util.reason).toMatch(/no schedule or an assumed one/);
      const exec = tileOf(await view(hr, 'EXECUTIVE'), 'utilization');
      expect(exec.state).toBe('PARTIAL');
      expect(exec.reason).toMatch(/6 of 6 people/);
      const team = tileOf(await view(mgr), 'utilization');
      expect(team.range).not.toBeNull();
    });

    it('is UNAVAILABLE, with a reason, where the caller lacks the source or the reach', async () => {
      const q = await view(quiet, 'MANAGER');
      for (const key of ['missing_updates', 'roster_coverage']) {
        const t = tileOf(q, key);
        expect([key, t.state, t.value]).toEqual([key, 'UNAVAILABLE', null]);
        expect(t.reason).toBeTruthy();
      }
      // The CEO may read people but not change a roster, so coverage is not computed:
      // counting nobody would read every day as short.
      const coverage = tileOf(await view(ceo, 'MANAGER'), 'roster_coverage');
      expect(coverage.state).toBe('UNAVAILABLE');
      expect(coverage.reason).toMatch(/write reach/);
      // No approvals access: unavailable, not zero.
      const approvals = tileOf(
        await view(outsider, 'EXECUTIVE'),
        'approval_delays',
      );
      expect([approvals.state, approvals.value]).toEqual(['UNAVAILABLE', null]);
      expect(approvals.reason).toMatch(/access to approvals/);
    });

    it('says no update was due, instead of zero, when daily updates are not turned on', async () => {
      // The outsider tenant has no daily-update policy.
      const body = await view(outsider, 'MANAGER');
      const missing = tileOf(body, 'missing_updates');
      expect(missing.state).toBe('UNAVAILABLE');
      expect(missing.value).toBeNull();
      expect(missing.reason).toMatch(/not turned on|No update was due/);
    });
  });

  // ------------------------------------------------------------------- leaks

  describe('nothing private reaches a tile', () => {
    it('carries no person, no rate and no evidence text in any view of any caller', async () => {
      const bodies: string[] = [];
      for (const [actor, role] of [
        [ceo, 'EXECUTIVE'],
        [hr, 'EXECUTIVE'],
        [hr, 'MANAGER'],
        [mgr, 'MANAGER'],
        [ana, 'EMPLOYEE'],
        [cy, 'EMPLOYEE'],
        [quiet, 'MANAGER'],
        [outsider, 'EXECUTIVE'],
      ] as const) {
        bodies.push(JSON.stringify((await view(actor, role)).tiles));
      }
      const all = bodies.join('\n');
      for (const secret of Object.values(SECRETS)) {
        expect(all).not.toContain(secret);
      }
      // Aggregates only: not one person's name appears anywhere.
      expect(all).not.toMatch(/Surname/);
      expect(all).not.toContain(suffix);
    });

    it('never lets an employee read a figure that belongs to someone outside their reach', async () => {
      // Cy's work and blockers do not move Ana's own tiles.
      const body = await view(ana);
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/Surnamecy|Surnamemgr/);
      expect(tileOf(body, 'my_open_tasks').value).toBe(3);
      // Ana asking as an employee is the same whatever role she names.
      expect((await view(ana, 'EMPLOYEE')).tiles.length).toBe(
        body.tiles.length,
      );
    });
  });

  // ------------------------------------------------------------- entitlement

  describe('plan entitlement', () => {
    it('refuses a Starter-like tenant with the catalog error and serves a Growth-like one', async () => {
      const plan = async (label: string, features: Record<string, boolean>) => {
        const created = await prisma.plan.create({
          data: {
            key: `wdsh-${label}-${suffix}`,
            name: `Dashboards ${label}`,
            features: {
              create: Object.entries(features).map(
                ([featureKey, isEnabled]) => ({ featureKey, isEnabled }),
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
        const refused = await dash(hr);
        expect(refused.status).toBe(403);
        expect(refused.body.errorCode).toBe('TENANT_FEATURE_NOT_ENTITLED');
        const served = await dash(outsider);
        expect(served.status).toBe(200);
      } finally {
        stub.mockRestore();
        entitlements.invalidateAll();
      }
    });
  });
});
