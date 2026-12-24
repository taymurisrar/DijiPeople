/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call -- supertest response bodies are untyped JSON; assertions read them directly. */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { roleActor } from './helpers/role-actors';

/**
 * DP-MASTER WP-25.S1 against a real database, real guards and real HTTP.
 * Acceptance: the wizard enables only entitled modules, re-running is
 * idempotent and previews a diff first, it never changes the plan or price,
 * never overwrites tenant customisation, and nothing crosses tenants.
 */
describeWithDatabase()('Industry setup wizard (e2e, HTTP)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  const suffix = randomUUID().slice(0, 6);
  const planIds: string[] = [];
  const tenantIds: string[] = [];

  let tenantA: string;
  let tenantB: string;
  let tenantC: string; // plan without work-management
  let adminA: HttpActor;
  let adminB: HttpActor;
  let adminC: HttpActor;
  let settingsOnlyA: HttpActor; // settings.update but not work-profiles.manage
  let readOnlyA: HttpActor;
  let matrixOnlyA: HttpActor; // matrix CONFIGURE but no legacy settings.update
  let legacyOnlyA: HttpActor; // legacy settings.update but matrix READ only
  let plainA: HttpActor;
  let planA: string;

  const call = (
    actor: HttpActor,
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body ? req.send(body) : req;
  };

  const select = (patch: Record<string, unknown> = {}) => ({
    industry: 'healthcare',
    profileKeys: ['healthcare.nurse', 'healthcare.front-desk'],
    enableFeatureKeys: ['leave', 'attendance', 'work-management'],
    disableFeatureKeys: [] as string[],
    ...patch,
  });

  const preview = (actor: HttpActor, patch: Record<string, unknown> = {}) =>
    call(actor, 'post', '/industry-wizard/preview', select(patch));

  const apply = async (
    actor: HttpActor,
    patch: Record<string, unknown> = {},
  ) => {
    const shown = await preview(actor, patch);
    expect(shown.status).toBeLessThan(300);
    return call(actor, 'post', '/industry-wizard/apply', {
      ...select(patch),
      fingerprint: shown.body.fingerprint,
    });
  };

  async function plan(label: string, features: Record<string, boolean>) {
    const created = await prisma.plan.create({
      data: {
        key: `iw-${label}-${suffix}`,
        name: `Wizard ${label}`,
        features: {
          create: Object.entries(features).map(([featureKey, isEnabled]) => ({
            featureKey,
            isEnabled,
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
    tenantIds.push(t.id);
    const org = await fixtures.createOrganization(t.id);
    const unit = await fixtures.createBusinessUnit(t.id, org);
    await prisma.subscription.create({
      data: { tenantId: t.id, planId, status: 'ACTIVE', startDate: new Date() },
    });
    type Grant = { entityKey: string; privileges: SecurityPrivilege[] };
    const settingsGrant = (privileges: SecurityPrivilege[]): Grant => ({
      entityKey: ENTITY_KEYS.SETTINGS,
      privileges,
    });
    const workGrants: Grant[] = [
      {
        entityKey: ENTITY_KEYS.EMPLOYEES,
        privileges: [SecurityPrivilege.READ, SecurityPrivilege.MANAGE],
      },
      {
        entityKey: ENTITY_KEYS.CUSTOMIZATION,
        privileges: [SecurityPrivilege.READ, SecurityPrivilege.CONFIGURE],
      },
    ];
    const operator = (name: string, keys: string[], grants: Grant[]) =>
      roleActor(prisma, actors, {
        tenantId: t.id,
        unit,
        label: `${label}-${name}`,
        suffix,
        keys,
        grants,
      });
    const rw = [SecurityPrivilege.READ, SecurityPrivilege.CONFIGURE];
    return { id: t.id, unit, operator, settingsGrant, workGrants, rw };
  }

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
    fixtures = new DbFixtures(prisma, 'iwiz');
    actors = new HttpActors(app, suffix);

    planA = await plan('growth', {
      'work-management': true,
      leave: true,
      attendance: true,
      documents: true,
    });
    const a = await tenant('iwa', planA);
    const b = await tenant('iwb', planA);
    const c = await tenant('iwc', await plan('starter', { leave: true }));
    tenantA = a.id;
    tenantB = b.id;
    tenantC = c.id;
    const full = [
      'settings.read',
      'settings.update',
      'work-profiles.manage',
      'work-profiles.read',
    ];
    const admin = (x: typeof a) => [x.settingsGrant(x.rw), ...x.workGrants];
    adminA = await a.operator('admin', full, admin(a));
    adminB = await b.operator('admin', full, admin(b));
    adminC = await c.operator('admin', full, admin(c));
    settingsOnlyA = await a.operator(
      'settings',
      ['settings.read', 'settings.update'],
      [a.settingsGrant(a.rw)],
    );
    readOnlyA = await a.operator(
      'reader',
      ['settings.read'],
      [a.settingsGrant([SecurityPrivilege.READ])],
    );
    matrixOnlyA = await a.operator(
      'matrix',
      ['settings.read'],
      [a.settingsGrant(a.rw)],
    );
    legacyOnlyA = await a.operator(
      'legacy',
      ['settings.read', 'settings.update'],
      [a.settingsGrant([SecurityPrivilege.READ])],
    );
    plainA = await a.operator('plain', [], []);
    // Tenant A once switched these two modules off; the plan still includes them.
    await prisma.tenantFeature.createMany({
      data: ['leave', 'attendance'].map((key) => ({
        tenantId: tenantA,
        key,
        isEnabled: false,
      })),
    });
  });

  afterAll(async () => {
    try {
      for (const tenantId of tenantIds) {
        await prisma.workProfileVersion.deleteMany({ where: { tenantId } });
        await prisma.workProfile.deleteMany({ where: { tenantId } });
        await prisma.workUnit.deleteMany({ where: { tenantId } });
        await prisma.tenantFeature.deleteMany({ where: { tenantId } });
        await prisma.tenantSetting.deleteMany({ where: { tenantId } });
      }
      await actors.cleanup();
      await fixtures.cleanup();
      if (planIds.length) {
        await prisma.plan.deleteMany({ where: { id: { in: planIds } } });
      }
    } finally {
      await app.close();
    }
  });

  it('refuses an unauthenticated caller (401) and a user without permission (403)', async () => {
    const anon = await request(app.getHttpServer())
      .get('/industry-wizard/catalog')
      .set('X-DijiPeople-App', 'web');
    expect(anon.status).toBe(401);
    expect((await call(plainA, 'get', '/industry-wizard/catalog')).status).toBe(
      403,
    );
    expect((await preview(plainA)).status).toBe(403);
    expect(
      (
        await call(plainA, 'post', '/industry-wizard/apply', {
          ...select(),
          fingerprint: 'a'.repeat(64),
        })
      ).status,
    ).toBe(403);
  });

  it('lets a reader preview but not apply', async () => {
    const shown = await preview(readOnlyA);
    expect(shown.status).toBe(201);
    const applied = await call(readOnlyA, 'post', '/industry-wizard/apply', {
      ...select(),
      fingerprint: shown.body.fingerprint,
    });
    expect(applied.status).toBe(403);
  });

  it('needs BOTH permission systems to apply: legacy key alone or matrix grant alone is refused', async () => {
    for (const actor of [matrixOnlyA, legacyOnlyA]) {
      const shown = await preview(actor);
      expect(shown.status).toBe(201);
      const res = await call(actor, 'post', '/industry-wizard/apply', {
        ...select(),
        fingerprint: shown.body.fingerprint,
      });
      expect(res.status).toBe(403);
    }
    expect(
      await prisma.workProfile.count({ where: { tenantId: tenantA } }),
    ).toBe(0);
  });

  it('rejects invalid input: unknown industry or profile, contradiction, client tenantId, unknown module', async () => {
    expect((await preview(adminA, { industry: 'space-mining' })).status).toBe(
      400,
    );
    expect(
      (await preview(adminA, { profileKeys: ['retail.store-associate'] }))
        .status,
    ).toBe(400);
    expect(
      (
        await preview(adminA, {
          enableFeatureKeys: ['leave'],
          disableFeatureKeys: ['leave'],
        })
      ).status,
    ).toBe(400);
    expect((await preview(adminA, { tenantId: tenantB })).status).toBe(400);
    expect(
      (await preview(adminA, { enableFeatureKeys: ['nope'] })).status,
    ).toBe(400);
  });

  it('previews the diff without writing anything', async () => {
    const before = {
      features: await prisma.tenantFeature.count({
        where: { tenantId: tenantA },
      }),
      profiles: await prisma.workProfile.count({
        where: { tenantId: tenantA },
      }),
      units: await prisma.workUnit.count({ where: { tenantId: tenantA } }),
    };
    const shown = await preview(adminA, {
      enableFeatureKeys: ['leave', 'attendance', 'work-management', 'payroll'],
    });
    expect(shown.status).toBe(201);
    expect(shown.body.industry.action).toBe('set');
    const byKey = Object.fromEntries(
      shown.body.features.map((row: { key: string; action: string }) => [
        row.key,
        row.action,
      ]),
    );
    expect(byKey).toMatchObject({
      attendance: 'enable',
      leave: 'enable',
      'work-management': 'unchanged',
      payroll: 'not-entitled',
    });
    expect(
      shown.body.profiles.map((p: { action: string }) => p.action),
    ).toEqual(['create', 'create']);
    expect(shown.body.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect({
      features: await prisma.tenantFeature.count({
        where: { tenantId: tenantA },
      }),
      profiles: await prisma.workProfile.count({
        where: { tenantId: tenantA },
      }),
      units: await prisma.workUnit.count({ where: { tenantId: tenantA } }),
    }).toEqual(before);
  });

  it('refuses an apply that does not carry the diff it was shown (409) and writes nothing', async () => {
    const res = await call(adminA, 'post', '/industry-wizard/apply', {
      ...select(),
      fingerprint: '0'.repeat(64),
    });
    expect(res.status).toBe(409);
    expect(
      await prisma.workProfile.count({ where: { tenantId: tenantA } }),
    ).toBe(0);
    expect(
      await prisma.tenantFeature.count({
        where: { tenantId: tenantA, isEnabled: true },
      }),
    ).toBe(0);
  });

  it('applies within the plan, leaves plan and price untouched, and audits', async () => {
    const subscriptionBefore = await prisma.subscription.findFirstOrThrow({
      where: { tenantId: tenantA },
    });
    const res = await apply(adminA, {
      enableFeatureKeys: ['leave', 'attendance', 'work-management', 'payroll'],
    });
    expect(res.status).toBe(201);
    expect(res.body.applied).toBe(true);

    const overrides = await prisma.tenantFeature.findMany({
      where: { tenantId: tenantA },
      select: { key: true, isEnabled: true },
    });
    expect(
      Object.fromEntries(overrides.map((o) => [o.key, o.isEnabled])),
    ).toEqual({ attendance: true, leave: true });
    expect(overrides.some((o) => o.key === 'payroll')).toBe(false);

    const profiles = await prisma.workProfile.findMany({
      where: { tenantId: tenantA },
      select: {
        key: true,
        versions: { select: { version: true, status: true } },
      },
    });
    expect(profiles.map((p) => p.key).sort()).toEqual([
      'healthcare.front-desk',
      'healthcare.nurse',
    ]);
    for (const profile of profiles) {
      expect(profile.versions).toEqual([{ version: 1, status: 'PUBLISHED' }]);
    }
    expect(
      (
        await prisma.workUnit.findMany({
          where: { tenantId: tenantA },
          select: { key: true },
        })
      )
        .map((u) => u.key)
        .sort(),
    ).toEqual(['wiz.count', 'wiz.duty', 'wiz.minutes']);

    const setting = await prisma.tenantSetting.findFirst({
      where: { tenantId: tenantA, category: 'organization', key: 'industry' },
      select: { value: true },
    });
    expect(setting?.value).toBe('healthcare');

    const subscriptionAfter = await prisma.subscription.findFirstOrThrow({
      where: { tenantId: tenantA },
    });
    expect(subscriptionAfter.planId).toBe(subscriptionBefore.planId);
    expect(subscriptionAfter.finalPrice.toString()).toBe(
      subscriptionBefore.finalPrice.toString(),
    );
    expect(subscriptionAfter.status).toBe(subscriptionBefore.status);
    expect(subscriptionAfter.updatedAt.getTime()).toBe(
      subscriptionBefore.updatedAt.getTime(),
    );

    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: tenantA, action: 'INDUSTRY_SETUP_APPLIED' },
    });
    expect(audit).not.toBeNull();
  });

  it('is idempotent: re-running previews no changes and applies nothing', async () => {
    const profileVersionsBefore = await prisma.workProfileVersion.count({
      where: { tenantId: tenantA },
    });
    const shown = await preview(adminA, {
      enableFeatureKeys: ['leave', 'attendance', 'work-management'],
    });
    expect(shown.body.changeCount).toBe(0);
    const res = await apply(adminA, {
      enableFeatureKeys: ['leave', 'attendance', 'work-management'],
    });
    expect(res.status).toBe(201);
    expect(res.body.applied).toBe(false);
    expect(
      await prisma.workProfileVersion.count({ where: { tenantId: tenantA } }),
    ).toBe(profileVersionsBefore);
    expect(
      await prisma.auditLog.count({
        where: { tenantId: tenantA, action: 'INDUSTRY_SETUP_APPLIED' },
      }),
    ).toBe(1);
  });

  it('never overwrites customisation: an edited profile and a different industry value are kept', async () => {
    const nurse = await prisma.workProfile.findFirstOrThrow({
      where: { tenantId: tenantA, key: 'healthcare.nurse' },
      select: { id: true },
    });
    const draft = await call(
      adminA,
      'post',
      `/work-profiles/${nurse.id}/versions`,
      {},
    );
    expect(draft.status).toBeLessThan(300);
    const draftId = draft.body.versions.find(
      (v: { status: string }) => v.status === 'DRAFT',
    ).id;
    const edited = {
      workTypes: [
        {
          key: 'bedside',
          name: 'Bedside care',
          kind: 'TASK',
          unitKey: 'wiz.minutes',
          measurementMode: 'TIMED',
        },
      ],
    };
    expect(
      (
        await call(
          adminA,
          'patch',
          `/work-profiles/${nurse.id}/versions/${draftId}`,
          { definition: edited },
        )
      ).status,
    ).toBeLessThan(300);
    expect(
      (
        await call(
          adminA,
          'post',
          `/work-profiles/${nurse.id}/versions/${draftId}/publish`,
          {},
        )
      ).status,
    ).toBeLessThan(300);
    await prisma.tenantSetting.updateMany({
      where: { tenantId: tenantA, category: 'organization', key: 'industry' },
      data: { value: 'Textiles' },
    });

    const shown = await preview(adminA, {
      enableFeatureKeys: ['leave', 'attendance', 'work-management'],
    });
    const nurseRow = shown.body.profiles.find(
      (p: { key: string }) => p.key === 'healthcare.nurse',
    );
    expect(nurseRow.action).toBe('customised-kept');
    expect(shown.body.industry.action).toBe('kept');
    expect(shown.body.changeCount).toBe(0);

    const res = await apply(adminA, {
      enableFeatureKeys: ['leave', 'attendance', 'work-management'],
    });
    expect(res.body.applied).toBe(false);
    const versions = await prisma.workProfileVersion.findMany({
      where: { tenantId: tenantA, profileId: nurse.id },
      orderBy: { version: 'asc' },
      select: { version: true, definition: true },
    });
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
    expect(versions[1].definition).toEqual(edited);
    const setting = await prisma.tenantSetting.findFirst({
      where: { tenantId: tenantA, category: 'organization', key: 'industry' },
      select: { value: true },
    });
    expect(setting?.value).toBe('Textiles');
  });

  it('turns a module off only when asked, and only through the plan-bounded overrides', async () => {
    const res = await apply(adminA, {
      profileKeys: [],
      enableFeatureKeys: [],
      disableFeatureKeys: ['leave'],
    });
    expect(res.status).toBe(201);
    const leave = await prisma.tenantFeature.findFirstOrThrow({
      where: { tenantId: tenantA, key: 'leave' },
    });
    expect(leave.isEnabled).toBe(false);
  });

  it('reports a unit of another kind as a conflict and writes nothing for that profile', async () => {
    await prisma.workUnit.create({
      data: {
        tenantId: tenantB,
        key: 'wiz.count',
        name: 'Mine',
        kind: 'DURATION',
      },
    });
    const shown = await preview(adminB, {
      profileKeys: ['healthcare.front-desk'],
      enableFeatureKeys: ['work-management'],
    });
    expect(shown.body.profiles[0].action).toBe('conflict');
    const res = await apply(adminB, {
      profileKeys: ['healthcare.front-desk'],
      enableFeatureKeys: ['work-management'],
    });
    expect(res.status).toBe(201);
    expect(
      await prisma.workProfile.count({ where: { tenantId: tenantB } }),
    ).toBe(0);
    const unit = await prisma.workUnit.findFirstOrThrow({
      where: { tenantId: tenantB, key: 'wiz.count' },
    });
    expect(unit.kind).toBe('DURATION');
  });

  it('keeps tenants apart: tenant A applying never touched tenant B, and B sees only its own state', async () => {
    expect(
      await prisma.workProfile.count({ where: { tenantId: tenantB } }),
    ).toBe(0);
    const catalog = await call(adminB, 'get', '/industry-wizard/catalog');
    expect(catalog.status).toBe(200);
    // B applied its own industry; A's later edit to "Textiles" is not visible here.
    expect(catalog.body.currentIndustry).toBe('healthcare');
    expect(
      await prisma.tenantFeature.count({ where: { tenantId: tenantB } }),
    ).toBe(0);
    const unitsB = await prisma.workUnit.findMany({
      where: { tenantId: tenantB },
      select: { key: true },
    });
    expect(unitsB.map((u) => u.key)).toEqual(['wiz.count']);
  });

  it('skips profiles when the plan has no Work Management, and never enables it', async () => {
    const shown = await preview(adminC);
    expect(shown.body.profileSection).toBe('work-management-unavailable');
    expect(
      shown.body.profiles.every(
        (p: { action: string }) => p.action === 'skipped',
      ),
    ).toBe(true);
    const wm = shown.body.features.find(
      (f: { key: string }) => f.key === 'work-management',
    );
    expect(wm.action).toBe('not-entitled');
    const res = await apply(adminC);
    expect(res.status).toBe(201);
    expect(
      await prisma.workProfile.count({ where: { tenantId: tenantC } }),
    ).toBe(0);
    const overrides = await prisma.tenantFeature.findMany({
      where: { tenantId: tenantC, isEnabled: true },
      select: { key: true },
    });
    expect(overrides).toEqual([]);
  });

  it('reports the missing work profiles permission instead of silently creating profiles', async () => {
    const shown = await preview(settingsOnlyA, { enableFeatureKeys: [] });
    expect(shown.status).toBe(201);
    expect(shown.body.profileSection).toBe('permission-missing');
  });
});
