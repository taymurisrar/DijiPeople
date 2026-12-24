/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- supertest response bodies are untyped JSON */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-13.S5: service cases. Real database, real guards, real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: manage and handle), hank (handler, member of the default
 * queue), ivy (holds handle but is in no queue), amy and bob (employees), outsider (another tenant's HR).
 */
describeWithDatabase()('Service cases (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let notifications: NotificationsService;
  let tenantId: string;
  let otherTenantId: string;
  let hana: HttpActor;
  let hank: HttpActor;
  let ivy: HttpActor;
  let amy: HttpActor;
  let bob: HttpActor;
  let outsider: HttpActor;
  let queueA: string;
  let queueB: string;
  let slaPolicyId: string;
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;

  type Row = { id: string; [key: string]: any };
  const http = (
    actor: HttpActor | null,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    base: string,
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`${base}${path}`)
      .set('X-DijiPeople-App', 'web');
    const authed = actor
      ? req.set('Authorization', `Bearer ${actor.token}`)
      : req;
    return body ? authed.send(body) : authed;
  };
  const cases = (
    actor: HttpActor | null,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
  ) => http(actor, method, '/service-cases', path, body);
  const catalog = (
    actor: HttpActor | null,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
  ) => http(actor, method, '/service-catalog', path, body);
  const code = (body: Record<string, unknown>) =>
    (body.code ?? body.errorCode) as string | undefined;

  const mk = async (
    label: string,
    unit: string,
    forTenant: string,
    level: 'employee' | 'handler' | 'manager',
  ) => {
    const keys = [
      'service-catalog.read',
      'service-catalog.request',
      'service-cases.read',
      'service-cases.respond',
      ...(level !== 'employee' ? ['service-cases.handle'] : []),
      ...(level === 'manager'
        ? ['service-cases.manage', 'service-catalog.manage']
        : []),
    ];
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
    const grants: Array<[string, SecurityPrivilege, SecurityAccessLevel]> = [
      [ENTITY_KEYS.SERVICE_CATALOG, P.READ, S.SELF],
      [ENTITY_KEYS.SERVICE_CATALOG, P.CREATE, S.SELF],
      [ENTITY_KEYS.SERVICE_CASES, P.READ, S.SELF],
      [ENTITY_KEYS.SERVICE_CASES, P.CREATE, S.SELF],
      ...(level !== 'employee'
        ? ([[ENTITY_KEYS.SERVICE_CASES, P.WRITE, S.ORGANIZATION]] as Array<
            [string, SecurityPrivilege, SecurityAccessLevel]
          >)
        : []),
      ...(level === 'manager'
        ? ([
            [ENTITY_KEYS.SERVICE_CASES, P.MANAGE, S.ORGANIZATION],
            [ENTITY_KEYS.SERVICE_CATALOG, P.MANAGE, S.ORGANIZATION],
          ] as Array<[string, SecurityPrivilege, SecurityAccessLevel]>)
        : []),
    ];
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

  const uniq = (p: string) => `${p} ${randomUUID().slice(0, 6)}`;
  const FORM = [
    {
      key: 'reason',
      label: 'Reason',
      type: 'TEXT',
      required: true,
      maxLength: 50,
    },
  ];
  const makeType = async (extra: object = {}) => {
    const item = (
      await catalog(hana, 'post', '/items', {
        name: uniq('Help'),
        description: 'Ask for help.',
      })
    ).body as Row;
    const name = uniq('Request');
    const res = await catalog(hana, 'post', `/items/${item.id}/types`, {
      name,
      formFields: FORM,
      ...extra,
    });
    expect(res.status).toBe(201);
    const rows = (await catalog(hana, 'get', '/manage/items')).body
      .items as Row[];
    return (rows.find((r) => r.id === item.id)?.types as Row[]).find(
      (t) => t.name === name,
    ) as Row;
  };
  const submit = async (actor: HttpActor, typeId: string) => {
    const res = await catalog(actor, 'post', '/requests', {
      typeId,
      answers: { reason: 'Please help' },
    });
    expect(res.status).toBe(201);
    return res.body.serviceCase as {
      id: string;
      caseNumber: number;
      status: string;
    };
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
    await app.init();
    await app.listen(0);
    prisma = app.get(PrismaService);
    notifications = app.get(NotificationsService);
    fixtures = new DbFixtures(prisma, 'scs');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('scs');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    hana = await mk('hana', unit, tenantId, 'manager');
    hank = await mk('hank', unit, tenantId, 'handler');
    ivy = await mk('ivy', unit, tenantId, 'handler');
    amy = await mk('amy', unit, tenantId, 'employee');
    bob = await mk('bob', unit, tenantId, 'employee');
    // Every day is a working day, so the clock arithmetic below does not depend on the weekday the suite runs.
    await prisma.holidayCalendar.create({
      data: {
        tenantId,
        name: `Cal ${suffix}`,
        timezone: 'UTC',
        weekendDays: [],
        isDefault: true,
      },
    });
    const policy = await prisma.slaPolicy.create({
      data: { tenantId, moduleKey: 'service-cases', name: `SLA ${suffix}` },
      select: { id: true },
    });
    slaPolicyId = policy.id;
    const rule = await prisma.slaRule.create({
      data: {
        tenantId,
        slaPolicyId,
        targetType: 'RECORD',
        durationMinutes: 60,
        dueSoonOffsetMinutes: 15,
      },
      select: { id: true },
    });
    await prisma.slaEscalationLevel.create({
      data: {
        tenantId,
        slaRuleId: rule.id,
        level: 1,
        offsetMinutes: 0,
        recipientResolverType: 'CUSTOM_USER',
      },
    });
    const other = await fixtures.createTenant('scsx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk('outsider', unitX, other.id, 'manager');

    queueA = (
      await cases(hana, 'post', '/manage/queues', {
        name: `Queue A ${suffix}`,
        isDefault: true,
      })
    ).body.id;
    queueB = (
      await cases(hana, 'post', '/manage/queues', { name: `Queue B ${suffix}` })
    ).body.id;
    const set = await cases(hana, 'put', `/manage/queues/${queueA}/members`, {
      members: [
        { userId: hank.id, role: 'LEAD' },
        { userId: hana.id, role: 'HANDLER' },
      ],
    });
    expect(set.status).toBe(200);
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
      await attempt('attachments', async () => {
        const rows = await prisma.serviceCaseAttachment.findMany({
          where: { tenantId: tenants },
          select: { documentId: true },
        });
        await prisma.serviceCaseAttachment.deleteMany({
          where: { tenantId: tenants },
        });
        await prisma.document.deleteMany({
          where: { id: { in: rows.map((r) => r.documentId) } },
        });
      });
      await attempt('cases', () =>
        prisma.serviceCase.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('routes', () =>
        prisma.serviceCaseRoute.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('queues', () =>
        prisma.serviceCaseQueue.deleteMany({ where: { tenantId: tenants } }),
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
      await attempt('sla trackings', () =>
        prisma.slaTracking.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('sla policies', () =>
        prisma.slaPolicy.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('calendars', () =>
        prisma.holidayCalendar.deleteMany({ where: { tenantId: tenants } }),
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

  it('1. a request becomes a numbered case routed to the default queue, and numbers never repeat under concurrency', async () => {
    const type = await makeType();
    const first = await submit(amy, type.id);
    expect(first.status).toBe('OPEN');
    const row = await prisma.serviceCase.findFirstOrThrow({
      where: { id: first.id },
    });
    expect(row.queueId).toBe(queueA);
    expect(row.tenantId).toBe(tenantId);
    const burst = await Promise.all(
      Array.from({ length: 6 }, () => submit(bob, type.id)),
    );
    const numbers = [first, ...burst].map((c) => c.caseNumber);
    expect(new Set(numbers).size).toBe(numbers.length);
    const mine = await cases(amy, 'get', '/mine');
    expect(mine.status).toBe(200);
    expect(mine.body.items.map((i: Row) => i.id)).toEqual([first.id]);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId, entityId: first.id, action: 'SERVICE_CASE_OPENED' },
    });
    expect(audit).not.toBeNull();
  });

  it('2. a handler sees only the queues they belong to, nobody handles their own case, and an employee has no queue', async () => {
    const type = await makeType();
    const c = await submit(amy, type.id);
    const hankQueue = await cases(hank, 'get', '/queue');
    expect(hankQueue.body.items.map((i: Row) => i.id)).toContain(c.id);
    const ivyQueue = await cases(ivy, 'get', '/queue');
    expect(ivyQueue.body.items.map((i: Row) => i.id)).not.toContain(c.id);
    const ivyGet = await cases(ivy, 'get', `/handle/${c.id}`);
    expect(ivyGet.status).toBe(404);
    expect(code(ivyGet.body)).toBe('SERVICE_CASE_NOT_FOUND');
    expect((await cases(amy, 'get', '/queue')).status).toBe(403);
    expect((await cases(amy, 'get', `/handle/${c.id}`)).status).toBe(403);
    // hank raises one of his own: he can see it as a requester and cannot handle it.
    const type2 = await makeType();
    const own = await submit(hank, type2.id);
    const self = await cases(hank, 'get', `/handle/${own.id}`);
    expect(self.status).toBe(403);
    expect(code(self.body)).toBe('SERVICE_CASE_SELF_HANDLING');
    expect(
      (await cases(hank, 'get', '/queue')).body.items.map((i: Row) => i.id),
    ).not.toContain(own.id);
    expect((await cases(hank, 'get', `/mine/${own.id}`)).status).toBe(200);
    // another person's case is not yours to read on the requester path.
    expect((await cases(bob, 'get', `/mine/${c.id}`)).status).toBe(404);
  });

  it('3. claiming makes the owner and starts the work; a second claim and a non-member owner are refused', async () => {
    const type = await makeType();
    const c = await submit(amy, type.id);
    const claim = await cases(hank, 'post', `/handle/${c.id}/claim`);
    expect(claim.status).toBe(201);
    expect(claim.body.status).toBe('IN_PROGRESS');
    expect(claim.body.owner.id).toBe(hank.id);
    const again = await cases(hana, 'post', `/handle/${c.id}/claim`);
    expect(again.status).toBe(409);
    expect(code(again.body)).toBe('SERVICE_CASE_STATE_CONFLICT');
    const bad = await cases(hank, 'post', `/handle/${c.id}/assign`, {
      userId: ivy.id,
    });
    expect(bad.status).toBe(400);
    expect(code(bad.body)).toBe('SERVICE_CASE_QUEUE_INVALID');
    const ok = await cases(hank, 'post', `/handle/${c.id}/assign`, {
      userId: hana.id,
    });
    expect(ok.body.owner.id).toBe(hana.id);
    const seen = await cases(amy, 'get', `/mine/${c.id}`);
    expect(seen.body.assigned).toBe(true);
    expect(JSON.stringify(seen.body)).not.toContain(hank.id);
  });

  it('4. an internal note is never shown to the requester, a public reply is, and the requester sees handlers only as the service team', async () => {
    const type = await makeType();
    const c = await submit(amy, type.id);
    await cases(hank, 'post', `/handle/${c.id}/claim`);
    const secret = `internal-${randomUUID()}`;
    const publicText = `public-${randomUUID()}`;
    expect(
      (
        await cases(hank, 'post', `/handle/${c.id}/comments`, {
          body: secret,
          internal: true,
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await cases(hank, 'post', `/handle/${c.id}/comments`, {
          body: publicText,
        })
      ).status,
    ).toBe(201);
    const mine = await cases(amy, 'get', `/mine/${c.id}`);
    const text = JSON.stringify(mine.body);
    expect(text).toContain(publicText);
    expect(text).not.toContain(secret);
    expect(text).not.toContain('ROUTED');
    const reply = await cases(amy, 'post', `/mine/${c.id}/comments`, {
      body: 'Thanks',
    });
    expect(reply.status).toBe(201);
    const by = (reply.body.events as Row[]).map((e) => e.by);
    expect(by).toContain('YOU');
    expect(by).toContain('SERVICE_TEAM');
    const handlerView = await cases(hank, 'get', `/handle/${c.id}`);
    expect(JSON.stringify(handlerView.body)).toContain(secret);
  });

  it('5. waiting on the requester pauses the SLA clock and their reply resumes it, mirrored in the sla module', async () => {
    const type = await makeType({ slaPolicyId });
    const c = await submit(amy, type.id);
    const before = await prisma.serviceCase.findFirstOrThrow({
      where: { id: c.id },
    });
    expect(before.slaState).toBe('RUNNING');
    expect(before.slaTargetMinutes).toBe(60);
    expect(before.slaDueAt).not.toBeNull();
    await cases(hank, 'post', `/handle/${c.id}/claim`);
    const paused = await cases(hank, 'post', `/handle/${c.id}/status`, {
      status: 'PENDING_REQUESTER',
    });
    expect(paused.status).toBe(201);
    const p = await prisma.serviceCase.findFirstOrThrow({
      where: { id: c.id },
    });
    expect(p.slaState).toBe('PAUSED');
    expect(p.slaDueAt).toBeNull();
    expect(p.slaRunningSince).toBeNull();
    expect(paused.body.sla.state).toBe('PAUSED');
    const tracking = await prisma.slaTracking.findFirstOrThrow({
      where: { tenantId, targetType: 'RECORD', targetId: c.id },
      include: { eventLogs: true },
    });
    expect(tracking.status).toBe('PAUSED');
    expect(tracking.eventLogs.map((e) => e.eventType)).toEqual(
      expect.arrayContaining(['STARTED', 'PAUSED']),
    );
    const reply = await cases(amy, 'post', `/mine/${c.id}/comments`, {
      body: 'Here you go',
    });
    expect(reply.body.status).toBe('IN_PROGRESS');
    const r = await prisma.serviceCase.findFirstOrThrow({
      where: { id: c.id },
    });
    expect(r.slaState).toBe('RUNNING');
    expect(r.slaDueAt).not.toBeNull();
    expect(r.slaConsumedMinutes).toBeGreaterThanOrEqual(0);
    const events = await prisma.serviceCaseEvent.findMany({
      where: { caseId: c.id },
      select: { kind: true, visibility: true },
    });
    expect(
      events.filter((e) => e.kind === 'SLA_PAUSED' || e.kind === 'SLA_RESUMED'),
    ).toHaveLength(2);
  });

  it('6. the sweep breaches and escalates once, notifies the queue lead, and a second pass does nothing', async () => {
    const type = await makeType({ slaPolicyId });
    const c = await submit(amy, type.id);
    await prisma.serviceCase.update({
      where: { id: c.id },
      data: {
        slaRunningSince: new Date(Date.now() - 3 * 86_400_000),
        slaDueAt: new Date(Date.now() - 2 * 86_400_000),
      },
    });
    const emit = jest.spyOn(notifications, 'emit');
    try {
      const first = await cases(hana, 'post', '/manage/sla/sweep');
      expect(first.status).toBe(201);
      expect(first.body.breached).toBeGreaterThanOrEqual(1);
      expect(first.body.escalated).toBeGreaterThanOrEqual(1);
      const row = await prisma.serviceCase.findFirstOrThrow({
        where: { id: c.id },
      });
      expect(row.slaBreachedAt).not.toBeNull();
      expect(row.escalationLevel).toBe(1);
      const escalations = emit.mock.calls.filter(
        ([e]) =>
          e.eventKey === 'service.case.escalated' && e.relatedEntityId === c.id,
      );
      expect(escalations).toHaveLength(1);
      expect(
        (escalations[0][0].metadata as { recipientUserIds: string[] })
          .recipientUserIds,
      ).toEqual([hank.id]);
      const second = await cases(hana, 'post', '/manage/sla/sweep');
      expect(second.body.escalated).toBe(0);
      expect(
        emit.mock.calls.filter(
          ([e]) =>
            e.eventKey === 'service.case.escalated' &&
            e.relatedEntityId === c.id,
        ),
      ).toHaveLength(1);
    } finally {
      emit.mockRestore();
    }
    const tracking = await prisma.slaTracking.findFirstOrThrow({
      where: { tenantId, targetType: 'RECORD', targetId: c.id },
    });
    expect(tracking.status).toBe('ESCALATED');
    const mine = await cases(amy, 'get', `/mine/${c.id}`);
    expect(mine.body.sla.state).toBe('BREACHED');
    expect(JSON.stringify(mine.body)).not.toContain('ESCALATED');
    expect(JSON.stringify(mine.body)).not.toContain('SLA_BREACHED');
  });

  it('7. resolving needs a note and stops the clock; reopening restarts it; confirming closes; a closed case takes no more', async () => {
    const type = await makeType({ slaPolicyId });
    const c = await submit(amy, type.id);
    await cases(hank, 'post', `/handle/${c.id}/claim`);
    const noNote = await cases(hank, 'post', `/handle/${c.id}/status`, {
      status: 'RESOLVED',
    });
    expect(noNote.status).toBe(400);
    expect(code(noNote.body)).toBe('SERVICE_CASE_RESOLUTION_REQUIRED');
    const done = await cases(hank, 'post', `/handle/${c.id}/status`, {
      status: 'RESOLVED',
      resolution: 'Fixed it',
    });
    expect(done.body.status).toBe('RESOLVED');
    expect(
      (await prisma.serviceCase.findFirstOrThrow({ where: { id: c.id } }))
        .slaState,
    ).toBe('STOPPED');
    const reopened = await cases(amy, 'post', `/mine/${c.id}/reopen`, {
      body: 'Still broken',
    });
    expect(reopened.body.status).toBe('IN_PROGRESS');
    expect(
      (await prisma.serviceCase.findFirstOrThrow({ where: { id: c.id } }))
        .slaState,
    ).toBe('RUNNING');
    await cases(hank, 'post', `/handle/${c.id}/status`, {
      status: 'RESOLVED',
      resolution: 'Fixed for real',
    });
    const closed = await cases(amy, 'post', `/mine/${c.id}/confirm`);
    expect(closed.body.status).toBe('CLOSED');
    expect((await cases(amy, 'post', `/mine/${c.id}/confirm`)).status).toBe(
      409,
    );
    expect(
      (await cases(amy, 'post', `/mine/${c.id}/comments`, { body: 'More' }))
        .status,
    ).toBe(409);
    expect(
      (await cases(hank, 'post', `/handle/${c.id}/comments`, { body: 'More' }))
        .status,
    ).toBe(409);
  });

  it('8. files stay on the case: the requester sees only theirs, internal files are refused, and the generic document routes do not open them', async () => {
    const type = await makeType();
    const c = await submit(amy, type.id);
    await cases(hank, 'post', `/handle/${c.id}/claim`);
    const pdf = Buffer.from('%PDF-1.4 requester file');
    const up = await cases(amy, 'post', `/mine/${c.id}/attachments`).attach(
      'file',
      pdf,
      { filename: 'mine.pdf', contentType: 'application/pdf' },
    );
    expect(up.status).toBe(201);
    const internalUp = await cases(hank, 'post', `/handle/${c.id}/attachments`)
      .field('visibility', 'INTERNAL')
      .attach('file', Buffer.from('%PDF-1.4 internal'), {
        filename: 'internal.pdf',
        contentType: 'application/pdf',
      });
    expect(internalUp.status).toBe(201);
    const mine = await cases(amy, 'get', `/mine/${c.id}`);
    expect(mine.body.attachments.map((a: Row) => a.fileName)).toEqual([
      'mine.pdf',
    ]);
    const all = await cases(hank, 'get', `/handle/${c.id}`);
    expect(all.body.attachments).toHaveLength(2);
    const rows = await prisma.serviceCaseAttachment.findMany({
      where: { caseId: c.id },
      include: { document: true },
    });
    const own = rows.find((r) => r.visibility === 'REQUESTER')!;
    const internal = rows.find((r) => r.visibility === 'INTERNAL')!;
    const dl = await cases(
      amy,
      'get',
      `/mine/${c.id}/attachments/${own.id}`,
    ).buffer();
    expect(dl.status).toBe(200);
    expect(dl.headers['content-disposition']).toContain('attachment');
    expect(
      (await cases(amy, 'get', `/mine/${c.id}/attachments/${internal.id}`))
        .status,
    ).toBe(404);
    expect(
      (await cases(bob, 'get', `/mine/${c.id}/attachments/${own.id}`)).status,
    ).toBe(404);
    // no DocumentLink and no public route: the bytes are reachable only through the case.
    expect(
      await prisma.documentLink.count({
        where: { documentId: own.documentId },
      }),
    ).toBe(0);
    const generic = await http(
      amy,
      'get',
      '/documents',
      `/${own.documentId}/download`,
    );
    expect([403, 404]).toContain(generic.status);
    // a handler of another queue cannot open it either.
    expect(
      (await cases(ivy, 'get', `/handle/${c.id}/attachments/${own.id}`)).status,
    ).toBe(404);
  });

  it('9. a manager re-queues a case and the old queue loses it; a route sends a type to its own queue and clearing it returns to the default', async () => {
    await cases(hana, 'put', `/manage/queues/${queueB}/members`, {
      members: [{ userId: ivy.id, role: 'LEAD' }],
    });
    const type = await makeType();
    const c = await submit(amy, type.id);
    const moved = await cases(hana, 'post', `/manage/cases/${c.id}/requeue`, {
      queueId: queueB,
    });
    expect(moved.status).toBe(201);
    expect(
      (await cases(hank, 'get', '/queue')).body.items.map((i: Row) => i.id),
    ).not.toContain(c.id);
    expect(
      (await cases(ivy, 'get', '/queue')).body.items.map((i: Row) => i.id),
    ).toContain(c.id);
    expect((await cases(hank, 'get', `/handle/${c.id}`)).status).toBe(404);
    const route = await cases(hana, 'put', `/manage/routes/${type.id}`, {
      queueId: queueB,
    });
    expect(route.status).toBe(200);
    const routed = await submit(amy, type.id);
    expect(
      (await prisma.serviceCase.findFirstOrThrow({ where: { id: routed.id } }))
        .queueId,
    ).toBe(queueB);
    await cases(hana, 'put', `/manage/routes/${type.id}`, { queueId: null });
    const back = await submit(amy, type.id);
    expect(
      (await prisma.serviceCase.findFirstOrThrow({ where: { id: back.id } }))
        .queueId,
    ).toBe(queueA);
  });

  it('10. cancelling the request ends the case and stops its clock', async () => {
    const type = await makeType({ slaPolicyId });
    const c = await submit(amy, type.id);
    const reqRow = await prisma.serviceCase.findFirstOrThrow({
      where: { id: c.id },
      select: { requestId: true },
    });
    const cancel = await catalog(
      amy,
      'post',
      `/requests/mine/${reqRow.requestId}/cancel`,
    );
    expect(cancel.status).toBe(201);
    const row = await prisma.serviceCase.findFirstOrThrow({
      where: { id: c.id },
    });
    expect(row.status).toBe('CANCELLED');
    expect(row.slaState).toBe('STOPPED');
    expect((await cases(hank, 'post', `/handle/${c.id}/claim`)).status).toBe(
      409,
    );
  });

  it('11. another tenant sees nothing and cannot name this tenant queue or person', async () => {
    const type = await makeType();
    const c = await submit(amy, type.id);
    expect((await cases(outsider, 'get', `/handle/${c.id}`)).status).toBe(404);
    expect((await cases(outsider, 'get', '/manage/cases')).body.items).toEqual(
      [],
    );
    const set = await cases(
      outsider,
      'put',
      `/manage/queues/${queueA}/members`,
      {
        members: [],
      },
    );
    expect(set.status).toBe(404);
    const otherQueue = (
      await cases(outsider, 'post', '/manage/queues', { name: 'Theirs' })
    ).body.id;
    const foreign = await cases(
      outsider,
      'put',
      `/manage/queues/${otherQueue}/members`,
      { members: [{ userId: hank.id, role: 'HANDLER' }] },
    );
    expect(foreign.status).toBe(400);
    expect(code(foreign.body)).toBe('SERVICE_CASE_QUEUE_INVALID');
  });

  it('12. only managers shape queues, and a queue needs a working day that ends after it starts', async () => {
    expect(
      (await cases(hank, 'post', '/manage/queues', { name: 'Nope' })).status,
    ).toBe(403);
    const dup = await cases(hana, 'post', '/manage/queues', {
      name: `Queue A ${suffix}`,
    });
    expect(dup.status).toBe(409);
    expect(code(dup.body)).toBe('SERVICE_CASE_NAME_TAKEN');
    const bad = await cases(hana, 'post', '/manage/queues', {
      name: uniq('Late'),
      startMinute: 600,
      endMinute: 600,
    });
    expect(bad.status).toBe(400);
    expect(code(bad.body)).toBe('SERVICE_CASE_QUEUE_INVALID');
  });
});
