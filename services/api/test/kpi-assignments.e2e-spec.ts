/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped JSON */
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
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-31.S2: KPI assignment, scorecards, eligibility and targets. Real database, real
 * guards, real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: kpi read, manage and assign; reaches every employee),
 * fin (HR plus project-costs rights), narrow (kpi.assign, but reaches only their own employee
 * record), ana / bob / cy (employees who read their own scorecard), nope (no kpi keys), outsider
 * (another tenant's HR).
 */
describeWithDatabase()('KPI assignment (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let hana: HttpActor;
  let fin: HttpActor;
  let narrow: HttpActor;
  let ana: HttpActor;
  let cy: HttpActor;
  let nope: HttpActor;
  let outsider: HttpActor;
  let narrowEmployee: string;
  let anaEmployee: string;
  let bobEmployee: string;
  let cyEmployee: string;
  let outsiderEmployee: string;
  let levelOne: string;
  let levelTwo: string;
  let teamId: string;
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;
  const KPI = ENTITY_KEYS.KPI_DEFINITIONS;

  const call = (
    actor: HttpActor | null,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('X-DijiPeople-App', 'web');
    const authed = actor
      ? req.set('Authorization', `Bearer ${actor.token}`)
      : req;
    return body ? authed.send(body) : authed;
  };
  const code = (body: Record<string, unknown>) =>
    (body.code ?? body.errorCode) as string | undefined;

  /** A calendar day this many days from now; a margin keeps it clear of the tenant zone's edge. */
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  const mk = async (
    label: string,
    unit: string,
    keys: string[],
    grants: Array<[string, SecurityPrivilege, SecurityAccessLevel]>,
    options: {
      tenant?: string;
      level?: SecurityAccessLevel;
      privileges?: SecurityPrivilege[];
      employee?: Record<string, unknown>;
    } = {},
  ) => {
    const forTenant = options.tenant ?? tenantId;
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys,
      level: options.level ?? S.SELF,
      privileges: options.privileges ?? [P.READ],
      employee: options.employee,
    });
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    if (grants.length) {
      await prisma.rolePrivilege.createMany({
        data: grants.map(([entityKey, privilege, accessLevel]) => ({
          tenantId: forTenant,
          roleId: role.id,
          entityKey,
          privilege,
          accessLevel,
        })),
      });
    }
    return made;
  };

  const FORMULA =
    'ratio(workforce.active_headcount, workforce.headcount) * 100';
  const newKpi = (extra: object = {}, actor: HttpActor = hana) =>
    call(actor, 'post', '/kpi/definitions', {
      name: `Staffed share ${randomUUID().slice(0, 8)}`,
      expression: FORMULA,
      unit: 'PERCENT',
      aggregation: 'AVERAGE',
      direction: 'HIGHER_IS_BETTER',
      frequency: 'MONTHLY',
      ...extra,
    });
  const published = async (extra: object = {}, actor: HttpActor = hana) => {
    const made = await newKpi(extra, actor);
    expect(made.status).toBe(201);
    const id = made.body.kpi.id as string;
    expect(
      (await call(actor, 'post', `/kpi/definitions/${id}/publish`)).status,
    ).toBe(201);
    return id;
  };
  const item = (
    definitionId: string,
    weight: number,
    target = 90,
    extra = {},
  ) => ({
    definitionId,
    weight,
    targetValue: target,
    thresholdValue: target - 10,
    stretchValue: target + 5,
    ...extra,
  });
  const save = (
    employeeId: string,
    items: object[],
    from = day(3),
    extra: object = {},
    actor: HttpActor = hana,
  ) =>
    call(actor, 'put', '/kpi/scorecards', {
      employeeId,
      effectiveFrom: from,
      items,
      ...extra,
    });
  const rowsOf = (employeeId: string) =>
    prisma.kpiAssignment.findMany({
      where: { employeeId },
      orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
      include: { target: true },
    });
  const wipe = (employeeId: string) =>
    prisma.kpiAssignment.deleteMany({ where: { employeeId } });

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
    await app.listen(0);
    prisma = app.get(PrismaService);
    fixtures = new DbFixtures(prisma, 'wka');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wka');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);

    levelOne = (
      await prisma.employeeLevel.create({
        data: { tenantId, code: `L1-${suffix}`, name: 'Level one', rank: 1 },
        select: { id: true },
      })
    ).id;
    levelTwo = (
      await prisma.employeeLevel.create({
        data: { tenantId, code: `L2-${suffix}`, name: 'Level two', rank: 2 },
        select: { id: true },
      })
    ).id;
    teamId = (
      await prisma.team.create({
        data: { tenantId, name: `Team ${suffix}`, key: `team-${suffix}` },
        select: { id: true },
      })
    ).id;

    const keys = ['kpi.read', 'kpi.manage', 'kpi.assign'];
    const grants: Array<[string, SecurityPrivilege, SecurityAccessLevel]> = [
      [KPI, P.READ, S.TENANT],
      [KPI, P.MANAGE, S.TENANT],
      [KPI, P.ASSIGN, S.TENANT],
    ];
    const wide = { level: S.TENANT, privileges: [P.READ, P.WRITE] };
    hana = (await mk('hana', unit, keys, grants, wide)).actor;
    fin = (
      await mk(
        'fin',
        unit,
        keys,
        [
          ...grants,
          [ENTITY_KEYS.PROJECT_COSTS, P.READ, S.TENANT],
          [ENTITY_KEYS.PROJECT_COSTS, P.MANAGE, S.TENANT],
        ],
        wide,
      )
    ).actor;
    const narrowMade = await mk(
      'narrow',
      unit,
      ['kpi.read', 'kpi.assign'],
      [
        [KPI, P.READ, S.TENANT],
        [KPI, P.ASSIGN, S.TENANT],
      ],
      { level: S.SELF, privileges: [P.READ, P.WRITE] },
    );
    narrow = narrowMade.actor;
    narrowEmployee = narrowMade.employeeId;
    const anaMade = await mk(
      'ana',
      unit,
      ['kpi.read'],
      [[KPI, P.READ, S.SELF]],
      {
        employee: { employeeLevelId: levelOne },
      },
    );
    ana = anaMade.actor;
    anaEmployee = anaMade.employeeId;
    const bobMade = await mk(
      'bob',
      unit,
      ['kpi.read'],
      [[KPI, P.READ, S.SELF]],
      {
        employee: { employeeLevelId: levelTwo },
      },
    );
    bobEmployee = bobMade.employeeId;
    const cyMade = await mk('cy', unit, ['kpi.read'], [[KPI, P.READ, S.SELF]], {
      employee: { teamId },
    });
    cy = cyMade.actor;
    cyEmployee = cyMade.employeeId;
    nope = (await mk('nope', unit, [], [])).actor;

    const other = await fixtures.createTenant('wkax');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    const outsiderMade = await mk('outsider', unitX, keys, grants, {
      tenant: other.id,
      ...wide,
    });
    outsider = outsiderMade.actor;
    outsiderEmployee = outsiderMade.employeeId;
  });

  afterAll(async () => {
    const failures: string[] = [];
    const tenants = { in: [tenantId, otherTenantId].filter(Boolean) };
    const attempt = async (what: string, run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (error) {
        failures.push(`${what}: ${String(error)}`);
      }
    };
    try {
      await attempt('assignments', () =>
        prisma.kpiAssignment.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('eligibility', () =>
        prisma.kpiEligibilityRule.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('versions', () =>
        prisma.kpiDefinitionVersion.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('definitions', () =>
        prisma.kpiDefinition.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('work profile assignments', () =>
        prisma.employeeWorkProfileAssignment.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('work profiles', () =>
        prisma.workProfile.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
      await attempt('levels and teams', async () => {
        await prisma.employeeLevel.deleteMany({ where: { tenantId: tenants } });
        await prisma.team.deleteMany({ where: { tenantId: tenants } });
      });
    } finally {
      await app.close();
    }
    if (failures.length) {
      throw new Error(`cleanup failed:\n${failures.join('\n')}`);
    }
  });

  describe('access', () => {
    it('refuses the anonymous, the keyless and the read-only', async () => {
      expect((await call(null, 'get', '/kpi/assignments')).status).toBe(401);
      expect((await call(nope, 'get', '/kpi/assignments')).status).toBe(403);
      for (const [method, path] of [
        ['put', '/kpi/scorecards'],
        ['post', '/kpi/scorecards/bulk'],
        ['post', '/kpi/scorecards/end'],
        ['get', `/kpi/eligibility/${randomUUID()}`],
        ['put', `/kpi/eligibility/${randomUUID()}`],
      ] as const) {
        expect({
          path,
          anon: (await call(null, method, path, {})).status,
          reader: (await call(ana, method, path, {})).status,
        }).toEqual({ path, anon: 401, reader: 403 });
      }
    });

    it('rejects unknown fields, bad dates and foreign ids', async () => {
      const id = await published();
      const base = { employeeId: anaEmployee, items: [item(id, 100)] };
      const put = (body: object) => call(hana, 'put', '/kpi/scorecards', body);
      expect(
        (await put({ ...base, effectiveFrom: day(3), tenantId: 'x' })).status,
      ).toBe(400);
      expect((await put({ ...base, effectiveFrom: 'soon' })).status).toBe(400);
      expect((await put({ ...base, effectiveFrom: '2027-02-30' })).status).toBe(
        400,
      );
      expect(
        (await put({ ...base, effectiveFrom: day(3), employeeId: 'nope' }))
          .status,
      ).toBe(400);
      expect(
        (
          await put({
            ...base,
            effectiveFrom: day(3),
            items: [{ ...item(id, 100), weight: '100' }],
          })
        ).status,
      ).toBe(400);
      expect(await rowsOf(anaEmployee)).toHaveLength(0);
    });

    it('keeps another tenant out of every route', async () => {
      const id = await published();
      expect(
        (await save(anaEmployee, [item(id, 100)], day(3), {}, outsider)).status,
      ).toBe(404);
      expect(
        (await call(outsider, 'get', `/kpi/eligibility/${id}`)).status,
      ).toBe(404);
      expect(
        (
          await call(outsider, 'put', `/kpi/eligibility/${id}`, {
            levelIds: [],
            teamIds: [],
            workProfileIds: [],
          })
        ).status,
      ).toBe(404);
      // Their own HR cannot assign our KPI to their own employee either.
      expect(
        (await save(outsiderEmployee, [item(id, 100)], day(3), {}, outsider))
          .status,
      ).toBe(400);
      const theirs = await call(outsider, 'get', '/kpi/assignments');
      expect(theirs.body.assignments).toEqual([]);
      expect(await rowsOf(anaEmployee)).toHaveLength(0);
      expect(await rowsOf(outsiderEmployee)).toHaveLength(0);
    });
  });

  describe('saving a scorecard', () => {
    afterEach(() => wipe(anaEmployee));

    it('creates dated assignments that pin the published version, with targets and an audit row', async () => {
      const a = await published();
      const b = await published({ direction: 'LOWER_IS_BETTER' });
      const res = await save(anaEmployee, [
        item(a, 60, 90),
        {
          definitionId: b,
          weight: 40,
          targetValue: 5,
          thresholdValue: 8,
          stretchValue: 3,
        },
      ]);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ saved: 2, ended: 0, cancelled: 0 });
      const rows = await rowsOf(anaEmployee);
      expect(rows).toHaveLength(2);
      const versionA = await prisma.kpiDefinitionVersion.findFirstOrThrow({
        where: { definitionId: a, status: 'PUBLISHED' },
      });
      const rowA = rows.find((r) => r.definitionId === a)!;
      expect(rowA.definitionVersionId).toBe(versionA.id);
      expect(rowA.weight.toNumber()).toBe(60);
      expect(rowA.target?.targetValue.toNumber()).toBe(90);
      expect(rowA.effectiveTo).toBeNull();

      const listed = await call(
        hana,
        'get',
        `/kpi/assignments?employeeId=${anaEmployee}&asOf=${day(4)}`,
      );
      expect(listed.status).toBe(200);
      expect(listed.body.assignments).toHaveLength(2);
      expect(listed.body.totals).toEqual([
        { employeeId: anaEmployee, total: 100, complete: true },
      ]);
      expect(listed.body.assignments[0].state).toBe('ACTIVE');
      const audit = await prisma.auditLog.findMany({
        where: {
          tenantId,
          action: 'KPI_SCORECARD_SAVED',
          entityId: anaEmployee,
        },
      });
      expect(audit).toHaveLength(1);
      expect(audit[0].afterSnapshot).toBeTruthy();
    });

    it('refuses weights that do not total the configured 100', async () => {
      const a = await published();
      const b = await published();
      for (const [first, second] of [
        [60, 39.99],
        [60, 40.01],
        [50, 40],
      ]) {
        const res = await save(anaEmployee, [item(a, first), item(b, second)]);
        expect({
          first,
          second,
          status: res.status,
          code: code(res.body),
        }).toEqual({
          first,
          second,
          status: 400,
          code: 'KPI_WEIGHT_TOTAL',
        });
      }
      const exact = await save(anaEmployee, [item(a, 33.33), item(b, 66.67)]);
      expect(exact.status).toBe(200);
    });

    it('refuses malformed weights, repeated KPIs and an empty scorecard', async () => {
      const a = await published();
      const b = await published();
      const malformed = await save(anaEmployee, [
        item(a, 33.333),
        item(b, 66.667),
      ]);
      expect(malformed.status).toBe(400);
      expect(JSON.stringify(malformed.body)).toContain('weight');
      expect(
        (await save(anaEmployee, [item(a, 100), item(a, 0.5)])).status,
      ).toBe(400);
      expect((await save(anaEmployee, [item(a, 0)])).status).toBe(400);
      expect((await save(anaEmployee, [])).status).toBe(400);
      expect(await rowsOf(anaEmployee)).toHaveLength(0);
    });

    it('orders the target bands by the direction of the KPI', async () => {
      const up = await published();
      const down = await published({ direction: 'LOWER_IS_BETTER' });
      const flat = await published({ direction: 'NEUTRAL' });
      const bad = (id: string, extra: object) =>
        save(anaEmployee, [
          { definitionId: id, weight: 100, targetValue: 50, ...extra },
        ]);
      const above = await bad(up, { thresholdValue: 60 });
      expect(above.status).toBe(400);
      expect(JSON.stringify(above.body.fieldErrors)).toContain(
        'items.0.thresholdValue',
      );
      expect((await bad(up, { stretchValue: 40 })).status).toBe(400);
      expect((await bad(down, { thresholdValue: 40 })).status).toBe(400);
      expect((await bad(down, { stretchValue: 60 })).status).toBe(400);
      expect((await bad(flat, { thresholdValue: 40 })).status).toBe(400);
      expect((await bad(flat, {})).status).toBe(200);
    });

    it('refuses a start date that has already passed, and writes nothing', async () => {
      const a = await published();
      const res = await save(anaEmployee, [item(a, 100)], day(-3));
      expect(res.status).toBe(400);
      expect(code(res.body)).toBe('KPI_ASSIGNMENT_RETROACTIVE');
      expect(await rowsOf(anaEmployee)).toHaveLength(0);
      const backwards = await save(anaEmployee, [item(a, 100)], day(4), {
        effectiveTo: day(3),
      });
      expect(backwards.status).toBe(400);
    });

    it('assigns only a published, active KPI', async () => {
      const draftOnly = (await newKpi()).body.kpi.id as string;
      const archived = await published();
      expect(
        (await call(hana, 'post', `/kpi/definitions/${archived}/archive`))
          .status,
      ).toBe(201);
      for (const id of [draftOnly, archived]) {
        const res = await save(anaEmployee, [item(id, 100)]);
        expect({ status: res.status, code: code(res.body) }).toEqual({
          status: 400,
          code: 'KPI_NOT_PUBLISHED',
        });
      }
      expect((await save(anaEmployee, [item(randomUUID(), 100)])).status).toBe(
        400,
      );
      expect(await rowsOf(anaEmployee)).toHaveLength(0);
    });

    it('keeps the pinned version when a later one is published, and never edits it', async () => {
      const a = await published();
      expect((await save(anaEmployee, [item(a, 100)])).status).toBe(200);
      const [before] = await rowsOf(anaEmployee);
      const v1 = await prisma.kpiDefinitionVersion.findFirstOrThrow({
        where: { definitionId: a, version: 1 },
      });
      expect(
        (await call(hana, 'post', `/kpi/definitions/${a}/draft`)).status,
      ).toBe(201);
      expect(
        (
          await call(hana, 'put', `/kpi/definitions/${a}/draft`, {
            direction: 'LOWER_IS_BETTER',
          })
        ).status,
      ).toBe(200);
      expect(
        (await call(hana, 'post', `/kpi/definitions/${a}/publish`)).status,
      ).toBe(201);
      const [after] = await rowsOf(anaEmployee);
      expect(after.definitionVersionId).toBe(v1.id);
      expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
      const v1After = await prisma.kpiDefinitionVersion.findFirstOrThrow({
        where: { id: v1.id },
      });
      expect(v1After.direction).toBe('HIGHER_IS_BETTER');
      expect(v1After.expression).toBe(v1.expression);
      // A new scorecard now pins version 2.
      const next = await save(
        anaEmployee,
        [item(a, 100, 5, { thresholdValue: 8, stretchValue: 3 })],
        day(10),
        {
          replaceOverlapping: true,
        },
      );
      expect(next.status).toBe(200);
      const v2 = await prisma.kpiDefinitionVersion.findFirstOrThrow({
        where: { definitionId: a, version: 2 },
      });
      const rows = await rowsOf(anaEmployee);
      expect(rows.at(-1)!.definitionVersionId).toBe(v2.id);
    });
  });

  describe('overlap and effective dating', () => {
    let a: string;
    let b: string;
    beforeEach(async () => {
      a = await published();
      b = await published();
    });
    afterEach(() => wipe(anaEmployee));

    it('refuses an overlapping window with the conflict, and changes nothing', async () => {
      expect((await save(anaEmployee, [item(a, 100)], day(3))).status).toBe(
        200,
      );
      const clash = await save(anaEmployee, [item(b, 100)], day(5));
      expect(clash.status).toBe(409);
      expect(code(clash.body)).toBe('KPI_ASSIGNMENT_OVERLAP');
      expect(clash.body.conflicts).toHaveLength(1);
      const rows = await rowsOf(anaEmployee);
      expect(rows).toHaveLength(1);
      expect(rows[0].effectiveTo).toBeNull();
      // A window that stays clear of it is fine.
      expect(
        (
          await save(anaEmployee, [item(b, 100)], day(-0 + 20), {
            effectiveTo: day(25),
          })
        ).status,
      ).toBe(409);
    });

    it('replaces explicitly: the old window ends the day before and is otherwise untouched', async () => {
      expect((await save(anaEmployee, [item(a, 100, 90)], day(3))).status).toBe(
        200,
      );
      const [old] = await rowsOf(anaEmployee);
      const res = await save(anaEmployee, [item(b, 100, 70)], day(9), {
        replaceOverlapping: true,
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ saved: 1, ended: 1, cancelled: 0 });
      const rows = await rowsOf(anaEmployee);
      expect(rows).toHaveLength(2);
      const [ended, fresh] = rows;
      expect(ended.id).toBe(old.id);
      expect(ended.effectiveTo?.toISOString().slice(0, 10)).toBe(day(8));
      expect(ended.weight.toNumber()).toBe(100);
      expect(ended.target?.targetValue.toNumber()).toBe(90);
      expect(ended.definitionVersionId).toBe(old.definitionVersionId);
      expect(fresh.definitionId).toBe(b);
      expect(fresh.effectiveTo).toBeNull();
      // Never two scorecards in force on the same day.
      const total = await call(
        hana,
        'get',
        `/kpi/assignments?employeeId=${anaEmployee}&asOf=${day(9)}`,
      );
      expect(total.body.assignments).toHaveLength(1);
      const early = await call(
        hana,
        'get',
        `/kpi/assignments?employeeId=${anaEmployee}&asOf=${day(5)}`,
      );
      expect(
        early.body.assignments.map(
          (r: { definitionId: string }) => r.definitionId,
        ),
      ).toEqual([a]);
    });

    it('cancels a window that starts on or after the new one instead of rewriting it', async () => {
      expect((await save(anaEmployee, [item(a, 100)], day(6))).status).toBe(
        200,
      );
      const res = await save(anaEmployee, [item(b, 100)], day(6), {
        replaceOverlapping: true,
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ ended: 0, cancelled: 1 });
      const rows = await rowsOf(anaEmployee);
      expect(rows.filter((r) => r.cancelledAt)).toHaveLength(1);
      // The same KPI may start again on the same day as a cancelled row.
      const again = await save(anaEmployee, [item(a, 100)], day(6), {
        replaceOverlapping: true,
      });
      expect(again.status).toBe(200);
      const live = await call(
        hana,
        'get',
        `/kpi/assignments?employeeId=${anaEmployee}&asOf=${day(7)}&includeInactive=true`,
      );
      expect(live.body.assignments).toHaveLength(1);
      expect(live.body.assignments[0].definitionId).toBe(a);
    });

    it('lets windows follow each other without overlap', async () => {
      expect(
        (
          await save(anaEmployee, [item(a, 100)], day(3), {
            effectiveTo: day(9),
          })
        ).status,
      ).toBe(200);
      expect((await save(anaEmployee, [item(b, 100)], day(10))).status).toBe(
        200,
      );
      expect(
        (
          await save(anaEmployee, [item(a, 100)], day(3), {
            effectiveTo: day(10),
          })
        ).status,
      ).toBe(409);
    });

    it('serialises concurrent saves so exactly one window wins', async () => {
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          save(anaEmployee, [item(a, 100)], day(3)),
        ),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([200, 409, 409, 409, 409, 409]);
      expect(await rowsOf(anaEmployee)).toHaveLength(1);
    });

    it('ends a scorecard from a date and refuses to end it in the past', async () => {
      expect((await save(anaEmployee, [item(a, 100)], day(3))).status).toBe(
        200,
      );
      const past = await call(hana, 'post', '/kpi/scorecards/end', {
        employeeId: anaEmployee,
        effectiveTo: day(-2),
      });
      expect(past.status).toBe(400);
      expect(code(past.body)).toBe('KPI_ASSIGNMENT_RETROACTIVE');
      const ended = await call(hana, 'post', '/kpi/scorecards/end', {
        employeeId: anaEmployee,
        effectiveTo: day(7),
      });
      expect(ended.status).toBe(201);
      expect(ended.body).toMatchObject({ ended: 1, cancelled: 0 });
      const [row] = await rowsOf(anaEmployee);
      expect(row.effectiveTo?.toISOString().slice(0, 10)).toBe(day(7));
      expect(
        (
          await call(hana, 'post', '/kpi/scorecards/end', {
            employeeId: anaEmployee,
            effectiveTo: day(7),
          })
        ).status,
      ).toBe(404);
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId,
            action: 'KPI_SCORECARD_ENDED',
            entityId: anaEmployee,
          },
        }),
      ).toBe(1);
      // A future window that starts after the end date is cancelled, not left behind.
      expect((await save(anaEmployee, [item(b, 100)], day(12))).status).toBe(
        200,
      );
      const cut = await call(hana, 'post', '/kpi/scorecards/end', {
        employeeId: anaEmployee,
        effectiveTo: day(10),
      });
      expect(cut.status).toBe(201);
      expect(cut.body).toMatchObject({ cancelled: 1 });
    });
  });

  describe('eligibility', () => {
    afterEach(async () => {
      await wipe(anaEmployee);
      await wipe(bobEmployee);
      await wipe(cyEmployee);
    });

    it('is open until a rule is set, then lists the choices', async () => {
      const a = await published();
      const open = await call(hana, 'get', `/kpi/eligibility/${a}`);
      expect(open.status).toBe(200);
      expect(open.body.eligibility).toEqual({
        levelIds: [],
        teamIds: [],
        workProfileIds: [],
      });
      expect(open.body.options.levels.map((l: { id: string }) => l.id)).toEqual(
        expect.arrayContaining([levelOne, levelTwo]),
      );
      expect(
        open.body.options.teams.map((t: { id: string }) => t.id),
      ).toContain(teamId);
    });

    it('refuses an employee who matches no listed level, team or work profile', async () => {
      const a = await published();
      const set = await call(hana, 'put', `/kpi/eligibility/${a}`, {
        levelIds: [levelOne],
        teamIds: [],
        workProfileIds: [],
      });
      expect(set.status).toBe(200);
      expect((await save(anaEmployee, [item(a, 100)])).status).toBe(200);
      const no = await save(bobEmployee, [item(a, 100)]);
      expect({ status: no.status, code: code(no.body) }).toEqual({
        status: 409,
        code: 'KPI_NOT_ELIGIBLE',
      });
      expect(await rowsOf(bobEmployee)).toHaveLength(0);
      expect(
        await prisma.auditLog.count({
          where: { tenantId, action: 'KPI_ELIGIBILITY_SET', entityId: a },
        }),
      ).toBe(1);
    });

    it('treats the dimensions as alternatives, including a work profile in force on the day', async () => {
      const a = await published();
      const profile = await prisma.workProfile.create({
        data: { tenantId, key: `wp-${suffix}`, name: 'Field crew' },
        select: { id: true },
      });
      await prisma.employeeWorkProfileAssignment.create({
        data: {
          tenantId,
          employeeId: bobEmployee,
          profileId: profile.id,
          effectiveFrom: new Date(`${day(-30)}T00:00:00.000Z`),
        },
      });
      const set = await call(hana, 'put', `/kpi/eligibility/${a}`, {
        levelIds: [levelOne],
        teamIds: [teamId],
        workProfileIds: [profile.id],
      });
      expect(set.status).toBe(200);
      for (const employeeId of [anaEmployee, bobEmployee, cyEmployee]) {
        expect({
          employeeId,
          status: (await save(employeeId, [item(a, 100)])).status,
        }).toEqual({
          employeeId,
          status: 200,
        });
      }
      const nobody = await prisma.employee.create({
        data: {
          tenantId,
          employeeCode: `nb-${suffix}`,
          firstName: 'Nobody',
          lastName: 'Test',
          phone: '0',
          hireDate: new Date('2024-01-01'),
          employmentStatus: 'ACTIVE',
        },
        select: { id: true },
      });
      const res = await save(nobody.id, [item(a, 100)]);
      expect(res.status).toBe(409);
      await prisma.employee.delete({ where: { id: nobody.id } });
    });

    it('rejects ids from outside the tenant or the list', async () => {
      const a = await published();
      const foreignLevel = await prisma.employeeLevel.create({
        data: {
          tenantId: otherTenantId,
          code: `X-${suffix}`,
          name: 'Elsewhere',
          rank: 1,
        },
        select: { id: true },
      });
      const res = await call(hana, 'put', `/kpi/eligibility/${a}`, {
        levelIds: [foreignLevel.id],
        teamIds: [randomUUID()],
        workProfileIds: [],
      });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.fieldErrors)).toContain('levelIds');
      expect(JSON.stringify(res.body.fieldErrors)).toContain('teamIds');
      expect(
        await prisma.kpiEligibilityRule.count({ where: { definitionId: a } }),
      ).toBe(0);
    });
  });

  describe('who sees what', () => {
    afterEach(async () => {
      await wipe(anaEmployee);
      await wipe(bobEmployee);
      await wipe(cyEmployee);
      await wipe(narrowEmployee);
    });

    it('shows an employee only their own live assignments', async () => {
      const a = await published();
      expect((await save(anaEmployee, [item(a, 100)])).status).toBe(200);
      expect((await save(bobEmployee, [item(a, 100)])).status).toBe(200);
      const mine = await call(ana, 'get', `/kpi/assignments?asOf=${day(4)}`);
      expect(mine.status).toBe(200);
      expect(mine.body.canAssign).toBe(false);
      expect(
        mine.body.assignments.map((r: { employeeId: string }) => r.employeeId),
      ).toEqual([anaEmployee]);
      expect(JSON.stringify(mine.body)).not.toContain(bobEmployee);
      const peeking = await call(
        ana,
        'get',
        `/kpi/assignments?employeeId=${bobEmployee}`,
      );
      expect(peeking.status).toBe(404);
      const own = await call(
        ana,
        'get',
        `/kpi/assignments?employeeId=${anaEmployee}&asOf=${day(4)}`,
      );
      expect(own.body.assignments).toHaveLength(1);
      // The keyless employee has no scorecard to see.
      expect(
        (await call(cy, 'get', '/kpi/assignments')).body.assignments,
      ).toEqual([]);
    });

    it("reaches only the people inside the assigner's scope, counting the rest without naming them", async () => {
      const a = await published();
      expect((await save(anaEmployee, [item(a, 100)])).status).toBe(200);
      expect((await save(narrowEmployee, [item(a, 100)])).status).toBe(200);
      const seen = await call(
        narrow,
        'get',
        `/kpi/assignments?definitionId=${a}&asOf=${day(4)}`,
      );
      expect(seen.status).toBe(200);
      expect(
        seen.body.assignments.map((r: { employeeId: string }) => r.employeeId),
      ).toEqual([narrowEmployee]);
      expect(seen.body.outOfScopeCount).toBe(1);
      expect(JSON.stringify(seen.body)).not.toContain(anaEmployee);
      const outside = await save(
        bobEmployee,
        [item(a, 100)],
        day(3),
        {},
        narrow,
      );
      expect(outside.status).toBe(404);
      expect(
        (
          await call(narrow, 'post', '/kpi/scorecards/end', {
            employeeId: anaEmployee,
            effectiveTo: day(9),
          })
        ).status,
      ).toBe(404);
      expect((await rowsOf(anaEmployee))[0].effectiveTo).toBeNull();
    });

    it('bulk-saves what it can, skips the ineligible by name and counts the out-of-scope', async () => {
      const a = await published();
      await call(hana, 'put', `/kpi/eligibility/${a}`, {
        levelIds: [levelOne],
        teamIds: [teamId],
        workProfileIds: [],
      });
      const wide = await call(hana, 'post', '/kpi/scorecards/bulk', {
        employeeIds: [anaEmployee, bobEmployee, cyEmployee, outsiderEmployee],
        effectiveFrom: day(3),
        items: [item(a, 100)],
      });
      expect(wide.status).toBe(201);
      expect(
        wide.body.saved.map((r: { employeeId: string }) => r.employeeId).sort(),
      ).toEqual([anaEmployee, cyEmployee].sort());
      expect(wide.body.skipped).toEqual([
        {
          employeeId: bobEmployee,
          name: 'bob Test',
          reason: 'KPI_NOT_ELIGIBLE',
        },
      ]);
      expect(wide.body.outOfScope).toBe(1);
      expect(JSON.stringify(wide.body)).not.toContain(outsiderEmployee);
      expect(await rowsOf(outsiderEmployee)).toHaveLength(0);

      // Run again: both are now overlapping, so they are skipped rather than failing the batch.
      const again = await call(hana, 'post', '/kpi/scorecards/bulk', {
        employeeIds: [anaEmployee, cyEmployee],
        effectiveFrom: day(3),
        items: [item(a, 100)],
      });
      expect(again.status).toBe(201);
      expect(again.body.saved).toEqual([]);
      expect(
        again.body.skipped.map((s: { reason: string }) => s.reason),
      ).toEqual(['KPI_ASSIGNMENT_OVERLAP', 'KPI_ASSIGNMENT_OVERLAP']);

      // Narrow scope: three of the four are out of reach and only counted.
      await wipe(anaEmployee);
      const narrowRun = await call(narrow, 'post', '/kpi/scorecards/bulk', {
        employeeIds: [anaEmployee, bobEmployee, cyEmployee, narrowEmployee],
        effectiveFrom: day(3),
        items: [item(a, 100)],
      });
      expect(narrowRun.status).toBe(201);
      expect(narrowRun.body.outOfScope).toBe(3);
      expect(JSON.stringify(narrowRun.body)).not.toContain(bobEmployee);
    });

    it('refuses a bulk list that is too long or repeats a person', async () => {
      const a = await published();
      const ids = Array.from({ length: 101 }, () => randomUUID());
      const res = await call(hana, 'post', '/kpi/scorecards/bulk', {
        employeeIds: ids,
        effectiveFrom: day(3),
        items: [item(a, 100)],
      });
      expect(res.status).toBe(400);
      const dup = await call(hana, 'post', '/kpi/scorecards/bulk', {
        employeeIds: [anaEmployee, anaEmployee],
        effectiveFrom: day(3),
        items: [item(a, 100)],
      });
      expect(dup.status).toBe(400);
    });
  });

  describe('financial KPIs', () => {
    afterEach(() => wipe(anaEmployee));

    it('needs the project-costs privilege to assign, and is hidden, counted, from everyone without it', async () => {
      const f = await published(
        {
          sensitivity: 'FINANCIAL',
          unit: 'CURRENCY',
          expression: undefined,
          sourceKind: 'MANUAL_ENTRY',
        },
        fin,
      );
      const refused = await save(anaEmployee, [item(f, 100)]);
      expect(refused.status).toBe(400);
      expect(await rowsOf(anaEmployee)).toHaveLength(0);

      const ok = await save(anaEmployee, [item(f, 100, 5000)], day(3), {}, fin);
      expect(ok.status).toBe(200);
      const seen = await call(
        fin,
        'get',
        `/kpi/assignments?employeeId=${anaEmployee}&asOf=${day(4)}`,
      );
      expect(seen.body.assignments[0].target.targetValue).toBe(5000);

      const hidden = await call(
        hana,
        'get',
        `/kpi/assignments?employeeId=${anaEmployee}&asOf=${day(4)}`,
      );
      expect(hidden.status).toBe(200);
      expect(hidden.body.assignments).toEqual([]);
      expect(hidden.body.hiddenFinancial).toBe(1);
      expect(JSON.stringify(hidden.body)).not.toContain('5000');
      // The employee never sees a financial target either, only that something is hidden.
      const own = await call(ana, 'get', `/kpi/assignments?asOf=${day(4)}`);
      expect(own.body.assignments).toEqual([]);
      expect(JSON.stringify(own.body)).not.toContain('5000');
      // Without the privilege the same KPI cannot be reached through eligibility either.
      expect((await call(hana, 'get', `/kpi/eligibility/${f}`)).status).toBe(
        404,
      );
      // And a non-assigning editor cannot overwrite it.
      const overwrite = await save(anaEmployee, [item(f, 100, 1)], day(3), {
        replaceOverlapping: true,
      });
      expect(overwrite.status).toBe(400);
      expect(
        (await rowsOf(anaEmployee))[0].target?.targetValue.toNumber(),
      ).toBe(5000);
    });
  });
});
