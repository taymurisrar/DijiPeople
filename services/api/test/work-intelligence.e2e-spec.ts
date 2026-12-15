/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- supertest response bodies are untyped JSON */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { roleActor } from './helpers/role-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-15.S1: authentic utilization and confidential labor cost, through the
 * real guards over HTTP against a real database. The expected numbers are worked out
 * by hand in the comments beside each assertion.
 *
 * The seeded Monday, 2026-11-30, for Ana (no schedule, so the plain 8h day, 480 min):
 *   approved timesheet 09:00-13:00 (240, billable, project P)
 *   verified contribution 11:00-15:00 (240) -> only 13:00-15:00 (120) is new
 *   blocker 10:00-11:00 (60) on her work item
 *   pending timesheet 2h and an unverified contribution 16:00-17:00 are NOT recognised
 */
describeWithDatabase()('Work utilization and labor cost (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let unit: string;
  let otherUnitInTenant: string;
  let ana: HttpActor;
  let bo: HttpActor;
  let maya: HttpActor;
  let hana: HttpActor; // HR: read + manage rates, NO project cost (ITEM-0251)
  let carl: HttpActor; // CEO: read rates and project cost
  let fin: HttpActor; // custom role holding project-costs.read only
  let outsider: HttpActor; // project cost below tenant level, no projects reach
  let zed: HttpActor; // HR of another tenant
  let projectId: string;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);

  const call = (
    actor: HttpActor,
    method: 'get' | 'post',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body ? req.send(body) : req;
  };
  const MON =
    '/work-utilization?from=2026-11-30T00:00:00.000Z&to=2026-12-01T00:00:00.000Z';
  const PERIOD = 'from=2026-11-30T00:00:00.000Z&to=2026-12-01T00:00:00.000Z';
  const employeeKeys = ['work-items.read', 'work-items.write'];
  const rw = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];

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
    fixtures = new DbFixtures(prisma, 'wint');
    actors = new HttpActors(app, suffix);

    const tenant = await fixtures.createTenant('wint');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    unit = await fixtures.createBusinessUnit(tenantId, org);
    otherUnitInTenant = await fixtures.createBusinessUnit(tenantId, org, 'bu2');

    const mk = async (
      label: string,
      level: SecurityAccessLevel,
      businessUnit = unit,
    ) => {
      const made = await scopedActor(prisma, actors, {
        tenantId,
        unit: businessUnit,
        label,
        suffix,
        keys: employeeKeys,
        level,
        privileges: rw,
      });
      emp[label] = made.employeeId;
      return made.actor;
    };
    ana = await mk('ana', SecurityAccessLevel.SELF);
    bo = await mk('bo', SecurityAccessLevel.SELF);
    maya = await mk('maya', SecurityAccessLevel.BUSINESS_UNIT);
    // A person in another business unit of the SAME tenant: out of Maya's reach.
    await mk('dee', SecurityAccessLevel.SELF, otherUnitInTenant);

    const rateActor = (
      label: string,
      manage: boolean,
      projects: boolean,
      cost = false,
      level?: SecurityAccessLevel,
    ) =>
      roleActor(prisma, actors, {
        tenantId,
        unit,
        label,
        suffix,
        ...(level ? { level } : {}),
        keys: [
          'labor-rates.read',
          ...(manage ? ['labor-rates.manage'] : []),
          ...(cost ? ['project-costs.read'] : []),
          'work-items.read',
          'employees.read',
        ],
        grants: [
          ...(cost
            ? [
                {
                  entityKey: ENTITY_KEYS.PROJECT_COSTS,
                  privileges: [SecurityPrivilege.READ],
                },
              ]
            : []),
          {
            entityKey: ENTITY_KEYS.LABOR_RATES,
            privileges: manage
              ? [SecurityPrivilege.READ, SecurityPrivilege.MANAGE]
              : [SecurityPrivilege.READ],
          },
          {
            entityKey: ENTITY_KEYS.EMPLOYEES,
            privileges: [SecurityPrivilege.READ],
          },
          ...(projects
            ? [
                {
                  entityKey: ENTITY_KEYS.PROJECTS,
                  privileges: [SecurityPrivilege.READ],
                },
              ]
            : []),
        ],
      });
    hana = await rateActor('hana', true, true);
    carl = await rateActor('carl', false, true, true);
    outsider = await rateActor(
      'outsider',
      false,
      true,
      true,
      SecurityAccessLevel.BUSINESS_UNIT,
    );
    // A custom role with project-costs.read and nothing else: reads cost, never rates.
    fin = await roleActor(prisma, actors, {
      tenantId,
      unit,
      label: 'fin',
      suffix,
      keys: ['project-costs.read'],
      grants: [
        {
          entityKey: ENTITY_KEYS.PROJECT_COSTS,
          privileges: [SecurityPrivilege.READ],
        },
      ],
    });

    const other = await fixtures.createTenant('wint-b');
    otherTenantId = other.id;
    const otherOrg = await fixtures.createOrganization(otherTenantId);
    const otherUnit = await fixtures.createBusinessUnit(
      otherTenantId,
      otherOrg,
    );
    zed = await roleActor(prisma, actors, {
      tenantId: otherTenantId,
      unit: otherUnit,
      label: 'zed',
      suffix,
      keys: [
        'labor-rates.read',
        'labor-rates.manage',
        'project-costs.read',
        'work-items.read',
      ],
      grants: [
        {
          entityKey: ENTITY_KEYS.LABOR_RATES,
          privileges: [SecurityPrivilege.READ, SecurityPrivilege.MANAGE],
        },
        {
          entityKey: ENTITY_KEYS.PROJECT_COSTS,
          privileges: [SecurityPrivilege.READ],
        },
        {
          entityKey: ENTITY_KEYS.EMPLOYEES,
          privileges: [SecurityPrivilege.READ],
        },
        {
          entityKey: ENTITY_KEYS.PROJECTS,
          privileges: [SecurityPrivilege.READ],
        },
      ],
    });

    projectId = (
      await prisma.project.create({
        data: { tenantId, name: `Costed ${suffix}` },
        select: { id: true },
      })
    ).id;
    await seedMonday();
  });

  afterAll(async () => {
    try {
      for (const id of [tenantId, otherTenantId]) {
        await prisma.laborRate.deleteMany({ where: { tenantId: id } });
        await prisma.contributionEntry.deleteMany({ where: { tenantId: id } });
        await prisma.workItemBlocker.deleteMany({ where: { tenantId: id } });
        await prisma.workItem.deleteMany({ where: { tenantId: id } });
        await prisma.timesheetEntry.deleteMany({ where: { tenantId: id } });
        await prisma.timesheet.deleteMany({ where: { tenantId: id } });
        await prisma.project.deleteMany({ where: { tenantId: id } });
        await prisma.employee.deleteMany({ where: { tenantId: id } });
      }
      await actors.cleanup();
      await fixtures.cleanup();
    } finally {
      await app.close();
    }
  });

  async function seedMonday() {
    const sheet = await prisma.timesheet.create({
      data: {
        tenantId,
        employeeId: emp.ana,
        periodStart: new Date('2026-11-01'),
        periodEnd: new Date('2026-11-30'),
        month: 11,
        year: 2026,
      },
      select: { id: true },
    });
    const entry = (employeeId: string, over: Record<string, unknown>) =>
      prisma.timesheetEntry.create({
        data: {
          tenantId,
          timesheetId: sheet.id,
          employeeId,
          projectId,
          date: new Date('2026-11-30'),
          dayOfWeek: 'MONDAY',
          entryType: 'ON_WORK',
          approvalStatus: 'APPROVED',
          hours: '1.00',
          ...over,
        } as never,
      });
    // Approved, placed, billable: 09:00-13:00 = 240.
    await entry(emp.ana, {
      hours: '4.00',
      startTime: new Date('2026-11-30T09:00:00Z'),
      endTime: new Date('2026-11-30T13:00:00Z'),
      billableFlag: true,
    });
    // Pending: reported beside the figure, never in it.
    await entry(emp.ana, { hours: '2.00', approvalStatus: 'PENDING' });

    const item = await prisma.workItem.create({
      data: {
        tenantId,
        kind: 'TASK',
        title: 'Blocked task',
        ownerEmployeeId: emp.ana,
        projectId,
      },
      select: { id: true },
    });
    const contribution = (
      startsAt: string,
      endsAt: string,
      verification: 'VERIFIED' | 'UNVERIFIED',
    ) =>
      prisma.contributionEntry.create({
        data: {
          tenantId,
          employeeId: emp.ana,
          workKind: 'TASK',
          workItemId: item.id,
          measure: 'INTERVAL',
          occurredAt: new Date(startsAt),
          startsAt: new Date(startsAt),
          endsAt: new Date(endsAt),
          timezone: 'UTC',
          source: 'SELF_REPORT',
          verification,
        },
      });
    await contribution(
      '2026-11-30T11:00:00Z',
      '2026-11-30T15:00:00Z',
      'VERIFIED',
    );
    await contribution(
      '2026-11-30T16:00:00Z',
      '2026-11-30T17:00:00Z',
      'UNVERIFIED',
    );
    await prisma.workItemBlocker.create({
      data: {
        tenantId,
        workItemId: item.id,
        category: 'OTHER',
        reason: 'Waiting on access',
        status: 'RESOLVED',
        raisedAt: new Date('2026-11-30T10:00:00Z'),
        resolvedAt: new Date('2026-11-30T11:00:00Z'),
      },
    });
  }

  /* ------------------------------------------------------------ utilization */

  it('reconciles utilization to the hand-calculated figures and names an assumed basis', async () => {
    const res = await call(ana, 'get', MON);
    expect(res.status).toBe(200);
    expect(res.body.people).toHaveLength(1); // SELF: only Ana
    expect(res.body.people[0]).toMatchObject({
      employeeId: emp.ana,
      // No schedule applies: the plain 8h Monday = 480, and the basis says so.
      capacityMinutes: 480,
      capacityBasis: 'NO_SCHEDULE',
      // 09:00-13:00 (240) + 13:00-15:00 of the contribution (120) = 360.
      recognisedMinutes: 360,
      overlapRemovedMinutes: 120,
      overlapsRejected: 1,
      // 10:00-11:00 beside effort.
      blockedMinutes: 60,
      // 480 - 360 - 60 = 60 missing, labelled missing not idle.
      missingMinutes: 60,
      // 360 / 480 = 75 %.
      utilizationPercent: 75,
      unavailableReason: null,
      unrecognised: {
        pendingTimesheetMinutes: 120,
        unverifiedContributionMinutes: 60,
        disputedContributionMinutes: 0,
      },
    });
  });

  it('says unavailable, with a reason, over a period with no capacity (a weekend)', async () => {
    const res = await call(
      ana,
      'get',
      '/work-utilization?from=2026-12-05T00:00:00.000Z&to=2026-12-07T00:00:00.000Z',
    );
    expect(res.status).toBe(200);
    expect(res.body.people[0]).toMatchObject({
      capacityMinutes: 0,
      utilizationPercent: null,
      unavailableReason: 'UNAVAILABLE_NO_CAPACITY',
    });
  });

  it('reaches whom the caller reaches: self, business unit, and nobody out of reach', async () => {
    const own = await call(bo, 'get', MON);
    expect(
      own.body.people.map((p: { employeeId: string }) => p.employeeId),
    ).toEqual([emp.bo]);
    const manager = await call(maya, 'get', MON);
    const ids = manager.body.people.map(
      (p: { employeeId: string }) => p.employeeId,
    );
    expect(ids).toEqual(expect.arrayContaining([emp.ana, emp.bo, emp.maya]));
    expect(ids).not.toContain(emp.dee);
    // Asking for someone out of reach is an empty list, not a leak.
    const out = await call(maya, 'get', `${MON}&employeeId=${emp.dee}`);
    expect(out.body.people).toEqual([]);
    // Another employee's figures are not an employee's to read.
    expect(
      (await call(ana, 'get', `${MON}&employeeId=${emp.bo}`)).body.people,
    ).toEqual([]);
  });

  it('drills through to the contributing rows, every figure reconciling to source', async () => {
    const res = await call(
      maya,
      'get',
      `/work-utilization/${emp.ana}/sources?${PERIOD}`,
    );
    expect(res.status).toBe(200);
    expect(res.body.reconciles).toBe(true);
    const rows = res.body.rows as Array<{
      kind: string;
      verification: string;
      minutes: number;
      countedMinutes: number;
      overlapDecision: string;
    }>;
    const counted = rows.reduce((total, row) => total + row.countedMinutes, 0);
    expect(counted).toBe(res.body.figures.recognisedMinutes); // 360
    expect(
      rows.find((r) => r.kind === 'TIMESHEET' && r.verification === 'APPROVED'),
    ).toMatchObject({
      minutes: 240,
      countedMinutes: 240,
      overlapDecision: 'COUNTED',
    });
    expect(
      rows.find(
        (r) => r.kind === 'CONTRIBUTION' && r.verification === 'VERIFIED',
      ),
    ).toMatchObject({
      minutes: 240,
      countedMinutes: 120,
      overlapDecision: 'PARTLY_COUNTED',
    });
    expect(rows.find((r) => r.verification === 'PENDING')).toMatchObject({
      minutes: 120,
      countedMinutes: 0,
      overlapDecision: 'NOT_RECOGNISED',
    });
    expect(rows.find((r) => r.verification === 'UNVERIFIED')).toMatchObject({
      minutes: 60,
      overlapDecision: 'NOT_RECOGNISED',
    });
    expect(rows.find((r) => r.kind === 'BLOCKER')).toMatchObject({
      minutes: 60,
      overlapDecision: 'BESIDE_EFFORT',
    });
  });

  it('answers 404 for sources outside reach and across tenants, and 400 on a bad period', async () => {
    expect(
      (
        await call(
          maya,
          'get',
          `/work-utilization/${emp.dee}/sources?${PERIOD}`,
        )
      ).status,
    ).toBe(404);
    expect(
      (await call(bo, 'get', `/work-utilization/${emp.ana}/sources?${PERIOD}`))
        .status,
    ).toBe(404);
    // A caller from another tenant holding every right still gets 404.
    expect(
      (await call(zed, 'get', `/work-utilization/${emp.ana}/sources?${PERIOD}`))
        .status,
    ).toBe(404);
    expect((await call(zed, 'get', MON)).body.people).toEqual([]);
    expect(
      (
        await call(
          ana,
          'get',
          '/work-utilization?from=2026-12-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z',
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          ana,
          'get',
          '/work-utilization?from=2026-01-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z',
        )
      ).status,
    ).toBe(400);
    expect((await call(ana, 'get', `${MON}&extra=1`)).status).toBe(400);
    expect(
      (await call(ana, 'get', `/work-utilization/not-a-uuid/sources?${PERIOD}`))
        .status,
    ).toBe(400);
  });

  /* ------------------------------------------------------------- labor rates */

  const rate = (over: Record<string, unknown> = {}) => ({
    employeeId: emp.ana,
    kind: 'COST',
    amount: 10,
    currency: 'USD',
    effectiveFrom: '2026-01-01',
    ...over,
  });

  it('keeps rates away from everyone who does not hold labor-rates', async () => {
    for (const actor of [ana, maya, bo]) {
      expect((await call(actor, 'get', '/labor-rates')).status).toBe(403);
      expect((await call(actor, 'post', '/labor-rates', rate())).status).toBe(
        403,
      );
      expect(
        (
          await call(
            actor,
            'get',
            `/work-labor-cost/projects/${projectId}?${PERIOD}`,
          )
        ).status,
      ).toBe(403);
    }
    // The CEO reads but cannot manage.
    expect((await call(carl, 'get', '/labor-rates')).status).toBe(200);
    expect((await call(carl, 'post', '/labor-rates', rate())).status).toBe(403);
  });

  it('HR holds the rates but not a project cost: 200 on /labor-rates, 403 on the project cost', async () => {
    expect((await call(hana, 'get', '/labor-rates')).status).toBe(200);
    const cost = await call(
      hana,
      'get',
      `/work-labor-cost/projects/${projectId}?${PERIOD}`,
    );
    expect(cost.status).toBe(403);
    expect(JSON.stringify(cost.body)).not.toMatch(/recognisedMinutes|margin/);
  });

  it('a custom role with project-costs.read only reads cost, never the rates', async () => {
    const cost = await call(
      fin,
      'get',
      `/work-labor-cost/projects/${projectId}?${PERIOD}`,
    );
    expect(cost.status).toBe(200);
    expect((await call(fin, 'get', '/labor-rates')).status).toBe(403);
    expect((await call(fin, 'post', '/labor-rates', rate())).status).toBe(403);
  });

  it('validates a rate: amount, currency, dates, unknown fields', async () => {
    const bad = async (over: Record<string, unknown>) =>
      (await call(hana, 'post', '/labor-rates', rate(over))).status;
    expect(await bad({ amount: 0 })).toBe(400);
    expect(await bad({ amount: -5 })).toBe(400);
    expect(await bad({ amount: 1_000_001 })).toBe(400);
    expect(await bad({ amount: 1.23456 })).toBe(400);
    expect(await bad({ currency: 'usd1' })).toBe(400);
    expect(await bad({ currency: 'ZZZ' })).toBe(400);
    expect(await bad({ effectiveFrom: '2026-13-45' })).toBe(400);
    expect(await bad({ effectiveFrom: '2026-02-30' })).toBe(400);
    expect(await bad({ effectiveTo: '2025-12-31' })).toBe(400);
    expect(await bad({ kind: 'SALARY' })).toBe(400);
    expect(await bad({ tenantId: otherTenantId })).toBe(400);
    expect((await call(hana, 'get', '/labor-rates')).body.rates).toEqual([]);
  });

  it('changes a rate mid-period without rewriting history, and audits before and after', async () => {
    const first = await call(hana, 'post', '/labor-rates', rate());
    expect(first.status).toBe(201);
    expect(first.body.rate).toMatchObject({
      amount: '10.0000',
      currency: 'USD',
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
    });
    const second = await call(
      hana,
      'post',
      '/labor-rates',
      rate({ amount: 12, effectiveFrom: '2026-12-01' }),
    );
    expect(second.status).toBe(201);
    // The previous open rate was ended the day before, in the same transaction.
    expect(second.body.endedRate).toMatchObject({
      id: first.body.rate.id,
      amount: '10.0000',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-11-30',
    });
    const list = await call(
      hana,
      'get',
      `/labor-rates?employeeId=${emp.ana}&kind=COST`,
    );
    expect(list.body.rates).toHaveLength(2);
    expect(
      list.body.rates.map((r: { amount: string }) => r.amount).sort(),
    ).toEqual(['10.0000', '12.0000']);

    const audit = await prisma.auditLog.findMany({
      where: {
        tenantId,
        entityType: 'LaborRate',
        action: 'LABOR_RATE_CREATED',
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit).toHaveLength(2);
    const changed = audit.find((a) => a.entityId === second.body.rate.id)!;
    expect(JSON.stringify(changed.beforeSnapshot)).toContain(
      '"effectiveTo":null',
    );
    expect(JSON.stringify(changed.afterSnapshot)).toContain('2026-11-30');
  });

  it('refuses overlapping windows and a second end, and survives a concurrent double create', async () => {
    // Starting inside the open window or before it is refused.
    expect(
      (
        await call(
          hana,
          'post',
          '/labor-rates',
          rate({ effectiveFrom: '2026-12-01' }),
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await call(
          hana,
          'post',
          '/labor-rates',
          rate({ effectiveFrom: '2025-06-01' }),
        )
      ).status,
    ).toBe(409);
    // A closed window inside history is refused rather than splitting it.
    expect(
      (
        await call(
          hana,
          'post',
          '/labor-rates',
          rate({ effectiveFrom: '2026-03-01', effectiveTo: '2026-03-31' }),
        )
      ).status,
    ).toBe(409);
    // A BILLABLE rate is a separate kind and does not collide with COST.
    const [a, b] = await Promise.all([
      call(
        hana,
        'post',
        '/labor-rates',
        rate({ kind: 'BILLABLE', amount: 25 }),
      ),
      call(
        hana,
        'post',
        '/labor-rates',
        rate({ kind: 'BILLABLE', amount: 26 }),
      ),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const billable = await call(
      hana,
      'get',
      `/labor-rates?employeeId=${emp.ana}&kind=BILLABLE`,
    );
    expect(billable.body.rates).toHaveLength(1);
    // Re-seat the BILLABLE rate at 25 if the loser of the race was the 25 one.
    const kept = billable.body.rates[0];
    if (kept.amount !== '25.0000') {
      await prisma.laborRate.update({
        where: { id: kept.id },
        data: { amount: '25' },
      });
    }

    // End an open rate: once, then refused.
    const ended = await call(hana, 'post', `/labor-rates/${kept.id}/end`, {
      effectiveTo: '2026-12-31',
    });
    expect(ended.status).toBe(201);
    expect(ended.body.rate.effectiveTo).toBe('2026-12-31');
    expect(
      (
        await call(hana, 'post', `/labor-rates/${kept.id}/end`, {
          effectiveTo: '2026-12-31',
        })
      ).status,
    ).toBe(409);
    // The end cannot precede the start.
    const open = await call(
      hana,
      'get',
      `/labor-rates?employeeId=${emp.ana}&kind=COST`,
    );
    const openRow = open.body.rates.find(
      (r: { effectiveTo: string | null }) => r.effectiveTo === null,
    );
    expect(
      (
        await call(hana, 'post', `/labor-rates/${openRow.id}/end`, {
          effectiveTo: '2026-11-01',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(hana, 'post', `/labor-rates/${kept.id}/end`, {
          effectiveTo: 'soon',
        })
      ).status,
    ).toBe(400);
  });

  it('is invisible across tenants: no read, no create, no end', async () => {
    expect((await call(zed, 'get', '/labor-rates')).body.rates).toEqual([]);
    expect((await call(zed, 'post', '/labor-rates', rate())).status).toBe(404);
    const mine = await call(hana, 'get', '/labor-rates');
    const id = mine.body.rates[0].id as string;
    expect(
      (
        await call(zed, 'post', `/labor-rates/${id}/end`, {
          effectiveTo: '2026-12-31',
        })
      ).status,
    ).toBe(404);
  });

  /* -------------------------------------------------------------- labor cost */

  it('costs the project day by day at the rate in force, with unrated minutes called out', async () => {
    // Rates: ana COST 10 until 11-30 and 12 from 12-01 (set above), BILLABLE 25.
    // The billable rate was ended on 2026-12-31 above, which still covers both days.
    // Day 12-01 (Tuesday): an approved hours-only entry of 120 minutes, not billable.
    const sheet = await prisma.timesheet.findFirstOrThrow({
      where: { tenantId, employeeId: emp.ana },
    });
    await prisma.timesheetEntry.create({
      data: {
        tenantId,
        timesheetId: sheet.id,
        employeeId: emp.ana,
        projectId,
        date: new Date('2026-12-01'),
        dayOfWeek: 'TUESDAY',
        entryType: 'ON_WORK',
        approvalStatus: 'APPROVED',
        hours: '2.00',
      },
    });
    // Bo books an hour on the project on 12-01 and has no rate at all.
    await prisma.timesheetEntry.create({
      data: {
        tenantId,
        timesheetId: sheet.id,
        employeeId: emp.bo,
        projectId,
        date: new Date('2026-12-01'),
        dayOfWeek: 'TUESDAY',
        entryType: 'ON_WORK',
        approvalStatus: 'APPROVED',
        hours: '1.00',
      },
    });

    // Read by a project-costs.read holder; HR (rates only) is refused above.
    const res = await call(
      fin,
      'get',
      `/work-labor-cost/projects/${projectId}?from=2026-11-30T00:00:00.000Z&to=2026-12-02T00:00:00.000Z`,
    );
    expect(res.status).toBe(200);
    // Ana, 11-30: 240 (timesheet) + 120 (contribution beyond it) = 360 at 10/h = 60.00.
    // Ana, 12-01: 120 at 12/h = 24.00.   Cost 84.00.   Bo: 60 unrated minutes.
    expect(res.body.recognisedMinutes).toBe(360 + 120 + 60);
    expect(res.body.cost.byCurrency).toEqual([
      { currency: 'USD', amount: '84.00', minutes: 480 },
    ]);
    expect(res.body.cost.unratedMinutes).toBe(60);
    // Billable: only the approved billable timesheet entry, 240 at 25/h = 100.00.
    expect(res.body.billable.minutes).toBe(240);
    expect(res.body.billable.byCurrency).toEqual([
      { currency: 'USD', amount: '100.00', minutes: 240 },
    ]);
    // Margin 100.00 - 84.00 = 16.00.
    expect(res.body.margin).toEqual([
      {
        currency: 'USD',
        cost: '84.00',
        billableValue: '100.00',
        margin: '16.00',
      },
    ]);
    // An aggregate: no per-person line carries a rate.
    expect(JSON.stringify(res.body)).not.toMatch(/employeeId|"rate"/);

    // The same project read by the CEO (read-only) matches.
    expect(
      (
        await call(
          carl,
          'get',
          `/work-labor-cost/projects/${projectId}?from=2026-11-30T00:00:00.000Z&to=2026-12-02T00:00:00.000Z`,
        )
      ).body.margin,
    ).toEqual(res.body.margin);
  });

  it('shows cost only to a caller who also reaches the project', async () => {
    const path = `/work-labor-cost/projects/${projectId}?${PERIOD}`;
    expect((await call(outsider, 'get', path)).status).toBe(404);
    expect((await call(zed, 'get', path)).status).toBe(404);
    expect(
      (
        await call(
          carl,
          'get',
          `/work-labor-cost/projects/${randomUUID()}?${PERIOD}`,
        )
      ).status,
    ).toBe(404);
    expect(
      (await call(carl, 'get', `/work-labor-cost/projects/nope?${PERIOD}`))
        .status,
    ).toBe(400);
  });

  it('never returns a rate in any other response', async () => {
    const forbidden =
      /laborRate|costRate|billableRate|hourlyRate|"rate"|10\.0000|12\.0000|25\.0000/i;
    const probes: Array<[HttpActor, string]> = [
      [ana, MON],
      [maya, MON],
      [maya, `/work-utilization/${emp.ana}/sources?${PERIOD}`],
      [hana, `/work-utilization/${emp.ana}/sources?${PERIOD}`],
      [
        maya,
        `/work-items/workload?from=2026-11-30T00:00:00.000Z&to=2026-12-02T00:00:00.000Z`,
      ],
      [hana, `/employees/${emp.ana}`],
      [hana, `/employees/${emp.ana}/compensation-history`],
    ];
    let served = 0;
    for (const [actor, path] of probes) {
      const res = await call(actor, 'get', path);
      if (res.status === 200) served += 1;
      expect({ path, leaks: forbidden.test(JSON.stringify(res.body)) }).toEqual(
        {
          path,
          leaks: false,
        },
      );
    }
    // The probes must really have read something, or the assertion is vacuous.
    expect(served).toBeGreaterThanOrEqual(5);
  });
});
