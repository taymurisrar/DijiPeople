/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped JSON */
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
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-31.S1: KPI definitions and their immutable versions. Real database, real guards,
 * real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: kpi read and manage, no cost rights), fin (HR plus
 * project-costs manage), ana (reads published definitions, employee SELF), nope (no kpi keys),
 * outsider (another tenant's HR).
 */
describeWithDatabase()('KPI definitions (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let entitlements: TenantEntitlementService;
  let tenantId: string;
  let otherTenantId: string;
  let hana: HttpActor;
  let fin: HttpActor;
  let ana: HttpActor;
  let nope: HttpActor;
  let outsider: HttpActor;
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;
  const planIds: string[] = [];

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

  const mk = async (
    label: string,
    unit: string,
    keys: string[],
    grants: Array<[string, SecurityPrivilege, SecurityAccessLevel]>,
    forTenant = tenantId,
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys,
      level: S.SELF,
      privileges: [P.READ],
    });
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: grants.map(([entityKey, privilege, accessLevel]) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey,
        privilege,
        accessLevel,
      })),
    });
    return made.actor;
  };

  const KPI = ENTITY_KEYS.KPI_DEFINITIONS;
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
  const published = async (extra: object = {}) => {
    const made = await newKpi(extra);
    expect(made.status).toBe(201);
    const id = made.body.kpi.id as string;
    const done = await call(hana, 'post', `/kpi/definitions/${id}/publish`);
    expect(done.status).toBe(201);
    return id;
  };
  const versionsOf = (id: string) =>
    prisma.kpiDefinitionVersion.findMany({
      where: { definitionId: id },
      orderBy: { version: 'asc' },
    });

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
    entitlements = app.get(TenantEntitlementService);
    fixtures = new DbFixtures(prisma, 'wkp');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wkp');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    const manage: Array<[string, SecurityPrivilege, SecurityAccessLevel]> = [
      [KPI, P.READ, S.TENANT],
      [KPI, P.MANAGE, S.TENANT],
    ];
    hana = await mk('hana', unit, ['kpi.read', 'kpi.manage'], manage);
    fin = await mk(
      'fin',
      unit,
      ['kpi.read', 'kpi.manage'],
      [
        ...manage,
        [ENTITY_KEYS.PROJECT_COSTS, P.READ, S.TENANT],
        [ENTITY_KEYS.PROJECT_COSTS, P.MANAGE, S.TENANT],
      ],
    );
    ana = await mk('ana', unit, ['kpi.read'], [[KPI, P.READ, S.SELF]]);
    nope = await mk('nope', unit, [], []);

    const other = await fixtures.createTenant('wkpx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      ['kpi.read', 'kpi.manage'],
      manage,
      other.id,
    );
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
      await attempt('versions', () =>
        prisma.kpiDefinitionVersion.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('definitions', () =>
        prisma.kpiDefinition.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('subscriptions', () =>
        prisma.subscription.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('plans', () =>
        prisma.plan.deleteMany({ where: { id: { in: planIds } } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    if (failures.length) {
      throw new Error(`cleanup failed:\n${failures.join('\n')}`);
    }
  });

  describe('access', () => {
    it('refuses the anonymous, the keyless and the read-only', async () => {
      expect((await call(null, 'get', '/kpi/definitions')).status).toBe(401);
      expect((await call(nope, 'get', '/kpi/definitions')).status).toBe(403);
      expect((await call(nope, 'post', '/kpi/definitions', {})).status).toBe(
        403,
      );
      for (const [method, path] of [
        ['get', '/kpi/metrics'],
        ['post', '/kpi/formulas/check'],
        ['post', '/kpi/definitions'],
      ] as const) {
        expect({
          path,
          status: (await call(ana, method, path, {})).status,
        }).toEqual({ path, status: 403 });
      }
    });

    it('keeps another tenant out of every route', async () => {
      const id = await published();
      for (const [method, path, body] of [
        ['get', `/kpi/definitions/${id}`],
        ['patch', `/kpi/definitions/${id}`, { name: 'Taken over' }],
        ['post', `/kpi/definitions/${id}/draft`],
        ['put', `/kpi/definitions/${id}/draft`, { unit: 'COUNT' }],
        ['post', `/kpi/definitions/${id}/publish`],
        ['post', `/kpi/definitions/${id}/archive`],
        ['post', `/kpi/definitions/${id}/preview`, { inputs: {} }],
      ] as const) {
        const res = await call(outsider, method, path, body);
        expect({ path, status: res.status }).toEqual({ path, status: 404 });
      }
      const theirs = await call(outsider, 'get', '/kpi/definitions');
      expect(theirs.body.kpis).toEqual([]);
      const untouched = await prisma.kpiDefinition.findFirstOrThrow({
        where: { id },
        select: { name: true, isArchived: true },
      });
      expect(untouched.isArchived).toBe(false);
      expect(untouched.name).not.toBe('Taken over');
    });

    it('rejects unknown fields, bad enums and malformed dates', async () => {
      expect((await newKpi({ tenantId: 'x' })).status).toBe(400);
      expect((await newKpi({ unit: 'FURLONGS' })).status).toBe(400);
      expect((await newKpi({ effectiveFrom: 'tomorrow' })).status).toBe(400);
      expect((await newKpi({ minSampleSize: 0 })).status).toBe(400);
      expect((await newKpi({ name: 'x' })).status).toBe(400);
      expect((await newKpi({ expression: 'x'.repeat(2001) })).status).toBe(400);
    });
  });

  describe('authoring', () => {
    it('creates a definition with a draft version 1 and the parsed metrics', async () => {
      const res = await newKpi({ description: 'Share of people active.' });
      expect(res.status).toBe(201);
      expect(res.body.kpi).toMatchObject({
        sensitivity: 'STANDARD',
        isArchived: false,
        publishedVersion: null,
        hasDraft: true,
      });
      expect(res.body.versions).toHaveLength(1);
      expect(res.body.versions[0]).toMatchObject({
        version: 1,
        status: 'DRAFT',
        formulaValid: true,
        metricKeys: ['workforce.active_headcount', 'workforce.headcount'],
        unit: 'PERCENT',
      });
      expect(res.body.problems).toEqual([]);
    });

    it('audits the creation with an after snapshot', async () => {
      const made = await newKpi();
      const rows = await prisma.auditLog.findMany({
        where: {
          tenantId,
          action: 'KPI_DEFINITION_CREATED',
          entityId: made.body.kpi.id,
        },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].afterSnapshot).toBeTruthy();
    });

    it('refuses a duplicate name however it is spelled', async () => {
      const first = await newKpi({ name: `Same ${suffix}` });
      expect(first.status).toBe(201);
      const again = await newKpi({ name: `  same   ${suffix}  ` });
      expect(again.status).toBe(409);
      expect(code(again.body)).toBe('KPI_KEY_TAKEN');
    });

    it('keeps a half-finished draft and reports the formula problems', async () => {
      const res = await newKpi({ expression: 'workforce.headcount +' });
      expect(res.status).toBe(201);
      expect(res.body.versions[0].formulaValid).toBe(false);
      expect(res.body.problems[0]).toMatchObject({ field: 'expression' });
      expect(res.body.problems[0].message).toContain('character');
    });

    it('lets a manual measure have no formula, and refuses one that has', async () => {
      const manual = await newKpi({
        sourceKind: 'MANUAL_ENTRY',
        expression: undefined,
        unit: 'COUNT',
      });
      expect(manual.status).toBe(201);
      expect(manual.body.problems).toEqual([]);
      const id = manual.body.kpi.id;
      expect(
        (await call(hana, 'post', `/kpi/definitions/${id}/publish`)).status,
      ).toBe(201);
      const both = await newKpi({ sourceKind: 'MANUAL_ENTRY' });
      expect(both.body.problems[0].field).toBe('expression');
    });

    it('checks a formula without saving anything', async () => {
      const before = await prisma.kpiDefinition.count({ where: { tenantId } });
      const ok = await call(hana, 'post', '/kpi/formulas/check', {
        expression: 'workforce.headcount * 2',
        unit: 'COUNT',
      });
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({
        valid: true,
        metrics: ['workforce.headcount'],
        financial: false,
      });
      const bad = await call(hana, 'post', '/kpi/formulas/check', {
        expression: 'workforce.headcount + attendance.total_worked_minutes',
      });
      expect(bad.body.valid).toBe(false);
      expect(await prisma.kpiDefinition.count({ where: { tenantId } })).toBe(
        before,
      );
    });

    it('offers only reporting metrics, never private telemetry', async () => {
      const res = await call(hana, 'get', '/kpi/metrics');
      expect(res.status).toBe(200);
      const keys = res.body.metrics.map((m: { key: string }) => m.key);
      expect(keys).toContain('workforce.headcount');
      expect(keys.some((k: string) => k.startsWith('desktop'))).toBe(false);
      const desktop = await call(hana, 'post', '/kpi/formulas/check', {
        expression: 'desktop.average_active_seconds',
      });
      expect(desktop.body.valid).toBe(false);
    });
  });

  describe('publishing', () => {
    it('refuses a mixed-unit formula with field-level messages', async () => {
      const made = await newKpi({
        expression: 'workforce.headcount + attendance.total_worked_minutes',
        unit: 'COUNT',
      });
      const id = made.body.kpi.id;
      const res = await call(hana, 'post', `/kpi/definitions/${id}/publish`);
      expect(res.status).toBe(400);
      expect(code(res.body)).toBe('KPI_FORMULA_INVALID');
      expect(JSON.stringify(res.body)).toContain('expression');
      expect((await versionsOf(id))[0].status).toBe('DRAFT');
    });

    it('refuses a formula whose unit disagrees with the declared one', async () => {
      const made = await newKpi({ unit: 'MINUTES' });
      const res = await call(
        hana,
        'post',
        `/kpi/definitions/${made.body.kpi.id}/publish`,
      );
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain('minutes');
    });

    it('refuses bad dates and sample sizes at publish', async () => {
      const made = await newKpi({
        effectiveFrom: '2026-06-02',
        effectiveTo: '2026-06-01',
      });
      const res = await call(
        hana,
        'post',
        `/kpi/definitions/${made.body.kpi.id}/publish`,
      );
      expect(res.status).toBe(400);
      expect(code(res.body)).toBe('KPI_DEFINITION_INVALID');
    });

    it('publishes, audits, and then the version is final', async () => {
      const id = await published();
      const [v1] = await versionsOf(id);
      expect(v1).toMatchObject({ status: 'PUBLISHED' });
      expect(v1.publishedAt).not.toBeNull();
      expect(v1.ast).not.toBeNull();
      const audit = await prisma.auditLog.count({
        where: { tenantId, action: 'KPI_VERSION_PUBLISHED', entityId: id },
      });
      expect(audit).toBe(1);

      const edit = await call(hana, 'put', `/kpi/definitions/${id}/draft`, {
        expression: 'workforce.headcount',
        unit: 'COUNT',
      });
      expect(edit.status).toBe(409);
      expect(code(edit.body)).toBe('KPI_VERSION_IMMUTABLE');
      const [after] = await versionsOf(id);
      expect(after.expression).toBe(FORMULA);
      expect(after.unit).toBe('PERCENT');
    });

    it('cannot publish the same draft twice, even at once', async () => {
      const made = await newKpi();
      const id = made.body.kpi.id;
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          call(hana, 'post', `/kpi/definitions/${id}/publish`),
        ),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409 || s === 404)).toHaveLength(3);
      expect(
        (await versionsOf(id)).filter((v) => v.status === 'PUBLISHED'),
      ).toHaveLength(1);
    });

    it('a new version retires the old one without touching its content', async () => {
      const id = await published();
      const draft = await call(hana, 'post', `/kpi/definitions/${id}/draft`);
      expect(draft.status).toBe(201);
      expect(draft.body.versions[0]).toMatchObject({
        version: 2,
        status: 'DRAFT',
      });
      const second = await call(hana, 'post', `/kpi/definitions/${id}/draft`);
      expect(second.status).toBe(409);
      expect(code(second.body)).toBe('KPI_DRAFT_EXISTS');
      const saved = await call(hana, 'put', `/kpi/definitions/${id}/draft`, {
        expression: 'workforce.active_headcount',
        unit: 'COUNT',
        direction: 'NEUTRAL',
      });
      expect(saved.status).toBe(200);
      expect(
        (await call(hana, 'post', `/kpi/definitions/${id}/publish`)).status,
      ).toBe(201);
      const [v1, v2] = await versionsOf(id);
      expect(v1).toMatchObject({
        status: 'RETIRED',
        expression: FORMULA,
        unit: 'PERCENT',
        direction: 'HIGHER_IS_BETTER',
      });
      expect(v1.retiredAt).not.toBeNull();
      expect(v2).toMatchObject({
        status: 'PUBLISHED',
        expression: 'workforce.active_headcount',
        unit: 'COUNT',
      });
    });

    it('allows only one open draft even when asked at once', async () => {
      const id = await published();
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          call(hana, 'post', `/kpi/definitions/${id}/draft`),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(
        results.filter((r) => r.status === 409).map((r) => code(r.body)),
      ).toEqual(Array(4).fill('KPI_DRAFT_EXISTS'));
    });

    it('discards an extra draft but never the first', async () => {
      const first = await newKpi();
      const firstId = first.body.kpi.id;
      const refused = await call(
        hana,
        'post',
        `/kpi/definitions/${firstId}/draft/discard`,
      );
      expect(refused.status).toBe(409);
      const id = await published();
      await call(hana, 'post', `/kpi/definitions/${id}/draft`);
      const gone = await call(
        hana,
        'post',
        `/kpi/definitions/${id}/draft/discard`,
      );
      expect(gone.status).toBe(201);
      expect(await versionsOf(id)).toHaveLength(1);
      const none = await call(
        hana,
        'post',
        `/kpi/definitions/${id}/draft/discard`,
      );
      expect(none.status).toBe(409);
    });

    it('archives and restores, and refuses to repeat either', async () => {
      const id = await published();
      expect(
        (await call(hana, 'post', `/kpi/definitions/${id}/archive`)).status,
      ).toBe(201);
      const again = await call(hana, 'post', `/kpi/definitions/${id}/archive`);
      expect(again.status).toBe(409);
      expect(
        (await call(hana, 'post', `/kpi/definitions/${id}/draft`)).status,
      ).toBe(409);
      expect(
        (await call(hana, 'post', `/kpi/definitions/${id}/restore`)).status,
      ).toBe(201);
      expect(
        (await call(hana, 'post', `/kpi/definitions/${id}/restore`)).status,
      ).toBe(409);
    });
  });

  describe('what each caller sees', () => {
    it('shows an employee published definitions only, never drafts or archived ones', async () => {
      const live = await published({ name: `Live ${suffix}` });
      const draftOnly = (await newKpi({ name: `Draft ${suffix}` })).body.kpi.id;
      const archived = await published({ name: `Gone ${suffix}` });
      await call(hana, 'post', `/kpi/definitions/${archived}/archive`);
      const withDraft = await published({ name: `Both ${suffix}` });
      await call(hana, 'post', `/kpi/definitions/${withDraft}/draft`);

      const list = await call(ana, 'get', '/kpi/definitions');
      expect(list.status).toBe(200);
      expect(list.body.canManage).toBe(false);
      const ids = list.body.kpis.map((k: { id: string }) => k.id);
      expect(ids).toContain(live);
      expect(ids).toContain(withDraft);
      expect(ids).not.toContain(draftOnly);
      expect(ids).not.toContain(archived);

      expect(
        (await call(ana, 'get', `/kpi/definitions/${draftOnly}`)).status,
      ).toBe(404);
      expect(
        (await call(ana, 'get', `/kpi/definitions/${archived}`)).status,
      ).toBe(404);
      const one = await call(ana, 'get', `/kpi/definitions/${withDraft}`);
      expect(one.status).toBe(200);
      expect(
        one.body.versions.every(
          (v: { status: string }) => v.status !== 'DRAFT',
        ),
      ).toBe(true);
      expect(one.body.kpi.hasDraft).toBe(false);
    });

    it('shows a manager drafts and archived definitions on request', async () => {
      const archived = await published({ name: `Old ${suffix}` });
      await call(hana, 'post', `/kpi/definitions/${archived}/archive`);
      const plain = await call(hana, 'get', '/kpi/definitions');
      expect(plain.body.kpis.map((k: { id: string }) => k.id)).not.toContain(
        archived,
      );
      const all = await call(
        hana,
        'get',
        '/kpi/definitions?includeArchived=true',
      );
      expect(all.body.kpis.map((k: { id: string }) => k.id)).toContain(
        archived,
      );
    });
  });

  describe('financial definitions', () => {
    let financialId: string;

    it('needs the project-costs privilege to author', async () => {
      const refused = await newKpi({ sensitivity: 'FINANCIAL' });
      expect(refused.status).toBe(403);
      expect(code(refused.body)).toBe('KPI_FINANCIAL_FORBIDDEN');
      const made = await newKpi({ sensitivity: 'FINANCIAL' }, fin);
      expect(made.status).toBe(201);
      expect(made.body.kpi.sensitivity).toBe('FINANCIAL');
      financialId = made.body.kpi.id;
      expect(
        (await call(fin, 'post', `/kpi/definitions/${financialId}/publish`))
          .status,
      ).toBe(201);
    });

    it('hides it from everyone without the privilege, counting rather than naming it', async () => {
      const mine = await call(hana, 'get', '/kpi/definitions');
      expect(mine.body.kpis.map((k: { id: string }) => k.id)).not.toContain(
        financialId,
      );
      expect(mine.body.hiddenFinancial).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(mine.body)).not.toContain(financialId);
      for (const actor of [hana, ana]) {
        expect(
          (await call(actor, 'get', `/kpi/definitions/${financialId}`)).status,
        ).toBe(404);
      }
      for (const [method, path, body] of [
        ['patch', `/kpi/definitions/${financialId}`, { name: 'Hijack' }],
        ['post', `/kpi/definitions/${financialId}/draft`],
        ['post', `/kpi/definitions/${financialId}/archive`],
        ['post', `/kpi/definitions/${financialId}/preview`, { inputs: {} }],
      ] as const) {
        expect({
          path,
          status: (await call(hana, method, path, body)).status,
        }).toEqual({ path, status: 404 });
      }
      const ours = await call(fin, 'get', '/kpi/definitions');
      expect(ours.body.kpis.map((k: { id: string }) => k.id)).toContain(
        financialId,
      );
      const asEmployee = await call(ana, 'get', '/kpi/definitions');
      expect(
        asEmployee.body.kpis.map((k: { id: string }) => k.id),
      ).not.toContain(financialId);
    });

    it('is refused where the plan does not sell work intelligence', async () => {
      const plan = await prisma.plan.create({
        data: {
          key: `kpi-growth-${suffix}`,
          name: 'KPI growth',
          features: {
            create: [{ featureKey: 'work-management', isEnabled: true }],
          },
        },
        select: { id: true },
      });
      planIds.push(plan.id);
      await prisma.subscription.create({
        data: {
          tenantId,
          planId: plan.id,
          status: 'ACTIVE',
          startDate: new Date(),
        },
      });
      const stub = jest
        .spyOn(entitlements, 'mode')
        .mockResolvedValue('ENFORCE');
      entitlements.invalidateAll();
      try {
        const refused = await newKpi({ sensitivity: 'FINANCIAL' }, fin);
        expect(refused.status).toBe(403);
        expect(JSON.stringify(refused.body)).toContain(
          'Not included in your plan',
        );
        // The ordinary, non-financial path still works on that plan.
        expect((await newKpi({}, hana)).status).toBe(201);
        // And the financial definition is hidden even from its own author on that plan.
        const list = await call(fin, 'get', '/kpi/definitions');
        expect(list.body.kpis.map((k: { id: string }) => k.id)).not.toContain(
          financialId,
        );
      } finally {
        stub.mockRestore();
        entitlements.invalidateAll();
        await prisma.subscription.deleteMany({
          where: { tenantId, planId: plan.id },
        });
        entitlements.invalidateAll();
      }
    });
  });

  describe('previewing a formula', () => {
    let id: string;
    beforeAll(async () => {
      id = await published();
    });
    const preview = (inputs: object, extra: object = {}, actor = hana) =>
      call(actor, 'post', `/kpi/definitions/${id}/preview`, {
        inputs,
        ...extra,
      });

    it('evaluates sample values exactly', async () => {
      const res = await preview({
        'workforce.active_headcount': 45,
        'workforce.headcount': 60,
      });
      expect(res.status).toBe(201);
      expect(res.body.result).toEqual({ status: 'VALUE', value: '75' });
      expect(res.body.unit).toBe('PERCENT');
    });

    it('says not available, with the reason, never zero', async () => {
      const missing = await preview({ 'workforce.headcount': 60 });
      expect(missing.body.result).toEqual({
        status: 'NOT_AVAILABLE',
        reason: 'MISSING_INPUT',
        metrics: ['workforce.active_headcount'],
      });
      const zero = await preview({
        'workforce.active_headcount': 5,
        'workforce.headcount': 0,
      });
      expect(zero.body.result).toMatchObject({
        status: 'NOT_AVAILABLE',
        reason: 'DIVISION_BY_ZERO',
      });
      const nulls = await preview({
        'workforce.active_headcount': null,
        'workforce.headcount': null,
      });
      expect(nulls.body.result.status).toBe('NOT_AVAILABLE');
      const real0 = await preview({
        'workforce.active_headcount': 0,
        'workforce.headcount': 10,
      });
      expect(real0.body.result).toEqual({ status: 'VALUE', value: '0' });
    });

    it('refuses sample keys outside the allow-list, including prototype keys', async () => {
      for (const key of ['nothing.here', 'desktop.average_active_seconds']) {
        const res = await preview({ [key]: 1 });
        expect({ key, status: res.status }).toEqual({ key, status: 400 });
      }
      // class-transformer already drops 'constructor' and '__proto__' from a body; either way nothing is read.
      const ctor = await preview({ constructor: 1 });
      expect([201, 400]).toContain(ctor.status);
      if (ctor.status === 201)
        expect(ctor.body.result.status).toBe('NOT_AVAILABLE');
      const proto = await call(hana, 'post', `/kpi/definitions/${id}/preview`, {
        inputs: JSON.parse('{"__proto__": {"workforce.headcount": 60}}'),
      });
      expect([200, 201, 400]).toContain(proto.status);
      if (proto.status < 300) {
        expect(proto.body.result.status).toBe('NOT_AVAILABLE');
      }
      const wrong = await preview({ 'workforce.headcount': { x: 1 } });
      expect(wrong.status).toBe(400);
    });

    it('evaluates an older version on request and refuses a missing one', async () => {
      const other = await published();
      await call(hana, 'post', `/kpi/definitions/${other}/draft`);
      await call(hana, 'put', `/kpi/definitions/${other}/draft`, {
        expression: 'workforce.headcount',
        unit: 'COUNT',
      });
      const v1 = await call(hana, 'post', `/kpi/definitions/${other}/preview`, {
        version: 1,
        inputs: {
          'workforce.active_headcount': 1,
          'workforce.headcount': 4,
        },
      });
      expect(v1.body.result.value).toBe('25');
      const draft = await call(
        hana,
        'post',
        `/kpi/definitions/${other}/preview`,
        {
          inputs: { 'workforce.headcount': 4 },
        },
      );
      expect(draft.body).toMatchObject({ version: 2, status: 'DRAFT' });
      const gone = await call(
        hana,
        'post',
        `/kpi/definitions/${other}/preview`,
        {
          version: 9,
          inputs: {},
        },
      );
      expect(gone.status).toBe(404);
    });

    it('refuses to evaluate a draft whose formula does not parse', async () => {
      const broken = await newKpi({ expression: 'workforce.headcount +' });
      const res = await call(
        hana,
        'post',
        `/kpi/definitions/${broken.body.kpi.id}/preview`,
        { inputs: {} },
      );
      expect(res.status).toBe(400);
    });
  });

  describe('hostile formulas', () => {
    it.each([
      ['a prototype key', 'constructor'],
      ['a function constructor call', 'Function("return 1")()'],
      ['a template literal', '`${1}`'],
      ['a statement', '1; process.exit(1)'],
      ['a homoglyph', 'workforce.hea\u0434count'],
      ['a deep nest', `${'('.repeat(60)}1${')'.repeat(60)}`],
      [
        'too many parts',
        `max(${Array.from({ length: 16 }, () => `min(${'1,'.repeat(15)}1)`).join(',')})`,
      ],
    ])(
      'saves %s as a draft with a problem and refuses to publish it',
      async (_n, expression) => {
        const made = await newKpi({ expression, unit: 'NUMBER' });
        expect(made.status).toBe(201);
        expect(made.body.versions[0].formulaValid).toBe(false);
        const id = made.body.kpi.id;
        const res = await call(hana, 'post', `/kpi/definitions/${id}/publish`);
        expect(res.status).toBe(400);
        expect(code(res.body)).toBe('KPI_FORMULA_INVALID');
        expect((await versionsOf(id))[0].status).toBe('DRAFT');
      },
    );
  });
});
