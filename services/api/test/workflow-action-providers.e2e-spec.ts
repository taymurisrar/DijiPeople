/* eslint-disable @typescript-eslint/no-unsafe-member-access -- supertest response bodies are untyped JSON */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import {
  TenantEntitlementService,
  type EntitlementEnforcementMode,
} from '../src/common/security/tenant-entitlement.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { roleActor } from './helpers/role-actors';
import { assertIsolatedUtf8Database } from './helpers/test-database';

/**
 * DP-MASTER WP-19.S1. The action-provider contract through the real guards over
 * HTTP: the builder lists only actions this author may select, and the save path
 * refuses the same ones. Enforcement mode is injected by stubbing `mode()` on
 * this app's own service (as entitlement-enforce does); the global setting is
 * never written.
 *
 * Run with --runInBand against a throwaway database.
 */
describeWithDatabase()('Workflow action providers (e2e, DB)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let entitlements: TenantEntitlementService;
  let modeStub: jest.SpyInstance;
  let eventCode: string;
  const suffix = randomUUID().slice(0, 6);
  const tenantIds: string[] = [];
  const planIds: string[] = [];

  type Fixture = { tenantId: string; author: HttpActor; reader: HttpActor };
  let sells: Fixture;
  let doesNotSell: Fixture;
  let bare: HttpActor;

  const setMode = (mode: EntitlementEnforcementMode) =>
    modeStub.mockResolvedValue(mode);
  const get = (actor: HttpActor, path: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
  const post = (actor: HttpActor, body: unknown) =>
    request(app.getHttpServer())
      .post('/workflows')
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web')
      .send(body as object);
  const body = (name: string) => ({
    name,
    eventCode,
    status: 'ACTIVE',
    conditions: [],
    actions: [
      {
        recipientMode: 'FIXED',
        recipientAddress: 'a@example.invalid',
        templateKey: 'x',
      },
    ],
  });

  async function tenant(
    label: string,
    features: Record<string, boolean>,
  ): Promise<Fixture> {
    const plan = await prisma.plan.create({
      data: {
        key: `wfap-${label}-${suffix}`,
        name: `Workflow providers ${label}`,
        features: {
          create: Object.entries(features).map(([featureKey, isEnabled]) => ({
            featureKey,
            isEnabled,
          })),
        },
      },
      select: { id: true },
    });
    planIds.push(plan.id);
    const t = await fixtures.createTenant(label);
    tenantIds.push(t.id);
    const org = await fixtures.createOrganization(t.id);
    const unit = await fixtures.createBusinessUnit(t.id, org);
    await prisma.subscription.create({
      data: {
        tenantId: t.id,
        planId: plan.id,
        status: 'ACTIVE',
        startDate: new Date(),
      },
    });
    const author = await roleActor(prisma, actors, {
      tenantId: t.id,
      unit,
      label: `${label}-author`,
      suffix,
      keys: ['workflows.read', 'workflows.manage'],
      grants: [
        {
          entityKey: ENTITY_KEYS.SETTINGS,
          privileges: [SecurityPrivilege.READ, SecurityPrivilege.MANAGE],
        },
      ],
    });
    const reader = await roleActor(prisma, actors, {
      tenantId: t.id,
      unit,
      label: `${label}-reader`,
      suffix,
      keys: ['workflows.read'],
      grants: [
        {
          entityKey: ENTITY_KEYS.SETTINGS,
          privileges: [SecurityPrivilege.READ],
        },
      ],
    });
    return { tenantId: t.id, author, reader };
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
    app.useGlobalFilters(app.get(HttpExceptionFilter));
    await app.init();
    prisma = app.get(PrismaService);
    await assertIsolatedUtf8Database(prisma);
    entitlements = app.get(TenantEntitlementService);
    modeStub = jest.spyOn(entitlements, 'mode');
    fixtures = new DbFixtures(prisma, 'wfap');
    actors = new HttpActors(app, suffix);
    sells = await tenant('sells', { notifications: true });
    doesNotSell = await tenant('nosell', { payroll: true });
    const unit = await prisma.businessUnit.findFirstOrThrow({
      where: { tenantId: sells.tenantId },
      select: { id: true },
    });
    bare = await actors.tenantUser(sells.tenantId, unit.id, 'wfap-bare');
    eventCode = (
      await prisma.notificationEvent.findFirstOrThrow({
        select: { code: true },
      })
    ).code;
  });

  afterAll(async () => {
    try {
      jest.restoreAllMocks();
      entitlements?.invalidateAll();
      for (const tenantId of tenantIds) {
        await prisma.workflow.deleteMany({ where: { tenantId } });
        await prisma.errorLog.deleteMany({ where: { tenantId } });
        await prisma.tenantFeature.deleteMany({ where: { tenantId } });
      }
      await actors?.cleanup();
      await fixtures?.cleanup();
      if (planIds.length) {
        await prisma.plan.deleteMany({ where: { id: { in: planIds } } });
      }
    } finally {
      await app?.close();
    }
  });

  beforeEach(() => entitlements.invalidateAll());

  it('lists SEND_EMAIL, with its contract, to an entitled author', async () => {
    setMode('ENFORCE');
    const res = await get(sells.author, '/workflows/builder-options');
    expect(res.status).toBe(200);
    expect(res.body.actions).toEqual([
      expect.objectContaining({
        value: 'SEND_EMAIL',
        executionIdentity: 'TENANT_SYSTEM',
        allowedStages: ['AFTER_COMMIT_DURABLE'],
      }),
    ]);
  });

  it('omits it for a tenant whose plan does not sell notifications, and refuses the save', async () => {
    setMode('ENFORCE');
    const options = await get(doesNotSell.author, '/workflows/builder-options');
    expect(options.status).toBe(200);
    expect(options.body.actions).toEqual([]);

    const created = await post(doesNotSell.author, body('Blocked by plan'));
    expect(created.status).toBe(403);
    expect(created.body.errorCode).toBe('TENANT_FEATURE_NOT_ENTITLED');
    expect(
      await prisma.workflow.count({
        where: { tenantId: doesNotSell.tenantId },
      }),
    ).toBe(0);
  });

  it('does not hide or refuse anything while enforcement is not ENFORCE', async () => {
    for (const mode of ['OFF', 'REPORT_ONLY'] as const) {
      setMode(mode);
      entitlements.invalidateAll();
      const options = await get(
        doesNotSell.author,
        '/workflows/builder-options',
      );
      expect(
        options.body.actions.map((a: { value: string }) => a.value),
      ).toEqual(['SEND_EMAIL']);
    }
  });

  it('saves for an entitled author', async () => {
    setMode('ENFORCE');
    const created = await post(sells.author, body('Allowed by plan'));
    expect(created.status).toBe(201);
    expect(
      await prisma.workflow.count({ where: { tenantId: sells.tenantId } }),
    ).toBe(1);
  });

  it('lists nothing for a reader who cannot author, and the save is refused by the guard', async () => {
    setMode('ENFORCE');
    const options = await get(sells.reader, '/workflows/builder-options');
    expect(options.status).toBe(200);
    expect(options.body.actions).toEqual([]);
    expect((await post(sells.reader, body('Reader write'))).status).toBe(403);
  });

  it('refuses a caller with no workflow access at all', async () => {
    setMode('ENFORCE');
    expect((await get(bare, '/workflows/builder-options')).status).toBe(403);
    expect((await post(bare, body('Bare write'))).status).toBe(403);
  });
});
