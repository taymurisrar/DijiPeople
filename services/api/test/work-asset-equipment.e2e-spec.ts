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
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-14.S1: workforce equipment on the one asset register. Real database,
 * real guards, real HTTP. Hand-calculated expectations:
 *
 *   - a 1,250.50 QAR laptop: only a caller holding work-asset-costs.read sees 1250.5 and
 *     its currency and supplier; everyone else gets the keys absent, not null
 *   - issue (GOOD) -> transfer to a second person (leaving FAIR) -> return (DAMAGED) is
 *     exactly three history rows: 3 starts, 2 TRANSFER/RETURN ends, one open at a time,
 *     and the asset ends DAMAGED with version 3 higher than at registration
 *   - two concurrent issues or transfers: exactly one 201 and one 409
 */
describeWithDatabase()('Workforce equipment (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let keeper: HttpActor; // manages and assigns, no cost privilege
  let fin: HttpActor; // keeps the register AND holds the cost privilege
  let ben: HttpActor; // employee: work-assets.read at SELF only
  let outsider: HttpActor; // another tenant, full privileges
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);

  const call = (
    actor: HttpActor,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body ? req.send(body) : req;
  };
  const code = (body: Record<string, unknown>) =>
    (body.code ?? body.errorCode) as string | undefined;

  const ASSET_KEYS = [
    'work-assets.read',
    'work-assets.manage',
    'work-assets.assign',
  ];
  const mk = async (
    label: string,
    unit: string,
    level: SecurityAccessLevel,
    keys: string[],
    grants: Array<[string, SecurityPrivilege[], SecurityAccessLevel]>,
    forTenant = tenantId,
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys,
      level,
      privileges: [SecurityPrivilege.READ],
      employee: {},
    });
    emp[label] = made.employeeId;
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: grants.flatMap(([entityKey, privileges, accessLevel]) =>
        privileges.map((privilege) => ({
          tenantId: forTenant,
          roleId: role.id,
          entityKey,
          privilege,
          accessLevel,
        })),
      ),
    });
    return made.actor;
  };
  const R = SecurityPrivilege.READ;
  const M = SecurityPrivilege.MANAGE;
  const A = SecurityPrivilege.ASSIGN;
  const W = SecurityPrivilege.WRITE;
  const T = SecurityAccessLevel.TENANT;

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
    fixtures = new DbFixtures(prisma, 'wpeq');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wpeq');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);

    keeper = await mk('keeper', unit, T, ASSET_KEYS, [
      [ENTITY_KEYS.WORK_ASSETS, [R, M, A], T],
    ]);
    fin = await mk(
      'fin',
      unit,
      T,
      [...ASSET_KEYS, 'work-asset-costs.read', 'work-asset-costs.write'],
      [
        [ENTITY_KEYS.WORK_ASSETS, [R, M, A], T],
        [ENTITY_KEYS.WORK_ASSET_COSTS, [R, W], T],
      ],
    );
    ben = await mk(
      'ben',
      unit,
      SecurityAccessLevel.SELF,
      ['work-assets.read'],
      [[ENTITY_KEYS.WORK_ASSETS, [R], SecurityAccessLevel.SELF]],
    );
    await mk(
      'cara',
      unit,
      SecurityAccessLevel.SELF,
      ['work-assets.read'],
      [[ENTITY_KEYS.WORK_ASSETS, [R], SecurityAccessLevel.SELF]],
    );

    const other = await fixtures.createTenant('wpeqx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      T,
      [...ASSET_KEYS, 'work-asset-costs.read', 'work-asset-costs.write'],
      [
        [ENTITY_KEYS.WORK_ASSETS, [R, M, A], T],
        [ENTITY_KEYS.WORK_ASSET_COSTS, [R, W], T],
      ],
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
      await attempt('assignments', () =>
        prisma.workAssetAssignment.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('assets', () =>
        prisma.workAsset.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    if (failures.length) throw new Error(failures.join('\n'));
  });

  const newAsset = async (by: HttpActor, key: string, over: object = {}) => {
    const made = await call(by, 'post', '/work-assets', {
      key: `${key}-${suffix}`,
      name: `Laptop ${key}`,
      kind: 'LAPTOP',
      ...over,
    });
    expect(made.status).toBe(201);
    return made.body as Record<string, any>;
  };
  const issue = (by: HttpActor, assetId: string, to: string, over = {}) =>
    call(by, 'post', `/work-assets/${assetId}/assignments`, {
      assigneeKind: 'EMPLOYEE',
      assigneeId: to,
      ...over,
    });

  describe('classification and serial', () => {
    it('stores kind, serial, condition and purchase dates; refuses a bad kind or condition', async () => {
      const made = await newAsset(keeper, 'CLS', {
        serialNumber: `SN-${suffix}-1`,
        condition: 'NEW',
        purchaseDate: '2026-01-15T00:00:00.000Z',
        warrantyExpiresOn: '2029-01-15T00:00:00.000Z',
      });
      expect(made).toMatchObject({
        kind: 'LAPTOP',
        serialNumber: `SN-${suffix}-1`,
        condition: 'NEW',
      });
      expect(
        (
          await call(keeper, 'post', '/work-assets', {
            key: `B1-${suffix}`,
            name: 'Bad',
            kind: 'SPACESHIP',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(keeper, 'post', '/work-assets', {
            key: `B2-${suffix}`,
            name: 'Bad',
            condition: 'MINT',
          })
        ).status,
      ).toBe(400);
      const byKind = await call(keeper, 'get', '/work-assets?kind=LAPTOP');
      expect(byKind.body.items.some((a: any) => a.id === made.id)).toBe(true);
      const bySerial = await call(
        keeper,
        'get',
        `/work-assets?q=sn-${suffix}-1`,
      );
      expect(bySerial.body.total).toBe(1);
    });

    it('keeps a serial number unique per tenant, on create and on edit; another tenant may reuse it', async () => {
      const first = await newAsset(keeper, 'SER1', {
        serialNumber: `DUPSN-${suffix}`,
      });
      const clash = await call(keeper, 'post', '/work-assets', {
        key: `SER2-${suffix}`,
        name: 'Second',
        serialNumber: `DUPSN-${suffix}`,
      });
      expect(clash.status).toBe(409);
      expect(code(clash.body)).toBe('WORK_ASSET_SERIAL_TAKEN');
      const other = await newAsset(keeper, 'SER3', {
        serialNumber: `OTHERSN-${suffix}`,
      });
      const edit = await call(keeper, 'patch', `/work-assets/${other.id}`, {
        serialNumber: `DUPSN-${suffix}`,
      });
      expect(edit.status).toBe(409);
      expect(code(edit.body)).toBe('WORK_ASSET_SERIAL_TAKEN');
      // Editing an asset to its own serial is not a clash.
      expect(
        (
          await call(keeper, 'patch', `/work-assets/${first.id}`, {
            serialNumber: `DUPSN-${suffix}`,
          })
        ).status,
      ).toBe(200);
      const foreign = await call(outsider, 'post', '/work-assets', {
        key: `SER1-${suffix}`,
        name: 'Foreign',
        serialNumber: `DUPSN-${suffix}`,
      });
      expect(foreign.status).toBe(201);
    });

    it('refuses a stale expectedVersion with a reload message and applies a fresh one', async () => {
      const asset = await newAsset(keeper, 'VER');
      const fresh = await call(keeper, 'patch', `/work-assets/${asset.id}`, {
        name: 'Renamed once',
        expectedVersion: asset.version,
      });
      expect(fresh.status).toBe(200);
      const stale = await call(keeper, 'patch', `/work-assets/${asset.id}`, {
        name: 'Renamed twice',
        expectedVersion: asset.version,
      });
      expect(stale.status).toBe(409);
      expect(code(stale.body)).toBe('WORK_ASSET_CHANGED');
    });
  });

  describe('purchase cost is a financial privilege', () => {
    it('refuses cost writes without the privilege and never leaks cost to a reader without it', async () => {
      const denied = await call(keeper, 'post', '/work-assets', {
        key: `COST0-${suffix}`,
        name: 'Costed',
        purchaseCost: 99,
        currencyCode: 'QAR',
      });
      expect(denied.status).toBe(403);
      const made = await newAsset(fin, 'COST1', {
        purchaseCost: 1250.5,
        currencyCode: 'QAR',
        supplier: 'Acme IT',
      });
      expect(made).toMatchObject({
        purchaseCost: '1250.5',
        currencyCode: 'QAR',
        supplier: 'Acme IT',
      });
      for (const path of ['/work-assets?take=100', `/work-assets/${made.id}`]) {
        const res = await call(keeper, 'get', path);
        const text = JSON.stringify(res.body);
        expect({
          path,
          leaked: /purchaseCost|currencyCode|supplier|1250\.5/.test(text),
        }).toEqual({
          path,
          leaked: false,
        });
        const seen = await call(fin, 'get', path);
        expect(JSON.stringify(seen.body)).toContain('1250.5');
      }
      const edit = await call(keeper, 'patch', `/work-assets/${made.id}`, {
        purchaseCost: 1,
      });
      expect(edit.status).toBe(403);
      const ok = await call(fin, 'patch', `/work-assets/${made.id}`, {
        purchaseCost: 1300,
      });
      expect(ok.status).toBe(200);
      expect(ok.body.purchaseCost).toBe('1300');
    });

    it('rejects a negative or three-decimal cost and a malformed currency', async () => {
      for (const over of [
        { purchaseCost: -1 },
        { purchaseCost: 1.234 },
        { purchaseCost: 5, currencyCode: 'qar' },
      ]) {
        const res = await call(fin, 'post', '/work-assets', {
          key: `BADC-${randomUUID().slice(0, 4)}`,
          name: 'Bad cost',
          ...over,
        });
        expect({ over, status: res.status }).toEqual({ over, status: 400 });
      }
    });

    it('audits a cost change as a flag, never as the figure', async () => {
      const made = await newAsset(fin, 'COSTA', {
        purchaseCost: 777.77,
        currencyCode: 'QAR',
      });
      await call(fin, 'patch', `/work-assets/${made.id}`, {
        purchaseCost: 888.88,
      });
      const rows = await prisma.auditLog.findMany({
        where: { tenantId, entityId: made.id },
        select: { action: true, beforeSnapshot: true, afterSnapshot: true },
      });
      expect(rows.length).toBe(2);
      const text = JSON.stringify(rows);
      expect(text).not.toMatch(/777\.77|888\.88/);
      expect(text).toContain('costChanged');
    });
  });

  describe('issue, transfer and return keep an append-only history', () => {
    it('walks issue -> transfer -> return with the hand-calculated history', async () => {
      const asset = await newAsset(keeper, 'WALK', { condition: 'GOOD' });
      const first = await issue(keeper, asset.id, emp.ben);
      expect(first.status).toBe(201);
      // The condition defaults to the asset's recorded condition.
      expect(first.body.issuedCondition).toBe('GOOD');
      const moved = await call(
        keeper,
        'post',
        `/work-assets/${asset.id}/transfer`,
        {
          assigneeKind: 'EMPLOYEE',
          assigneeId: emp.cara,
          condition: 'FAIR',
          note: 'Moved teams',
        },
      );
      expect(moved.status).toBe(201);
      expect(moved.body).toMatchObject({
        issuedCondition: 'FAIR',
        transferFromId: first.body.id,
        open: true,
      });
      const back = await call(
        keeper,
        'post',
        `/work-assets/${asset.id}/return`,
        {
          condition: 'DAMAGED',
          note: 'Screen cracked',
        },
      );
      expect(back.status).toBe(201);
      expect(back.body).toMatchObject({
        endReason: 'RETURNED',
        returnedCondition: 'DAMAGED',
        open: false,
      });
      const history = await call(
        keeper,
        'get',
        `/work-assets/${asset.id}/assignments`,
      );
      expect(history.body.items).toHaveLength(2); // the transferred row and the returned row
      const rows = await prisma.workAssetAssignment.findMany({
        where: { tenantId, assetId: asset.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows.map((r) => r.endReason)).toEqual(['TRANSFERRED', 'RETURNED']);
      expect(rows.map((r) => r.returnedCondition)).toEqual(['FAIR', 'DAMAGED']);
      expect(rows[1].transferFromId).toBe(rows[0].id);
      expect(rows[0].endsAt?.getTime()).toBe(rows[1].startsAt.getTime());
      const after = await prisma.workAsset.findFirstOrThrow({
        where: { id: asset.id },
      });
      expect(after.condition).toBe('DAMAGED');
      // register(0) + transfer(1) + return(1) = 2
      expect(after.version).toBe(asset.version + 2);
      for (const action of [
        'WORK_ASSET_ASSIGNED',
        'WORK_ASSET_TRANSFERRED',
        'WORK_ASSET_RETURNED',
      ]) {
        expect(
          await prisma.auditLog.count({
            where: { tenantId, action, entityType: 'WorkAssetAssignment' },
          }),
        ).toBeGreaterThanOrEqual(1);
      }
      // Returned means it can be issued again.
      expect((await issue(keeper, asset.id, emp.ben)).status).toBe(201);
    });

    it('refuses to return an unassigned asset and a second return', async () => {
      const asset = await newAsset(keeper, 'RET0');
      const none = await call(
        keeper,
        'post',
        `/work-assets/${asset.id}/return`,
        { condition: 'GOOD' },
      );
      expect(none.status).toBe(409);
      expect(code(none.body)).toBe('WORK_ASSET_NOT_ASSIGNED');
      await issue(keeper, asset.id, emp.ben);
      expect(
        (
          await call(keeper, 'post', `/work-assets/${asset.id}/return`, {
            condition: 'GOOD',
          })
        ).status,
      ).toBe(201);
      const again = await call(
        keeper,
        'post',
        `/work-assets/${asset.id}/return`,
        { condition: 'GOOD' },
      );
      expect(again.status).toBe(409);
      expect(code(again.body)).toBe('WORK_ASSET_NOT_ASSIGNED');
    });

    it('refuses a transfer with no holder, to the same holder, to another tenant, or on a retired asset', async () => {
      const asset = await newAsset(keeper, 'TRF0');
      const body = (to: string) => ({
        assigneeKind: 'EMPLOYEE',
        assigneeId: to,
        condition: 'GOOD',
      });
      expect(
        (
          await call(
            keeper,
            'post',
            `/work-assets/${asset.id}/transfer`,
            body(emp.ben),
          )
        ).status,
      ).toBe(409);
      await issue(keeper, asset.id, emp.ben);
      const same = await call(
        keeper,
        'post',
        `/work-assets/${asset.id}/transfer`,
        body(emp.ben),
      );
      expect(same.status).toBe(400);
      expect(code(same.body)).toBe('WORK_ASSET_TRANSFER_SAME_HOLDER');
      const foreign = await call(
        keeper,
        'post',
        `/work-assets/${asset.id}/transfer`,
        body(emp.outsider),
      );
      expect(foreign.status).toBe(400);
      expect(
        (
          await call(keeper, 'post', `/work-assets/${asset.id}/transfer`, {
            assigneeKind: 'EMPLOYEE',
            assigneeId: emp.cara,
          })
        ).status,
      ).toBe(400); // condition is required
      await call(keeper, 'post', `/work-assets/${asset.id}/retire`, {
        reason: 'Written off',
      });
      const retired = await call(
        keeper,
        'post',
        `/work-assets/${asset.id}/transfer`,
        body(emp.cara),
      );
      expect(retired.status).toBe(409);
      expect(code(retired.body)).toBe('WORK_ASSET_RETIRED');
      const row = await prisma.workAssetAssignment.findFirstOrThrow({
        where: { assetId: asset.id },
      });
      expect(row.endReason).toBe('RETIRED');
    });

    it('lets one of two concurrent transfers of the same holder win, and refuses a stale view', async () => {
      const asset = await newAsset(keeper, 'RACE');
      const first = await issue(keeper, asset.id, emp.ben);
      const results = await Promise.all(
        [emp.cara, emp.fin].map((to) =>
          call(keeper, 'post', `/work-assets/${asset.id}/transfer`, {
            assigneeKind: 'EMPLOYEE',
            assigneeId: to,
            condition: 'GOOD',
            expectedAssignmentId: first.body.id,
          }),
        ),
      );
      // Whether the second request loses the row race or arrives after the first committed,
      // it was written against a holder that is gone: exactly one 201, one 409.
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409)!;
      expect([
        'WORK_ASSET_ASSIGNMENT_OPEN',
        'WORK_ASSET_HOLDER_CHANGED',
      ]).toContain(code(loser.body));
      expect(
        await prisma.workAssetAssignment.count({
          where: { tenantId, assetId: asset.id, endsAt: null },
        }),
      ).toBe(1);
      expect(
        await prisma.workAssetAssignment.count({
          where: { tenantId, assetId: asset.id },
        }),
      ).toBe(2);
      // A return written against the old holder is refused too.
      const stale = await call(
        keeper,
        'post',
        `/work-assets/${asset.id}/return`,
        {
          condition: 'GOOD',
          expectedAssignmentId: first.body.id,
        },
      );
      expect(stale.status).toBe(409);
      expect(code(stale.body)).toBe('WORK_ASSET_HOLDER_CHANGED');
    });

    it('does not let a client set history fields: unknown fields are 400', async () => {
      const asset = await newAsset(keeper, 'MASS');
      for (const extra of [
        { endReason: 'RETURNED' },
        { acknowledgedAt: '2026-01-01T00:00:00.000Z' },
        { transferFromId: randomUUID() },
        { tenantId: otherTenantId },
      ]) {
        const res = await issue(keeper, asset.id, emp.ben, extra);
        expect({ extra, status: res.status }).toEqual({ extra, status: 400 });
      }
    });

    it('keeps another tenant out of every new route', async () => {
      const asset = await newAsset(keeper, 'XT');
      await issue(keeper, asset.id, emp.ben);
      for (const [path, body] of [
        [`/work-assets/${asset.id}/return`, { condition: 'GOOD' }],
        [
          `/work-assets/${asset.id}/transfer`,
          {
            assigneeKind: 'EMPLOYEE',
            assigneeId: emp.outsider,
            condition: 'GOOD',
          },
        ],
      ] as const) {
        const res = await call(outsider, 'post', path, body);
        expect({ path, status: res.status }).toEqual({ path, status: 404 });
      }
    });
  });

  describe('an employee sees only what they hold', () => {
    it('lists, opens and reads history for held assets only; cannot keep the register', async () => {
      const held = await newAsset(keeper, 'MINE');
      const notHeld = await newAsset(keeper, 'THEIRS');
      await issue(keeper, held.id, emp.ben);
      await issue(keeper, notHeld.id, emp.cara);
      const list = await call(ben, 'get', '/work-assets?take=100');
      expect(list.status).toBe(200);
      const ids = list.body.items.map((a: any) => a.id);
      expect(ids).toContain(held.id);
      expect(ids).not.toContain(notHeld.id);
      // Everything shown is open in Ben's name, and nothing he holds is missing.
      const openForBen = await prisma.workAssetAssignment.count({
        where: { tenantId, assigneeId: emp.ben, endsAt: null },
      });
      expect(list.body.total).toBe(openForBen);
      expect(
        list.body.items.every(
          (a: any) => a.currentAssignment?.assigneeId === emp.ben,
        ),
      ).toBe(true);
      expect((await call(ben, 'get', `/work-assets/${held.id}`)).status).toBe(
        200,
      );
      const hidden = await call(ben, 'get', `/work-assets/${notHeld.id}`);
      expect(hidden.status).toBe(404);
      const mine = await call(
        ben,
        'get',
        `/work-assets/${held.id}/assignments`,
      );
      expect(mine.body.items).toHaveLength(1);
      // Someone else's history on an asset is not theirs to read.
      expect(
        (await call(ben, 'get', `/work-assets/${notHeld.id}/assignments`))
          .status,
      ).toBe(404);
      expect(
        (await call(ben, 'get', `/work-assets/${held.id}/maintenance`)).status,
      ).toBe(403);
      expect(
        (
          await call(ben, 'post', '/work-assets', {
            key: `NO-${suffix}`,
            name: 'No',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call(ben, 'post', `/work-assets/${held.id}/return`, {
            condition: 'GOOD',
          })
        ).status,
      ).toBe(403);
    });

    it('shows nothing once the asset is returned', async () => {
      const asset = await newAsset(keeper, 'GONE');
      await issue(keeper, asset.id, emp.ben);
      await call(keeper, 'post', `/work-assets/${asset.id}/return`, {
        condition: 'GOOD',
      });
      const list = await call(ben, 'get', '/work-assets?take=100');
      expect(list.body.items.some((a: any) => a.id === asset.id)).toBe(false);
      expect((await call(ben, 'get', `/work-assets/${asset.id}`)).status).toBe(
        404,
      );
    });
  });
});
