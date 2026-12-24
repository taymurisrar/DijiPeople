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
 * DP-MASTER WP-31.S3: KPI measurement sources, evidence criteria, normalization and the
 * measurement itself. Real database, real guards, real HTTP.
 *
 * Synthetic datasets, one person each: nia (nurse: weighted acuity throughput, reviewed care
 * quality), ben (BPO agent: on-time tickets, recognised time), fay (factory: defect samples below
 * the minimum, throughput per capacity hour), ravi (retail: sparse evidence, unbound and retired
 * sources).
 *
 * Cast: hana (HR: kpi read, manage and assign; reaches every employee), fin (HR plus project-costs
 * rights), narrow (kpi.assign, reaches only their own record), nope (no kpi keys), outsider
 * (another tenant's HR). The four people hold kpi.read only.
 */
describeWithDatabase()('KPI measurement sources (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let unitId: string;
  let hana: HttpActor;
  let fin: HttpActor;
  let narrow: HttpActor;
  let nope: HttpActor;
  let outsider: HttpActor;
  let nia: HttpActor;
  let ben: HttpActor;
  let narrowEmployee: string;
  let niaEmployee: string;
  let benEmployee: string;
  let fayEmployee: string;
  let raviEmployee: string;
  let outsiderEmployee: string;
  let projectId: string;
  let rubricVersionId: string;
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;
  const KPI = ENTITY_KEYS.KPI_DEFINITIONS;

  // A fixed past window of whole weeks (Mon 2 Nov to Fri 27 Nov 2026), so evidence can be placed
  // without waiting for time to pass.
  const FROM = '2026-11-02';
  const TO = '2026-11-27';
  const at = (date: string, hour = 12) =>
    new Date(`${date}T${String(hour).padStart(2, '0')}:00:00.000Z`);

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
    options: {
      tenant?: string;
      level?: SecurityAccessLevel;
      privileges?: SecurityPrivilege[];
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

  type Binding = {
    sourceKey: string;
    evidenceRequirement: string;
    minSampleSize: number;
    complexityMode?: string;
    complexityWeights?: Record<string, number> | null;
    contextNormalization?: string;
  };
  const UNIT_OF: Record<string, string> = {
    'work.completed_items': 'COUNT',
    'work.on_time_rate': 'PERCENT',
    'quality.accepted_rate': 'PERCENT',
    'quality.rework_rate': 'PERCENT',
    'quality.defect_rate': 'PERCENT',
    'utilization.recognised_minutes': 'MINUTES',
    'utilization.utilization_percent': 'PERCENT',
  };
  const unitFor = (b: Binding) =>
    b.contextNormalization === 'PER_CAPACITY_HOUR'
      ? 'NUMBER'
      : UNIT_OF[b.sourceKey];

  type Kpi = { definitionId: string; versionId: string };

  /** A KPI measured from a source: created, bound and published through the API. */
  const measuredKpi = async (name: string, binding: Binding): Promise<Kpi> => {
    const made = await call(hana, 'post', '/kpi/definitions', {
      name: `${name} ${randomUUID().slice(0, 6)}`,
      sourceKind: 'MEASUREMENT_SOURCE',
      unit: unitFor(binding),
      aggregation: 'AVERAGE',
      direction: 'HIGHER_IS_BETTER',
      frequency: 'MONTHLY',
    });
    expect(made.status).toBe(201);
    const definitionId = made.body.kpi.id as string;
    const versionId = made.body.versions[0].id as string;
    const bound = await call(
      hana,
      'put',
      `/kpi/sources/bindings/${versionId}`,
      binding,
    );
    expect({ name, status: bound.status, body: bound.body }).toMatchObject({
      status: 200,
    });
    const publish = await call(
      hana,
      'post',
      `/kpi/definitions/${definitionId}/publish`,
    );
    expect(publish.status).toBe(201);
    return { definitionId, versionId };
  };

  /** A live assignment placed directly: the scorecard rules are WP-31.S2's, measurement is not. */
  const assign = (
    employeeId: string,
    k: Kpi,
    from = '2026-11-01',
    to: string | null = null,
  ) =>
    prisma.kpiAssignment.create({
      data: {
        tenantId,
        employeeId,
        definitionId: k.definitionId,
        definitionVersionId: k.versionId,
        weight: '50.00',
        effectiveFrom: new Date(`${from}T00:00:00.000Z`),
        effectiveTo: to ? new Date(`${to}T00:00:00.000Z`) : null,
      },
      select: { id: true },
    });

  const done = (
    ownerEmployeeId: string,
    over: Record<string, unknown> = {},
    forTenant = tenantId,
  ) =>
    prisma.workItem.create({
      data: {
        tenantId: forTenant,
        kind: 'TASK',
        title: `Item ${randomUUID().slice(0, 6)}`,
        status: 'DONE',
        ownerEmployeeId,
        completedAt: at('2026-11-10'),
        ...over,
      } as never,
      select: { id: true },
    });

  const review = async (
    subjectEmployeeId: string,
    over: Record<string, unknown>,
  ) => {
    // The sampled item is not the person's own finished work, so it never counts as throughput.
    const sampled = await prisma.workItem.create({
      data: {
        tenantId,
        kind: 'TASK',
        title: `Sampled ${randomUUID().slice(0, 6)}`,
        status: 'OPEN',
      },
      select: { id: true },
    });
    return prisma.workQualityReview.create({
      data: {
        tenantId,
        workItemId: sampled.id,
        rubricVersionId,
        subjectEmployeeId,
        status: 'REVIEWED',
        outcome: 'ACCEPTED',
        reviewerUserId: hana.id,
        reviewedAt: at('2026-11-12'),
        ...over,
      } as never,
      select: { id: true },
    });
  };

  const measure = (
    actor: HttpActor | null,
    employeeId: string | null,
    from = FROM,
    to = TO,
  ) =>
    call(
      actor,
      'get',
      `/kpi/sources/measurements?${employeeId ? `employeeId=${employeeId}&` : ''}from=${from}&to=${to}`,
    );
  const byName = (body: Record<string, any>, name: string) =>
    (body.measurements as Array<Record<string, any>>).find((m) =>
      String(m.name).startsWith(name),
    );

  /** A person who holds kpi.read only, with an employee record of their own. */
  const person = (label: string) =>
    mk(label, unitId, ['kpi.read'], [[KPI, P.READ, S.SELF]]);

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
    fixtures = new DbFixtures(prisma, 'wks');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wks');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    unitId = await fixtures.createBusinessUnit(tenantId, org);

    const keys = ['kpi.read', 'kpi.manage', 'kpi.assign'];
    const grants: Array<[string, SecurityPrivilege, SecurityAccessLevel]> = [
      [KPI, P.READ, S.TENANT],
      [KPI, P.MANAGE, S.TENANT],
      [KPI, P.ASSIGN, S.TENANT],
    ];
    const wide = { level: S.TENANT, privileges: [P.READ, P.WRITE] };
    hana = (await mk('hana', unitId, keys, grants, wide)).actor;
    fin = (
      await mk(
        'fin',
        unitId,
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
      unitId,
      ['kpi.read', 'kpi.assign'],
      [
        [KPI, P.READ, S.TENANT],
        [KPI, P.ASSIGN, S.TENANT],
      ],
      { level: S.SELF, privileges: [P.READ, P.WRITE] },
    );
    narrow = narrowMade.actor;
    narrowEmployee = narrowMade.employeeId;
    const niaMade = await person('nia');
    nia = niaMade.actor;
    niaEmployee = niaMade.employeeId;
    const benMade = await person('ben');
    ben = benMade.actor;
    benEmployee = benMade.employeeId;
    fayEmployee = (await person('fay')).employeeId;
    raviEmployee = (await person('ravi')).employeeId;
    nope = (await mk('nope', unitId, [], [])).actor;

    const other = await fixtures.createTenant('wksx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    const outsiderMade = await mk('outsider', unitX, keys, grants, {
      tenant: other.id,
      ...wide,
    });
    outsider = outsiderMade.actor;
    outsiderEmployee = outsiderMade.employeeId;

    projectId = (
      await prisma.project.create({
        data: { tenantId, name: `Evidence ${suffix}` },
        select: { id: true },
      })
    ).id;
    const rubric = await prisma.workQualityRubric.create({
      data: { tenantId, key: `rubric-${suffix}`, name: 'Care rubric' },
      select: { id: true },
    });
    rubricVersionId = (
      await prisma.workQualityRubricVersion.create({
        data: {
          tenantId,
          rubricId: rubric.id,
          version: 1,
          status: 'PUBLISHED',
          definition: {
            criteria: [{ key: 'safe', label: 'Safe', required: true }],
          },
        },
        select: { id: true },
      })
    ).id;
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
      await attempt('bindings', () =>
        prisma.kpiSourceBinding.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('versions', () =>
        prisma.kpiDefinitionVersion.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('definitions', () =>
        prisma.kpiDefinition.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('reviews', () =>
        prisma.workQualityReview.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('rubric versions', () =>
        prisma.workQualityRubricVersion.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('rubrics', () =>
        prisma.workQualityRubric.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('work items', () =>
        prisma.workItem.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('timesheet entries', () =>
        prisma.timesheetEntry.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('timesheets', () =>
        prisma.timesheet.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('projects', () =>
        prisma.project.deleteMany({ where: { tenantId: tenants } }),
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

  describe('the registry', () => {
    it('lists the approved sources to every reader, and never a telemetry or personal one', async () => {
      for (const actor of [hana, nia]) {
        const res = await call(actor, 'get', '/kpi/sources');
        expect(res.status).toBe(200);
        const keys = res.body.sources.map((s: { key: string }) => s.key);
        expect(keys).toEqual(Object.keys(UNIT_OF));
        for (const key of keys) {
          expect(key).not.toMatch(
            /^(desktop|dlp|telemetry|activity|window|screenshot|clipboard)/,
          );
          expect(key).not.toMatch(
            /gender|religion|ethnic|nationality|disab|birth/,
          );
        }
        expect(res.body.excluded.privateTelemetry).toContain('desktop');
        expect(res.body.excluded.protectedAttributes).toContain('religion');
      }
      expect((await call(nope, 'get', '/kpi/sources')).status).toBe(403);
    });
  });

  describe('binding a version to a source', () => {
    const draft = async (extra: Record<string, unknown> = {}) => {
      const made = await call(hana, 'post', '/kpi/definitions', {
        name: `Bind ${randomUUID().slice(0, 8)}`,
        sourceKind: 'MEASUREMENT_SOURCE',
        unit: 'PERCENT',
        aggregation: 'AVERAGE',
        direction: 'HIGHER_IS_BETTER',
        frequency: 'MONTHLY',
        ...extra,
      });
      expect(made.status).toBe(201);
      return {
        definitionId: made.body.kpi.id as string,
        versionId: made.body.versions[0].id as string,
      };
    };
    const good: Binding = {
      sourceKey: 'quality.accepted_rate',
      evidenceRequirement: 'VERIFIED_ONLY',
      minSampleSize: 5,
    };

    it('cannot be published until it says where it is measured from, then is final', async () => {
      const { definitionId, versionId } = await draft();
      const early = await call(
        hana,
        'post',
        `/kpi/definitions/${definitionId}/publish`,
      );
      expect(early.status).toBe(400);
      expect(code(early.body)).toBe('KPI_DEFINITION_INVALID');
      expect(early.body.fieldErrors[0].field).toBe('sourceKind');

      const saved = await call(
        hana,
        'put',
        `/kpi/sources/bindings/${versionId}`,
        good,
      );
      expect(saved.status).toBe(200);
      expect(saved.body.binding).toMatchObject({
        sourceKey: good.sourceKey,
        minSampleSize: 5,
      });
      // One minimum sample, not two: the version shows what the binding enforces.
      const stored = await prisma.kpiDefinitionVersion.findUniqueOrThrow({
        where: { id: versionId },
      });
      expect(stored.minSampleSize).toBe(5);

      expect(
        (
          await call(
            hana,
            'post',
            `/kpi/definitions/${definitionId}/publish`,
          )
        ).status,
      ).toBe(201);
      const locked = await call(
        hana,
        'put',
        `/kpi/sources/bindings/${versionId}`,
        { ...good, minSampleSize: 9 },
      );
      expect(locked.status).toBe(409);
      expect(code(locked.body)).toBe('KPI_VERSION_IMMUTABLE');
      expect(
        (await call(hana, 'delete', `/kpi/sources/bindings/${versionId}`))
          .status,
      ).toBe(409);
      const after = await prisma.kpiSourceBinding.findUniqueOrThrow({
        where: { definitionVersionId: versionId },
      });
      expect(after.minSampleSize).toBe(5);
    });

    it('is carried onto the next draft, changed there and removed without touching the published one', async () => {
      const { definitionId, versionId } = await draft();
      await call(hana, 'put', `/kpi/sources/bindings/${versionId}`, good);
      await call(hana, 'post', `/kpi/definitions/${definitionId}/publish`);
      const started = await call(
        hana,
        'post',
        `/kpi/definitions/${definitionId}/draft`,
      );
      expect(started.status).toBe(201);
      const next = started.body.versions.find(
        (v: { status: string }) => v.status === 'DRAFT',
      );
      const listed = await call(
        hana,
        'get',
        `/kpi/sources/bindings?definitionId=${definitionId}`,
      );
      expect(listed.status).toBe(200);
      expect(
        listed.body.versions.map(
          (v: { status: string; binding: unknown }) => [
            v.status,
            v.binding !== null,
          ],
        ),
      ).toEqual([
        ['DRAFT', true],
        ['PUBLISHED', true],
      ]);
      const copied = listed.body.versions[0].binding;
      expect(copied).toMatchObject({
        sourceKey: good.sourceKey,
        evidenceRequirement: 'VERIFIED_ONLY',
        minSampleSize: 5,
      });
      expect(copied.id).not.toBe(listed.body.versions[1].binding.id);

      expect(
        (
          await call(hana, 'put', `/kpi/sources/bindings/${next.id}`, {
            ...good,
            minSampleSize: 8,
          })
        ).status,
      ).toBe(200);
      expect(
        (await call(hana, 'delete', `/kpi/sources/bindings/${next.id}`)).body,
      ).toEqual({ removed: true });
      expect(
        (await call(hana, 'delete', `/kpi/sources/bindings/${next.id}`)).body,
      ).toEqual({ removed: false });
      const published = await prisma.kpiSourceBinding.findUniqueOrThrow({
        where: { definitionVersionId: versionId },
      });
      expect(published.minSampleSize).toBe(5);
      // Without a source the new draft cannot be published.
      const again = await call(
        hana,
        'post',
        `/kpi/definitions/${definitionId}/publish`,
      );
      expect(again.status).toBe(400);
    });

    it('writes an audit row for every bind, change and removal, with before and after', async () => {
      const { versionId } = await draft();
      await call(hana, 'put', `/kpi/sources/bindings/${versionId}`, good);
      await call(hana, 'put', `/kpi/sources/bindings/${versionId}`, {
        ...good,
        minSampleSize: 7,
      });
      await call(hana, 'delete', `/kpi/sources/bindings/${versionId}`);
      const rows = await prisma.auditLog.findMany({
        where: {
          tenantId,
          entityType: 'KpiSourceBinding',
          action: { in: ['KPI_SOURCE_BOUND', 'KPI_SOURCE_UNBOUND'] },
        },
        orderBy: { createdAt: 'asc' },
      });
      const mine = rows.filter((r) =>
        JSON.stringify([r.beforeSnapshot, r.afterSnapshot]).includes(
          versionId,
        ),
      );
      expect(mine.map((r) => r.action)).toEqual([
        'KPI_SOURCE_BOUND',
        'KPI_SOURCE_BOUND',
        'KPI_SOURCE_UNBOUND',
      ]);
      expect(mine[0].beforeSnapshot).toBeNull();
      expect(
        (mine[1].beforeSnapshot as { minSampleSize: number }).minSampleSize,
      ).toBe(5);
      expect(
        (mine[1].afterSnapshot as { minSampleSize: number }).minSampleSize,
      ).toBe(7);
      expect(mine[2].afterSnapshot).toBeNull();
    });

    const recorded = {
      sourceKey: 'work.completed_items',
      evidenceRequirement: 'RECORDED_OR_VERIFIED',
      minSampleSize: 3,
    };
    it.each([
      [
        'private telemetry',
        { ...good, sourceKey: 'desktop.active_seconds' },
        'sourceKey',
        /telemetry/i,
      ],
      [
        'captured content',
        { ...good, sourceKey: 'dlp.clipboard' },
        'sourceKey',
        /telemetry/i,
      ],
      [
        'a window title',
        { ...good, sourceKey: 'window.title' },
        'sourceKey',
        /telemetry/i,
      ],
      [
        'a protected attribute',
        { ...good, sourceKey: 'people.religion' },
        'sourceKey',
        /personal attribute/i,
      ],
      [
        'an unknown source',
        { ...good, sourceKey: 'work.nope' },
        'sourceKey',
        /approved source/i,
      ],
      [
        'a zero minimum sample',
        { ...good, minSampleSize: 0 },
        'minSampleSize',
        /whole number/i,
      ],
      [
        'recorded evidence required to be verified',
        { ...recorded, evidenceRequirement: 'VERIFIED_ONLY' },
        'evidenceRequirement',
        /not verified/i,
      ],
      [
        'complexity on a source that cannot be weighted',
        {
          ...good,
          complexityMode: 'WORK_TYPE_WEIGHTS',
          complexityWeights: { a: 2 },
        },
        'complexityMode',
        /complexity/i,
      ],
      [
        'capacity normalization on a rate',
        { ...good, contextNormalization: 'PER_CAPACITY_HOUR' },
        'contextNormalization',
        /capacity/i,
      ],
      [
        'a weight outside the range',
        {
          ...recorded,
          complexityMode: 'WORK_TYPE_WEIGHTS',
          complexityWeights: { a: 11 },
        },
        'complexityWeights',
        /weight/i,
      ],
      [
        'a work type that names a person attribute',
        {
          ...recorded,
          complexityMode: 'WORK_TYPE_WEIGHTS',
          complexityWeights: { 'age-band': 2 },
        },
        'complexityWeights',
        /describes a person/i,
      ],
      ['a unit the source does not have', recorded, 'unit', /count/i],
    ])('refuses %s', async (_label, body, field, message) => {
      const { versionId } = await draft();
      const res = await call(
        hana,
        'put',
        `/kpi/sources/bindings/${versionId}`,
        body,
      );
      expect(res.status).toBe(400);
      expect(code(res.body)).toBe('KPI_SOURCE_INVALID');
      const hit = (
        res.body.fieldErrors as Array<{ field: string; message: string }>
      ).find((f) => f.field === field);
      expect(hit?.message).toMatch(message);
      expect(
        await prisma.kpiSourceBinding.count({
          where: { definitionVersionId: versionId },
        }),
      ).toBe(0);
    });

    it('refuses a fractional minimum sample at the door', async () => {
      const { versionId } = await draft();
      const res = await call(
        hana,
        'put',
        `/kpi/sources/bindings/${versionId}`,
        { ...good, minSampleSize: 2.5 },
      );
      expect(res.status).toBe(400);
    });

    it('refuses a binding on a version that is not read from a source, on a financial KPI and on an archived one', async () => {
      const formula = await call(hana, 'post', '/kpi/definitions', {
        name: `Formula ${randomUUID().slice(0, 8)}`,
        expression: 'workforce.headcount * 2',
        unit: 'COUNT',
        aggregation: 'SUM',
        direction: 'NEUTRAL',
        frequency: 'MONTHLY',
      });
      const res = await call(
        hana,
        'put',
        `/kpi/sources/bindings/${formula.body.versions[0].id}`,
        { ...recorded, minSampleSize: 1 },
      );
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors.map((f: { field: string }) => f.field)).toContain(
        'sourceKind',
      );

      const money = await prisma.kpiDefinition.create({
        data: {
          tenantId,
          key: `money-${suffix}`,
          name: 'Money',
          sensitivity: 'FINANCIAL',
        },
        select: { id: true },
      });
      const moneyVersion = await prisma.kpiDefinitionVersion.create({
        data: {
          tenantId,
          definitionId: money.id,
          version: 1,
          status: 'DRAFT',
          sourceKind: 'MEASUREMENT_SOURCE',
          unit: 'PERCENT',
        },
        select: { id: true },
      });
      const financial = await call(
        fin,
        'put',
        `/kpi/sources/bindings/${moneyVersion.id}`,
        good,
      );
      expect(financial.status).toBe(400);
      // A caller who may not see financial KPIs is told nothing about it.
      expect(
        (
          await call(
            hana,
            'put',
            `/kpi/sources/bindings/${moneyVersion.id}`,
            good,
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await call(
            hana,
            'get',
            `/kpi/sources/bindings?definitionId=${money.id}`,
          )
        ).status,
      ).toBe(404);

      const { definitionId, versionId } = await draft();
      expect(
        (
          await call(
            hana,
            'post',
            `/kpi/definitions/${definitionId}/archive`,
          )
        ).status,
      ).toBe(201);
      const archived = await call(
        hana,
        'put',
        `/kpi/sources/bindings/${versionId}`,
        good,
      );
      expect(archived.status).toBe(409);
      expect(code(archived.body)).toBe('KPI_STATE');
    });

    it('is for KPI managers in their own tenant only', async () => {
      const { definitionId, versionId } = await draft();
      for (const actor of [nia, narrow, nope]) {
        expect(
          (
            await call(
              actor,
              'put',
              `/kpi/sources/bindings/${versionId}`,
              good,
            )
          ).status,
        ).toBe(403);
        expect(
          (await call(actor, 'delete', `/kpi/sources/bindings/${versionId}`))
            .status,
        ).toBe(403);
        expect(
          (
            await call(
              actor,
              'get',
              `/kpi/sources/bindings?definitionId=${definitionId}`,
            )
          ).status,
        ).toBe(403);
      }
      expect(
        (
          await call(
            outsider,
            'put',
            `/kpi/sources/bindings/${versionId}`,
            good,
          )
        ).status,
      ).toBe(404);
      expect(
        (await call(outsider, 'delete', `/kpi/sources/bindings/${versionId}`))
          .status,
      ).toBe(404);
      expect(
        (
          await call(
            outsider,
            'get',
            `/kpi/sources/bindings?definitionId=${definitionId}`,
          )
        ).status,
      ).toBe(404);
      expect(
        await prisma.kpiSourceBinding.count({
          where: { definitionVersionId: versionId },
        }),
      ).toBe(0);
    });

    it('rejects ids that are not uuids and unknown body fields', async () => {
      expect(
        (await call(hana, 'put', '/kpi/sources/bindings/not-a-uuid', good))
          .status,
      ).toBe(400);
      const { versionId } = await draft();
      expect(
        (
          await call(hana, 'put', `/kpi/sources/bindings/${versionId}`, {
            ...good,
            tenantId: 'x',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(
            hana,
            'put',
            `/kpi/sources/bindings/${randomUUID()}`,
            good,
          )
        ).status,
      ).toBe(404);
    });
  });

  describe('nurse: weighted throughput and reviewed quality', () => {
    beforeAll(async () => {
      const throughput = await measuredKpi('Acuity throughput', {
        sourceKey: 'work.completed_items',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
        minSampleSize: 5,
        complexityMode: 'WORK_TYPE_WEIGHTS',
        complexityWeights: { 'high-acuity': 3, routine: 1 },
      });
      const careQuality = await measuredKpi('Care accepted', {
        sourceKey: 'quality.accepted_rate',
        evidenceRequirement: 'VERIFIED_ONLY',
        minSampleSize: 5,
      });
      await assign(niaEmployee, throughput);
      await assign(niaEmployee, careQuality);
      for (let i = 0; i < 3; i++) {
        await done(niaEmployee, { workTypeKey: 'high-acuity' });
      }
      for (let i = 0; i < 4; i++) {
        await done(niaEmployee, { workTypeKey: 'routine' });
      }
      // Outside the window, someone else's, a different state and another tenant's: none count.
      await done(niaEmployee, {
        workTypeKey: 'routine',
        completedAt: at('2026-10-30'),
      });
      await done(niaEmployee, {
        workTypeKey: 'routine',
        completedAt: at('2026-11-28'),
      });
      await done(benEmployee, { workTypeKey: 'routine' });
      await done(niaEmployee, {
        workTypeKey: 'routine',
        status: 'IN_PROGRESS',
        completedAt: null,
      });
      await done(niaEmployee, { workTypeKey: 'routine' }, otherTenantId);
      for (const outcome of [
        'ACCEPTED',
        'ACCEPTED',
        'ACCEPTED',
        'ACCEPTED',
        'REWORK',
        'DEFECT',
      ]) {
        await review(niaEmployee, { outcome });
      }
      // Not independent, not reviewed yet, waived, outside the window: none are in the rate.
      await review(niaEmployee, { outcome: 'DEFECT', reviewerUserId: nia.id });
      await review(niaEmployee, {
        status: 'PENDING',
        outcome: null,
        reviewedAt: null,
      });
      await review(niaEmployee, { status: 'WAIVED', outcome: null });
      await review(niaEmployee, {
        outcome: 'DEFECT',
        reviewedAt: at('2026-12-02'),
      });
    });

    it('weights completed work by the stated complexity and shows every line', async () => {
      const res = await measure(hana, niaEmployee);
      expect(res.status).toBe(200);
      const m = byName(res.body, 'Acuity throughput');
      expect(m).toMatchObject({
        status: 'AVAILABLE',
        // 3 x 3 + 4 x 1: the weighted sum, not the item count.
        value: 13,
        reason: null,
        unit: 'COUNT',
        sampleSize: 7,
        minSampleSize: 5,
        evidenceBasis: 'RECORDED',
        evidence: { completedItems: 7 },
      });
      expect(m.normalization.complexity).toEqual({
        mode: 'WORK_TYPE_WEIGHTS',
        lines: [
          { workTypeKey: 'high-acuity', weight: 3, items: 3 },
          { workTypeKey: 'routine', weight: 1, items: 4 },
        ],
        unweightedItems: 0,
      });
      expect(m.normalization.context).toBeNull();
      expect(m.window).toEqual({ from: FROM, to: TO });
    });

    it('rates only independent, reviewed samples inside the window', async () => {
      const m = byName(
        (await measure(hana, niaEmployee)).body,
        'Care accepted',
      );
      expect(m).toMatchObject({
        status: 'AVAILABLE',
        // 4 accepted of 6 reviewed independently.
        value: 66.7,
        unit: 'PERCENT',
        sampleSize: 6,
        evidenceBasis: 'VERIFIED',
        evidence: { reviewedSamples: 6, excludedSelfReviewed: 1 },
      });
    });

    it('shows a person their own results and nobody else', async () => {
      const own = await measure(nia, null);
      expect(own.status).toBe(200);
      expect(own.body.employeeId).toBe(niaEmployee);
      expect(own.body.measurements).toHaveLength(2);
      expect((await measure(nia, niaEmployee)).status).toBe(200);
      expect((await measure(nia, benEmployee)).status).toBe(404);
      expect((await measure(ben, niaEmployee)).status).toBe(404);
    });

    it('measures the part of an assignment that falls in the period, and only that', async () => {
      const k = await measuredKpi('Windowed', {
        sourceKey: 'work.completed_items',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
        minSampleSize: 1,
      });
      const clerk = await person('clerk');
      // The assignment ends 2026-11-10, so the item completed on the 10th counts and later ones do not.
      await assign(clerk.employeeId, k, '2026-11-05', '2026-11-10');
      await done(clerk.employeeId, { completedAt: at('2026-11-10', 9) });
      await done(clerk.employeeId, { completedAt: at('2026-11-11', 9) });
      await done(clerk.employeeId, { completedAt: at('2026-11-04', 9) });
      const m = byName((await measure(hana, clerk.employeeId)).body, 'Windowed');
      expect(m.window).toEqual({ from: '2026-11-05', to: '2026-11-10' });
      expect(m).toMatchObject({
        status: 'AVAILABLE',
        value: 1,
        sampleSize: 1,
      });
      // An assignment that does not overlap the period is not measured at all.
      const none = await measure(
        hana,
        clerk.employeeId,
        '2026-12-01',
        '2026-12-10',
      );
      expect(none.body.measurements).toEqual([]);
    });
  });

  describe('BPO agent: due dates and recognised time', () => {
    beforeAll(async () => {
      const onTime = await measuredKpi('On time', {
        sourceKey: 'work.on_time_rate',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
        minSampleSize: 4,
      });
      const minutes = await measuredKpi('Recognised minutes', {
        sourceKey: 'utilization.recognised_minutes',
        evidenceRequirement: 'VERIFIED_ONLY',
        minSampleSize: 3,
      });
      const utilization = await measuredKpi('Utilization', {
        sourceKey: 'utilization.utilization_percent',
        evidenceRequirement: 'VERIFIED_ONLY',
        minSampleSize: 3,
      });
      for (const k of [onTime, minutes, utilization]) {
        await assign(benEmployee, k);
      }
      // Four on time (one exactly at its due instant), one late; one without a due date is not rated.
      const due = at('2026-11-12', 17);
      await done(benEmployee, {
        dueAt: due,
        completedAt: at('2026-11-12', 10),
      });
      await done(benEmployee, { dueAt: due, completedAt: due });
      await done(benEmployee, { dueAt: due, completedAt: at('2026-11-11') });
      await done(benEmployee, {
        dueAt: due,
        completedAt: at('2026-11-12', 16),
      });
      await done(benEmployee, {
        dueAt: due,
        completedAt: at('2026-11-13', 9),
      });
      await done(benEmployee, {
        dueAt: null,
        completedAt: at('2026-11-13', 9),
      });
      // Not finished work never counts, even when it carries a completion time.
      await done(benEmployee, {
        status: 'CANCELLED',
        dueAt: due,
        completedAt: at('2026-11-11', 9),
      });

      const sheet = await prisma.timesheet.create({
        data: {
          tenantId,
          employeeId: benEmployee,
          periodStart: new Date('2026-11-01'),
          periodEnd: new Date('2026-11-30'),
          month: 11,
          year: 2026,
        },
        select: { id: true },
      });
      const entry = (
        date: string,
        dayOfWeek: string,
        approvalStatus: string,
      ) =>
        prisma.timesheetEntry.create({
          data: {
            tenantId,
            timesheetId: sheet.id,
            employeeId: benEmployee,
            projectId,
            date: new Date(date),
            dayOfWeek,
            entryType: 'ON_WORK',
            approvalStatus,
            hours: '8.00',
          } as never,
        });
      await entry('2026-11-02', 'MONDAY', 'APPROVED');
      await entry('2026-11-03', 'TUESDAY', 'APPROVED');
      await entry('2026-11-04', 'WEDNESDAY', 'APPROVED');
      await entry('2026-11-05', 'THURSDAY', 'PENDING');
      await entry('2026-11-06', 'FRIDAY', 'DRAFT');
    });

    it('counts the share completed by its due date, including exactly at it', async () => {
      const m = byName((await measure(hana, benEmployee)).body, 'On time');
      expect(m).toMatchObject({
        status: 'AVAILABLE',
        value: 80,
        unit: 'PERCENT',
        sampleSize: 5,
        evidenceBasis: 'RECORDED',
        evidence: { completedWithDueDate: 5, onTime: 4 },
      });
    });

    it('recognises only approved time, and reports what it left out beside the figure', async () => {
      const body = (await measure(hana, benEmployee)).body;
      const mins = byName(body, 'Recognised minutes');
      expect(mins).toMatchObject({
        status: 'AVAILABLE',
        value: 1440,
        unit: 'MINUTES',
        sampleSize: 3,
        evidenceBasis: 'VERIFIED',
      });
      expect(mins.evidence.recognisedEntries).toBe(3);
      expect(mins.evidence.notRecognisedEntries).toBe(2);
      const util = byName(body, 'Utilization');
      expect(util.status).toBe('AVAILABLE');
      expect(util.evidence.capacityMinutes).toBeGreaterThan(0);
      expect(util.value).toBe(
        Math.round((1440 / util.evidence.capacityMinutes) * 100),
      );
    });
  });

  describe('factory: too few observations is not zero, and throughput per capacity hour', () => {
    beforeAll(async () => {
      const defects = await measuredKpi('Defects', {
        sourceKey: 'quality.defect_rate',
        evidenceRequirement: 'VERIFIED_ONLY',
        minSampleSize: 3,
      });
      const perHour = await measuredKpi('Units per hour', {
        sourceKey: 'work.completed_items',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
        minSampleSize: 2,
        contextNormalization: 'PER_CAPACITY_HOUR',
      });
      const weekend = await measuredKpi('Weekend units per hour', {
        sourceKey: 'work.completed_items',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
        minSampleSize: 2,
        contextNormalization: 'PER_CAPACITY_HOUR',
      });
      for (const k of [defects, perHour, weekend]) {
        await assign(fayEmployee, k);
      }
      await review(fayEmployee, { outcome: 'DEFECT' });
      await review(fayEmployee, { outcome: 'ACCEPTED' });
      for (let i = 0; i < 6; i++) {
        await done(fayEmployee, { completedAt: at('2026-11-10') });
      }
      for (let i = 0; i < 2; i++) {
        await done(fayEmployee, { completedAt: at('2026-11-07') });
      }
    });

    it('withholds a value below the minimum sample and says how far short it is', async () => {
      const m = byName((await measure(hana, fayEmployee)).body, 'Defects');
      expect(m).toMatchObject({
        status: 'NOT_AVAILABLE',
        value: null,
        reason: 'INSUFFICIENT_SAMPLE',
        sampleSize: 2,
        minSampleSize: 3,
        evidenceBasis: 'VERIFIED',
      });
      expect(m.reasonText).toMatch(/fewer observations/i);
      // The third sample makes it available: the threshold is exact.
      await review(fayEmployee, { outcome: 'ACCEPTED' });
      const now = byName((await measure(hana, fayEmployee)).body, 'Defects');
      expect(now).toMatchObject({
        status: 'AVAILABLE',
        value: 33.3,
        sampleSize: 3,
      });
    });

    it('divides by the capacity hours it shows, and shows them', async () => {
      const m = byName(
        (await measure(hana, fayEmployee)).body,
        'Units per hour',
      );
      expect(m.status).toBe('AVAILABLE');
      expect(m.unit).toBe('COUNT_PER_CAPACITY_HOUR');
      expect(m.sampleSize).toBe(8);
      const minutesOfCapacity = m.normalization.context
        .capacityMinutes as number;
      expect(minutesOfCapacity).toBeGreaterThan(0);
      expect(m.normalization.context.mode).toBe('PER_CAPACITY_HOUR');
      expect(m.value).toBe(
        Math.round((8 / (minutesOfCapacity / 60)) * 100) / 100,
      );
    });

    it('has no value when there is no capacity to divide by', async () => {
      const m = byName(
        (await measure(hana, fayEmployee, '2026-11-07', '2026-11-08')).body,
        'Weekend units per hour',
      );
      expect(m).toMatchObject({
        status: 'NOT_AVAILABLE',
        value: null,
        reason: 'NO_CAPACITY_BASIS',
        sampleSize: 2,
      });
    });
  });

  describe('retail: nothing recorded, an unbound KPI and a retired source', () => {
    it('reports no evidence, never zero', async () => {
      const k = await measuredKpi('Sales tasks', {
        sourceKey: 'work.completed_items',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
        minSampleSize: 1,
      });
      const lonely = await person('lone');
      await assign(lonely.employeeId, k);
      const m = byName(
        (await measure(hana, lonely.employeeId)).body,
        'Sales tasks',
      );
      expect(m).toMatchObject({
        status: 'NOT_AVAILABLE',
        value: null,
        reason: 'NO_EVIDENCE',
        sampleSize: 0,
      });
      expect(JSON.stringify(m)).not.toMatch(/"value":0\b/);
    });

    it('says so when a KPI has no source, when its source has been retired and when evidence is too weak', async () => {
      const formula = await call(hana, 'post', '/kpi/definitions', {
        name: `Formula only ${randomUUID().slice(0, 6)}`,
        expression: 'workforce.headcount * 2',
        unit: 'COUNT',
        aggregation: 'SUM',
        direction: 'NEUTRAL',
        frequency: 'MONTHLY',
      });
      await call(
        hana,
        'post',
        `/kpi/definitions/${formula.body.kpi.id}/publish`,
      );
      const retired = await measuredKpi('Retired source', {
        sourceKey: 'work.completed_items',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
        minSampleSize: 1,
      });
      await prisma.kpiSourceBinding.update({
        where: { definitionVersionId: retired.versionId },
        data: { sourceKey: 'work.legacy_counter' },
      });
      const unsafe = await measuredKpi('Verified claim', {
        sourceKey: 'quality.accepted_rate',
        evidenceRequirement: 'VERIFIED_ONLY',
        minSampleSize: 1,
      });
      // Drift the data directly: a recorded source claimed as verified must still not pass.
      await prisma.kpiSourceBinding.update({
        where: { definitionVersionId: unsafe.versionId },
        data: { sourceKey: 'work.completed_items' },
      });
      // A version that is no longer read from a source ignores a binding left behind.
      const drifted = await measuredKpi('Drifted kind', {
        sourceKey: 'work.completed_items',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
        minSampleSize: 1,
      });
      await prisma.kpiDefinitionVersion.update({
        where: { id: drifted.versionId },
        data: { sourceKind: 'MANUAL_ENTRY' },
      });
      const shopper = await person('shopper');
      await assign(shopper.employeeId, drifted);
      await assign(shopper.employeeId, {
        definitionId: formula.body.kpi.id as string,
        versionId: formula.body.versions[0].id as string,
      });
      await assign(shopper.employeeId, retired);
      await assign(shopper.employeeId, unsafe);
      await done(shopper.employeeId, { completedAt: at('2026-11-18') });
      const body = (await measure(hana, shopper.employeeId)).body;
      expect(byName(body, 'Formula only')).toMatchObject({
        status: 'NOT_AVAILABLE',
        value: null,
        reason: 'NO_SOURCE_BINDING',
        source: null,
      });
      expect(byName(body, 'Retired source')).toMatchObject({
        status: 'NOT_AVAILABLE',
        value: null,
        reason: 'SOURCE_RETIRED',
        source: null,
      });
      expect(byName(body, 'Drifted kind')).toMatchObject({
        status: 'NOT_AVAILABLE',
        value: null,
        reason: 'NO_SOURCE_BINDING',
        source: null,
      });
      expect(byName(body, 'Verified claim')).toMatchObject({
        status: 'NOT_AVAILABLE',
        value: null,
        reason: 'EVIDENCE_BASIS_NOT_MET',
        evidenceBasis: 'RECORDED',
      });
    });
  });

  describe('who may read a measurement', () => {
    it('answers a missing person, another tenant and an out-of-reach person alike', async () => {
      expect((await measure(hana, randomUUID())).status).toBe(404);
      expect((await measure(outsider, niaEmployee)).status).toBe(404);
      expect((await measure(hana, outsiderEmployee)).status).toBe(404);
      expect((await measure(narrow, niaEmployee)).status).toBe(404);
      expect((await measure(narrow, narrowEmployee)).status).toBe(200);
      expect((await measure(nope, null)).status).toBe(403);
      expect(
        (
          await call(
            null,
            'get',
            `/kpi/sources/measurements?from=${FROM}&to=${TO}`,
          )
        ).status,
      ).toBe(401);
    });

    it('keeps financial measures from anyone without the cost privilege, and counts them', async () => {
      const money = await prisma.kpiDefinition.create({
        data: {
          tenantId,
          key: `margin-${suffix}`,
          name: 'Margin',
          sensitivity: 'FINANCIAL',
        },
        select: { id: true },
      });
      const version = await prisma.kpiDefinitionVersion.create({
        data: {
          tenantId,
          definitionId: money.id,
          version: 1,
          status: 'PUBLISHED',
          sourceKind: 'MANUAL_ENTRY',
          unit: 'CURRENCY',
        },
        select: { id: true },
      });
      const lonely = await person('fin-person');
      await assign(lonely.employeeId, {
        definitionId: money.id,
        versionId: version.id,
      });
      const hidden = await measure(hana, lonely.employeeId);
      expect(hidden.body.measurements).toEqual([]);
      expect(hidden.body.hiddenFinancial).toBe(1);
      const own = await measure(lonely.actor, null);
      expect(own.body.measurements).toEqual([]);
      expect(own.body.hiddenFinancial).toBe(1);
      const shown = await measure(fin, lonely.employeeId);
      expect(shown.body.hiddenFinancial).toBe(0);
      expect(shown.body.measurements).toHaveLength(1);
      expect(shown.body.measurements[0].reason).toBe('NO_SOURCE_BINDING');
    });

    it('never produces a score, a total, a grade or a rank', async () => {
      const keys = new Set<string>();
      const walk = (value: unknown) => {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === 'object') {
          for (const [k, v] of Object.entries(value)) {
            keys.add(k);
            walk(v);
          }
        }
      };
      for (const id of [niaEmployee, benEmployee, fayEmployee, raviEmployee]) {
        walk((await measure(hana, id)).body);
      }
      expect(
        [...keys].filter((k) =>
          /score|rank|grade|rating|total|overall|composite|percentile/i.test(
            k,
          ),
        ),
      ).toEqual([]);
      expect(keys.has('value')).toBe(true);
    });
  });

  describe('the period', () => {
    it.each([
      ['an end before the start', '2026-11-10', '2026-11-09'],
      ['an impossible date', '2026-02-30', '2026-03-10'],
      ['more than 93 days', '2026-01-01', '2026-04-05'],
    ])('refuses %s', async (_label, from, to) => {
      const res = await measure(hana, niaEmployee, from, to);
      expect(res.status).toBe(400);
      expect(code(res.body)).toBe('KPI_MEASUREMENT_INVALID');
    });

    it('accepts exactly 93 days and a single day, and needs both ends', async () => {
      expect(
        (await measure(hana, niaEmployee, '2026-01-01', '2026-04-03')).status,
      ).toBe(200);
      expect(
        (await measure(hana, niaEmployee, '2026-11-10', '2026-11-10')).status,
      ).toBe(200);
      expect(
        (
          await call(
            hana,
            'get',
            `/kpi/sources/measurements?employeeId=${niaEmployee}&from=2026-11-10`,
          )
        ).status,
      ).toBe(400);
    });
  });
});
