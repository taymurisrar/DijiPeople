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
 * DP-MASTER WP-13.S4: the service catalogue, request types with forms, and request submission. Real
 * database, real guards, real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: service-catalog.manage), amy and bob (employees), outsider
 * (another tenant's HR).
 */
describeWithDatabase()('Service catalogue (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let hana: HttpActor;
  let amy: HttpActor;
  let bob: HttpActor;
  let outsider: HttpActor;
  let slaId: string;
  let workflowId: string;
  let otherSlaId: string;
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;

  const call = (
    actor: HttpActor | null,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/service-catalog${path}`)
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
    forTenant: string,
    manage: boolean,
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys: [
        'service-catalog.read',
        'service-catalog.request',
        ...(manage ? ['service-catalog.manage'] : []),
      ],
      level: S.SELF,
      privileges: [P.READ],
    });
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    const grants: Array<[SecurityPrivilege, SecurityAccessLevel]> = [
      [P.READ, S.SELF],
      [P.CREATE, S.SELF],
      ...(manage
        ? ([[P.MANAGE, S.ORGANIZATION]] as Array<
            [SecurityPrivilege, SecurityAccessLevel]
          >)
        : []),
    ];
    await prisma.rolePrivilege.createMany({
      data: grants.map(([privilege, accessLevel]) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey: ENTITY_KEYS.SERVICE_CATALOG,
        privilege,
        accessLevel,
      })),
    });
    return made.actor;
  };

  type Row = { id: string; [key: string]: any };
  const FORM = [
    {
      key: 'reason',
      label: 'Reason',
      type: 'TEXT',
      required: true,
      maxLength: 20,
    },
    { key: 'amount', label: 'Amount', type: 'NUMBER', required: false },
    { key: 'when', label: 'When', type: 'DATE', required: false },
    {
      key: 'kind',
      label: 'Kind',
      type: 'SELECT',
      required: true,
      options: ['Laptop', 'Phone'],
    },
    { key: 'agree', label: 'Agree', type: 'CHECKBOX', required: true },
  ];
  const uniq = (p: string) => `${p} ${randomUUID().slice(0, 6)}`;
  const newItem = async (extra: object = {}) =>
    (
      await call(hana, 'post', '/items', {
        name: uniq('Equipment'),
        description: 'Things to ask for.',
        ...extra,
      })
    ).body as Row;
  const typeOf = async (item: Row, name: string) => {
    const rows = (await call(hana, 'get', '/manage/items')).body
      .items as Array<Row>;
    return (rows.find((r) => r.id === item.id)?.types as Row[]).find(
      (t) => t.name === name,
    ) as Row;
  };
  const makeType = async (extra: object = {}, itemExtra: object = {}) => {
    const item = await newItem(itemExtra);
    const name = uniq('Laptop request');
    const res = await call(hana, 'post', `/items/${item.id}/types`, {
      name,
      formFields: FORM,
      ...extra,
    });
    expect(res.status).toBe(201);
    return { item, type: await typeOf(item, name), name };
  };
  const answers = (extra: object = {}) => ({
    reason: 'New hire',
    kind: 'Laptop',
    agree: true,
    ...extra,
  });
  const visibleIds = async (actor: HttpActor, q = '') =>
    ((await call(actor, 'get', `/items${q}`)).body.items as Row[]).map(
      (i) => i.id,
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
    fixtures = new DbFixtures(prisma, 'svc');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('svc');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    hana = await mk('hana', unit, tenantId, true);
    amy = await mk('amy', unit, tenantId, false);
    bob = await mk('bob', unit, tenantId, false);
    slaId = (
      await prisma.slaPolicy.create({
        data: { tenantId, moduleKey: 'service-catalog', name: `SLA ${suffix}` },
        select: { id: true },
      })
    ).id;
    workflowId = (
      await prisma.workflow.create({
        data: {
          tenantId,
          scopeKey: 'tenant',
          name: `Workflow ${suffix}`,
          eventCode: 'announcement.published',
        },
        select: { id: true },
      })
    ).id;
    const other = await fixtures.createTenant('svcx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    otherSlaId = (
      await prisma.slaPolicy.create({
        data: {
          tenantId: other.id,
          moduleKey: 'service-catalog',
          name: `SLA ${suffix}`,
        },
        select: { id: true },
      })
    ).id;
    outsider = await mk('outsider', unitX, other.id, true);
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
      // WP-13.S5: a submitted request now carries its case, which must go first.
      await attempt('cases', () =>
        prisma.serviceCase.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('requests', () =>
        prisma.serviceRequest.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('types', () =>
        prisma.serviceRequestType.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('items', () =>
        prisma.serviceCatalogItem.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('workflows', () =>
        prisma.workflow.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('sla policies', () =>
        prisma.slaPolicy.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    if (failures.length) {
      throw new Error(`Cleanup failed:\n${failures.join('\n')}`);
    }
  });

  it('1. HR builds an item and a request type with a form, an SLA policy and a workflow, and people read the form', async () => {
    const { item, type } = await makeType({ slaPolicyId: slaId, workflowId });
    expect(type).toMatchObject({
      isActive: true,
      revision: 1,
      slaPolicyId: slaId,
      workflowId,
    });
    expect(type.formFields).toHaveLength(5);
    expect(await visibleIds(amy)).toContain(item.id);
    const form = await call(amy, 'get', `/types/${type.id}`);
    expect(form.status).toBe(200);
    expect((form.body.formFields as Row[]).map((f) => String(f.key))).toEqual([
      'reason',
      'amount',
      'when',
      'kind',
      'agree',
    ]);
    expect(form.body).not.toHaveProperty('slaPolicyId');
    const listed = (await call(amy, 'get', '/items')).body.items.find(
      (i: Row) => i.id === item.id,
    );
    expect(listed.types[0]).not.toHaveProperty('formFields');
    expect(listed).not.toHaveProperty('isVisible');
    expect(
      await prisma.auditLog.count({
        where: { entityId: type.id, action: 'SERVICE_REQUEST_TYPE_CREATED' },
      }),
    ).toBe(1);
  });

  it('2. a hidden item is not listed, not fetched, not found by search and not requestable, even by HR in the catalogue view', async () => {
    const hiddenName = uniq('Secret payroll queries');
    const { item, type } = await makeType(
      {},
      {
        name: hiddenName,
        description: 'Confidential salary letter',
        isVisible: false,
      },
    );
    for (const actor of [amy, hana]) {
      expect(await visibleIds(actor)).not.toContain(item.id);
      expect(await visibleIds(actor, '?q=Secret')).not.toContain(item.id);
      expect(await visibleIds(actor, '?q=salary')).not.toContain(item.id);
      expect(
        await visibleIds(actor, `?q=${encodeURIComponent(type.name)}`),
      ).not.toContain(item.id);
    }
    expect((await call(amy, 'get', `/items/${item.id}`)).status).toBe(404);
    expect((await call(amy, 'get', `/types/${type.id}`)).status).toBe(404);
    const submit = await call(amy, 'post', '/requests', {
      typeId: type.id,
      answers: answers(),
    });
    expect(submit.status).toBe(404);
    expect(code(submit.body)).toBe('SERVICE_CATALOG_NOT_FOUND');
    expect(
      await prisma.serviceRequest.count({ where: { typeId: type.id } }),
    ).toBe(0);
    const manage = (await call(hana, 'get', '/manage/items')).body
      .items as Row[];
    expect(manage.find((i) => i.id === item.id)).toMatchObject({
      isVisible: false,
    });
    await call(hana, 'patch', `/items/${item.id}`, { isVisible: true });
    expect(await visibleIds(amy, '?q=Secret')).toContain(item.id);
  });

  it('3. search matches the item or its request types, and retired types are neither listed nor requestable', async () => {
    const { item, type } = await makeType(
      {},
      { name: uniq('Travel desk'), description: 'Flights and hotels' },
    );
    expect(await visibleIds(amy, '?q=flights')).toContain(item.id);
    expect(
      await visibleIds(amy, `?q=${encodeURIComponent(type.name.slice(0, 8))}`),
    ).toContain(item.id);
    expect(await visibleIds(amy, '?q=zzzznothing')).not.toContain(item.id);
    const retire = await call(hana, 'patch', `/types/${type.id}`, {
      isActive: false,
    });
    expect(retire.status).toBe(200);
    expect(await visibleIds(amy)).not.toContain(item.id);
    expect((await call(amy, 'get', `/types/${type.id}`)).status).toBe(404);
    expect(
      (
        await call(amy, 'post', '/requests', {
          typeId: type.id,
          answers: answers(),
        })
      ).status,
    ).toBe(404);
  });

  it("4. a request is the caller's own, validated against the form, with the form and answers copied in", async () => {
    const { type } = await makeType({ slaPolicyId: slaId, workflowId });
    const res = await call(amy, 'post', '/requests', {
      typeId: type.id,
      answers: answers({ amount: 12.5, when: '2026-05-01' }),
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'SUBMITTED',
      typeName: type.name,
      typeRevision: 1,
    });
    expect(res.body.answers).toEqual({
      reason: 'New hire',
      amount: 12.5,
      when: '2026-05-01',
      kind: 'Laptop',
      agree: true,
    });
    const row = await prisma.serviceRequest.findFirstOrThrow({
      where: { id: res.body.id },
    });
    expect(row).toMatchObject({
      requesterUserId: amy.id,
      tenantId,
      slaPolicyId: slaId,
      workflowId,
      typeRevision: 1,
    });
    expect((row.formSnapshot as Row[]).map((f) => String(f.key))).toEqual([
      'reason',
      'amount',
      'when',
      'kind',
      'agree',
    ]);
    expect(
      await prisma.auditLog.count({
        where: {
          entityId: row.id,
          action: 'SERVICE_REQUEST_SUBMITTED',
          actorUserId: amy.id,
        },
      }),
    ).toBe(1);
    const mine = (await call(amy, 'get', '/requests/mine')).body.items as Row[];
    expect(mine.map((r) => r.id)).toContain(row.id);
    expect(
      ((await call(bob, 'get', '/requests/mine')).body.items as Row[]).map(
        (r) => r.id,
      ),
    ).not.toContain(row.id);
    expect((await call(bob, 'get', `/requests/mine/${row.id}`)).status).toBe(
      404,
    );
    const seen = await call(hana, 'get', `/manage/requests/${row.id}`);
    expect(seen.status).toBe(200);
    expect(seen.body.requesterName).toMatch(/amy/i);
    expect(
      ((await call(hana, 'get', '/manage/requests')).body.items as Row[]).map(
        (r) => r.id,
      ),
    ).toContain(row.id);
    expect((await call(amy, 'get', `/manage/requests/${row.id}`)).status).toBe(
      403,
    );
  });

  it('5. refuses answers that do not fit the form, naming each, and writes nothing', async () => {
    const { type } = await makeType();
    const bad: Array<[object, string]> = [
      [{}, 'reason'],
      [answers({ reason: '' }), 'reason'],
      [answers({ reason: 'this is far too long for the limit' }), 'reason'],
      [answers({ amount: 'twelve' }), 'amount'],
      [answers({ when: '2026-13-40' }), 'when'],
      [answers({ kind: 'Tablet' }), 'kind'],
      [answers({ agree: false }), 'agree'],
      [answers({ nope: 1 }), 'nope'],
    ];
    for (const [body, field] of bad) {
      const res = await call(amy, 'post', '/requests', {
        typeId: type.id,
        answers: body,
      });
      expect(res.status).toBe(400);
      expect(code(res.body)).toBe('SERVICE_REQUEST_ANSWERS_INVALID');
      expect(
        (res.body.fieldErrors as Array<{ field: string }>).map((f) => f.field),
      ).toContain(field);
    }
    expect(
      await prisma.serviceRequest.count({ where: { typeId: type.id } }),
    ).toBe(0);
  });

  it('6. never takes a requester, a tenant or a status from the request', async () => {
    const { type } = await makeType();
    for (const extra of [
      { requesterUserId: bob.id },
      { tenantId: otherTenantId },
      { status: 'CANCELLED' },
      { id: randomUUID() },
    ]) {
      const res = await call(amy, 'post', '/requests', {
        typeId: type.id,
        answers: answers(),
        ...extra,
      });
      expect(res.status).toBe(400);
    }
    expect(
      await prisma.serviceRequest.count({ where: { typeId: type.id } }),
    ).toBe(0);
    const ok = await call(amy, 'post', '/requests', {
      typeId: type.id,
      answers: answers(),
    });
    expect(ok.status).toBe(201);
    expect(
      (
        await prisma.serviceRequest.findFirstOrThrow({
          where: { id: ok.body.id },
        })
      ).requesterUserId,
    ).toBe(amy.id);
  });

  it('7. a request keeps the form it was answered against when the type is edited, and later requests use the new form', async () => {
    const { item, type } = await makeType();
    const first = await call(amy, 'post', '/requests', {
      typeId: type.id,
      answers: answers(),
    });
    const edited = await call(hana, 'patch', `/types/${type.id}`, {
      formFields: [
        { key: 'reason', label: 'Why', type: 'TEXT', required: true },
      ],
    });
    expect(edited.status).toBe(200);
    const after = await typeOf(item, type.name);
    expect(after.revision).toBe(2);
    const old = await call(amy, 'get', `/requests/mine/${first.body.id}`);
    expect(old.body.typeRevision).toBe(1);
    expect((old.body.formSnapshot as Row[]).map((f) => String(f.key))).toEqual([
      'reason',
      'amount',
      'when',
      'kind',
      'agree',
    ]);
    const stale = await call(amy, 'post', '/requests', {
      typeId: type.id,
      answers: answers(),
    });
    expect(stale.status).toBe(400);
    const next = await call(amy, 'post', '/requests', {
      typeId: type.id,
      answers: { reason: 'Because' },
    });
    expect(next.status).toBe(201);
    expect(next.body.typeRevision).toBe(2);
    expect(
      await prisma.auditLog.count({
        where: { entityId: type.id, action: 'SERVICE_REQUEST_TYPE_UPDATED' },
      }),
    ).toBe(1);
  });

  it('8. cancels only your own submitted request, once', async () => {
    const { type } = await makeType();
    const made = await call(amy, 'post', '/requests', {
      typeId: type.id,
      answers: answers(),
    });
    expect(
      (await call(bob, 'post', `/requests/mine/${made.body.id}/cancel`, {}))
        .status,
    ).toBe(404);
    expect(
      (await call(hana, 'post', `/requests/mine/${made.body.id}/cancel`, {}))
        .status,
    ).toBe(404);
    const done = await call(
      amy,
      'post',
      `/requests/mine/${made.body.id}/cancel`,
      {},
    );
    expect(done.status).toBe(201);
    expect(done.body.status).toBe('CANCELLED');
    const again = await call(
      amy,
      'post',
      `/requests/mine/${made.body.id}/cancel`,
      {},
    );
    expect(again.status).toBe(409);
    expect(code(again.body)).toBe('SERVICE_REQUEST_STATE_CONFLICT');
    expect(
      await prisma.auditLog.count({
        where: { entityId: made.body.id, action: 'SERVICE_REQUEST_CANCELLED' },
      }),
    ).toBe(1);
    const concurrent = await call(amy, 'post', '/requests', {
      typeId: type.id,
      answers: answers(),
    });
    const both = await Promise.all([
      call(amy, 'post', `/requests/mine/${concurrent.body.id}/cancel`, {}),
      call(amy, 'post', `/requests/mine/${concurrent.body.id}/cancel`, {}),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('9. keeps catalogue management to service-catalog.manage', async () => {
    const { item, type } = await makeType();
    for (const actor of [amy, bob]) {
      expect((await call(actor, 'get', '/manage/items')).status).toBe(403);
      expect((await call(actor, 'get', '/manage/options')).status).toBe(403);
      expect((await call(actor, 'get', '/manage/requests')).status).toBe(403);
      expect(
        (await call(actor, 'post', '/items', { name: uniq('Mine') })).status,
      ).toBe(403);
      expect(
        (await call(actor, 'patch', `/items/${item.id}`, { isVisible: false }))
          .status,
      ).toBe(403);
      expect(
        (
          await call(actor, 'post', `/items/${item.id}/types`, {
            name: uniq('T'),
            formFields: [],
          })
        ).status,
      ).toBe(403);
      expect(
        (await call(actor, 'patch', `/types/${type.id}`, { isActive: false }))
          .status,
      ).toBe(403);
    }
    expect((await call(null, 'get', '/items')).status).toBe(401);
    expect(
      (await call(null, 'post', '/requests', { typeId: type.id, answers: {} }))
        .status,
    ).toBe(401);
  });

  it('10. keeps tenants apart', async () => {
    const { item, type } = await makeType();
    const made = await call(amy, 'post', '/requests', {
      typeId: type.id,
      answers: answers(),
    });
    expect(await visibleIds(outsider)).not.toContain(item.id);
    expect(
      ((await call(outsider, 'get', '/manage/items')).body.items as Row[]).map(
        (i) => i.id,
      ),
    ).not.toContain(item.id);
    expect((await call(outsider, 'get', `/items/${item.id}`)).status).toBe(404);
    expect((await call(outsider, 'get', `/types/${type.id}`)).status).toBe(404);
    expect(
      (
        await call(outsider, 'post', '/requests', {
          typeId: type.id,
          answers: answers(),
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(outsider, 'get', `/manage/requests/${made.body.id}`)).status,
    ).toBe(404);
    expect(
      (
        (await call(outsider, 'get', '/manage/requests')).body.items as Row[]
      ).map((r) => r.id),
    ).not.toContain(made.body.id);
    expect(
      (await call(outsider, 'patch', `/items/${item.id}`, { isVisible: false }))
        .status,
    ).toBe(404);
    expect(
      (await call(outsider, 'patch', `/types/${type.id}`, { isActive: false }))
        .status,
    ).toBe(404);
    expect(
      (
        await call(outsider, 'post', `/items/${item.id}/types`, {
          name: uniq('T'),
          formFields: [],
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(
          outsider,
          'post',
          `/requests/mine/${made.body.id}/cancel`,
          {},
        )
      ).status,
    ).toBe(404);
  });

  it('11. checks that the SLA policy and workflow belong to the tenant, and lets them be cleared', async () => {
    const item = await newItem();
    const foreign = await call(hana, 'post', `/items/${item.id}/types`, {
      name: uniq('T'),
      formFields: [],
      slaPolicyId: otherSlaId,
    });
    expect(foreign.status).toBe(400);
    expect(code(foreign.body)).toBe('SERVICE_CATALOG_LINK_INVALID');
    const missing = await call(hana, 'post', `/items/${item.id}/types`, {
      name: uniq('T'),
      formFields: [],
      workflowId: randomUUID(),
    });
    expect(missing.status).toBe(400);
    const { type } = await makeType({ slaPolicyId: slaId });
    const swap = await call(hana, 'patch', `/types/${type.id}`, {
      slaPolicyId: otherSlaId,
    });
    expect(swap.status).toBe(400);
    expect(
      (
        await prisma.serviceRequestType.findFirstOrThrow({
          where: { id: type.id },
        })
      ).slaPolicyId,
    ).toBe(slaId);
    const cleared = await call(hana, 'patch', `/types/${type.id}`, {
      slaPolicyId: null,
    });
    expect(cleared.status).toBe(200);
    expect(
      (
        await prisma.serviceRequestType.findFirstOrThrow({
          where: { id: type.id },
        })
      ).slaPolicyId,
    ).toBeNull();
    const options = await call(hana, 'get', '/manage/options');
    expect((options.body.slaPolicies as Row[]).map((p) => p.id)).toEqual([
      slaId,
    ]);
  });

  it('12. refuses a form definition that cannot work', async () => {
    const item = await newItem();
    const base = { key: 'a', label: 'A', type: 'TEXT', required: false };
    const bad: object[][] = [
      [{ ...base, key: 'Bad Key' }],
      [base, base],
      [{ ...base, label: ' ' }],
      [{ ...base, type: 'SELECT' }],
      [{ ...base, type: 'SELECT', options: ['x', 'x'] }],
      [{ ...base, options: ['x'] }],
      [{ ...base, type: 'NUMBER', maxLength: 5 }],
    ];
    for (const formFields of bad) {
      const res = await call(hana, 'post', `/items/${item.id}/types`, {
        name: uniq('T'),
        formFields,
      });
      expect([400]).toContain(res.status);
      expect([
        undefined,
        'VALIDATION_FAILED',
        'SERVICE_CATALOG_FORM_INVALID',
      ]).toContain(code(res.body));
    }
    const many = Array.from({ length: 31 }, (_, i) => ({
      key: `f${i}`,
      label: 'F',
      type: 'TEXT',
      required: false,
    }));
    expect(
      (
        await call(hana, 'post', `/items/${item.id}/types`, {
          name: uniq('T'),
          formFields: many,
        })
      ).status,
    ).toBe(400);
    const types = await prisma.serviceRequestType.count({
      where: { catalogItemId: item.id },
    });
    expect(types).toBe(0);
  });

  it('13. keeps names unique within the tenant, ignoring case, and audits item changes', async () => {
    const item = await newItem({ name: uniq('Unique Name') });
    const clash = await call(hana, 'post', '/items', {
      name: String(item.name).toUpperCase(),
    });
    expect(clash.status).toBe(409);
    expect(code(clash.body)).toBe('SERVICE_CATALOG_NAME_TAKEN');
    const other = await newItem();
    const rename = await call(hana, 'patch', `/items/${other.id}`, {
      name: String(item.name).toLowerCase(),
    });
    expect(rename.status).toBe(409);
    const ok = await call(hana, 'patch', `/items/${other.id}`, {
      name: uniq('Renamed'),
      isVisible: false,
    });
    expect(ok.status).toBe(200);
    expect(
      await prisma.auditLog.count({
        where: { entityId: other.id, action: 'SERVICE_CATALOG_ITEM_UPDATED' },
      }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { entityId: item.id, action: 'SERVICE_CATALOG_ITEM_CREATED' },
      }),
    ).toBe(1);
  });
});
