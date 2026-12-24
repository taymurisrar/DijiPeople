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
import { AnnouncementsService } from '../src/modules/announcements/announcements.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-13.S2: announcements with audience targeting and read receipts. Real database, real
 * guards, real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: announcements.manage), amy (an employee in the Support
 * department), bob (an employee in Finance, in the Ops team, holding a custom role), cy (an employee
 * in no department, team or custom role), outsider (another tenant's HR).
 */
describeWithDatabase()('Announcements (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let service: AnnouncementsService;
  let notifications: NotificationsService;
  let tenantId: string;
  let otherTenantId: string;
  let hana: HttpActor;
  let amy: HttpActor;
  let bob: HttpActor;
  let cy: HttpActor;
  let outsider: HttpActor;
  let supportId: string;
  let financeId: string;
  let otherDeptId: string;
  let teamId: string;
  let bobRoleId: string;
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
    forTenant: string,
    keys: string[],
    grants: Partial<Record<SecurityPrivilege, SecurityAccessLevel>>,
    employee: object = {},
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys,
      level: S.SELF,
      privileges: [P.READ],
      employee,
    });
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: Object.entries(grants).map(([privilege, accessLevel]) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey: ENTITY_KEYS.ANNOUNCEMENTS,
        privilege: privilege as SecurityPrivilege,
        accessLevel,
      })),
    });
    return { actor: made.actor, roleId: role.id, employeeId: made.employeeId };
  };

  type Ann = { id: string; status: string; [key: string]: any };
  const fields = (extra: object = {}) => ({
    title: `Notice ${randomUUID().slice(0, 6)}`,
    body: 'Please read this.',
    audiences: [{ type: 'ALL' }],
    ...extra,
  });
  const draft = async (extra: object = {}) =>
    (await call(hana, 'post', '/announcements', fields(extra))).body as Ann;
  const published = async (extra: object = {}) => {
    const a = await draft(extra);
    const res = await call(hana, 'post', `/announcements/${a.id}/publish`, {});
    expect(res.status).toBe(201);
    return a;
  };
  const feedIds = async (actor: HttpActor) =>
    ((await call(actor, 'get', '/announcements')).body.items as Ann[]).map(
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
    service = app.get(AnnouncementsService);
    notifications = app.get(NotificationsService);
    fixtures = new DbFixtures(prisma, 'ann');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('ann');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    supportId = (
      await prisma.department.create({
        data: { tenantId, name: `Support ${suffix}` },
        select: { id: true },
      })
    ).id;
    financeId = (
      await prisma.department.create({
        data: { tenantId, name: `Finance ${suffix}` },
        select: { id: true },
      })
    ).id;
    teamId = (
      await prisma.team.create({
        data: { tenantId, name: `Ops ${suffix}`, key: `ops-${suffix}` },
        select: { id: true },
      })
    ).id;
    hana = (
      await mk(
        'hana',
        unit,
        tenantId,
        ['announcements.read', 'announcements.manage'],
        {
          [P.READ]: S.ORGANIZATION,
          [P.MANAGE]: S.ORGANIZATION,
        },
      )
    ).actor;
    amy = (
      await mk(
        'amy',
        unit,
        tenantId,
        ['announcements.read'],
        { [P.READ]: S.SELF },
        {
          departmentId: supportId,
        },
      )
    ).actor;
    const bobMade = await mk(
      'bob',
      unit,
      tenantId,
      ['announcements.read'],
      { [P.READ]: S.SELF },
      { departmentId: financeId },
    );
    bob = bobMade.actor;
    bobRoleId = bobMade.roleId;
    cy = (
      await mk('cy', unit, tenantId, ['announcements.read'], {
        [P.READ]: S.SELF,
      })
    ).actor;
    await prisma.teamMember.create({
      data: { tenantId, teamId, userId: bob.id },
    });

    const other = await fixtures.createTenant('annx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    otherDeptId = (
      await prisma.department.create({
        data: { tenantId: other.id, name: `Theirs ${suffix}` },
        select: { id: true },
      })
    ).id;
    outsider = (
      await mk(
        'outsider',
        unitX,
        other.id,
        ['announcements.read', 'announcements.manage'],
        { [P.READ]: S.ORGANIZATION, [P.MANAGE]: S.ORGANIZATION },
      )
    ).actor;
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
      await attempt('announcements', () =>
        prisma.announcement.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('team members', () =>
        prisma.teamMember.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('teams', () =>
        prisma.team.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('departments', () =>
        prisma.department.deleteMany({ where: { tenantId: tenants } }),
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

  it('1. drafts an announcement for HR only, and refuses employees', async () => {
    const res = await call(hana, 'post', '/announcements', fields());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'DRAFT',
      revision: 1,
      readCount: 0,
    });
    expect((await call(amy, 'post', '/announcements', fields())).status).toBe(
      403,
    );
    expect((await call(amy, 'get', '/announcements/manage')).status).toBe(403);
    expect(
      (await call(amy, 'get', '/announcements/audience-options')).status,
    ).toBe(403);
    expect((await call(null, 'get', '/announcements')).status).toBe(401);
  });

  it('2. validates the body, the audience and the schedule', async () => {
    expect(
      (await call(hana, 'post', '/announcements', fields({ tenantId }))).status,
    ).toBe(400);
    expect(
      (await call(hana, 'post', '/announcements', fields({ audiences: [] })))
        .status,
    ).toBe(400);
    const missing = await call(
      hana,
      'post',
      '/announcements',
      fields({ audiences: [{ type: 'TEAM' }] }),
    );
    expect(code(missing.body)).toBe('ANNOUNCEMENT_AUDIENCE_TARGET_INVALID');
    const foreign = await call(
      hana,
      'post',
      '/announcements',
      fields({ audiences: [{ type: 'DEPARTMENT', targetId: otherDeptId }] }),
    );
    expect(foreign.status).toBe(400);
    expect(code(foreign.body)).toBe('ANNOUNCEMENT_AUDIENCE_TARGET_INVALID');
    const past = await call(
      hana,
      'post',
      '/announcements',
      fields({ expiresAt: '2020-01-01T00:00:00.000Z' }),
    );
    expect(code(past.body)).toBe('ANNOUNCEMENT_SCHEDULE_INVALID');
    const inverted = await call(
      hana,
      'post',
      '/announcements',
      fields({
        publishAt: '2099-02-01T00:00:00.000Z',
        expiresAt: '2099-01-01T00:00:00.000Z',
      }),
    );
    expect(code(inverted.body)).toBe('ANNOUNCEMENT_SCHEDULE_INVALID');
  });

  it('3. keeps a draft out of every feed, and an unaddressed id not found', async () => {
    const a = await draft({
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    expect(await feedIds(amy)).not.toContain(a.id);
    const byId = await call(amy, 'get', `/announcements/${a.id}`);
    expect(byId.status).toBe(404);
    expect(code(byId.body)).toBe('ANNOUNCEMENT_NOT_FOUND');
  });

  it('4. reaches exactly the department, team and role it is addressed to', async () => {
    const dept = await published({
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    const team = await published({
      audiences: [{ type: 'TEAM', targetId: teamId }],
    });
    const role = await published({
      audiences: [{ type: 'ROLE', targetId: bobRoleId }],
    });
    expect(await feedIds(amy)).toContain(dept.id);
    expect(await feedIds(amy)).not.toContain(team.id);
    expect(await feedIds(amy)).not.toContain(role.id);
    expect(await feedIds(bob)).toEqual(
      expect.arrayContaining([team.id, role.id]),
    );
    expect(await feedIds(bob)).not.toContain(dept.id);
    expect(await feedIds(cy)).not.toEqual(expect.arrayContaining([dept.id]));
    for (const id of [dept.id, team.id, role.id]) {
      expect(await feedIds(cy)).not.toContain(id);
      expect((await call(cy, 'get', `/announcements/${id}`)).status).toBe(404);
    }
    expect((await call(bob, 'get', `/announcements/${dept.id}`)).status).toBe(
      404,
    );
    expect((await call(amy, 'get', `/announcements/${dept.id}`)).status).toBe(
      200,
    );
  });

  it('5. an everyone notice reaches the tenant and never another tenant', async () => {
    const a = await published();
    for (const actor of [amy, bob, cy, hana]) {
      expect(await feedIds(actor)).toContain(a.id);
    }
    expect(await feedIds(outsider)).not.toContain(a.id);
    expect((await call(outsider, 'get', `/announcements/${a.id}`)).status).toBe(
      404,
    );
    expect(
      (await call(outsider, 'post', `/announcements/${a.id}/publish`, {}))
        .status,
    ).toBe(404);
    expect(
      (await call(outsider, 'get', `/announcements/${a.id}/receipts`)).status,
    ).toBe(404);
    expect(
      (await call(outsider, 'post', `/announcements/${a.id}/read`, {})).status,
    ).toBe(404);
    expect(
      (await call(outsider, 'get', '/announcements/manage')).body.items.map(
        (i: Ann) => i.id,
      ),
    ).not.toContain(a.id);
  });

  it('6. honours the schedule window and pins first', async () => {
    const later = await draft({ publishAt: '2099-01-01T00:00:00.000Z' });
    await call(hana, 'post', `/announcements/${later.id}/publish`, {});
    expect(await feedIds(amy)).not.toContain(later.id);
    const live = await published({ expiresAt: '2099-06-01T00:00:00.000Z' });
    expect(await feedIds(amy)).toContain(live.id);
    await prisma.announcement.update({
      where: { id: live.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await feedIds(amy)).not.toContain(live.id);
    expect((await call(amy, 'get', `/announcements/${live.id}`)).status).toBe(
      404,
    );
    const plain = await published();
    const pinned = await published({ pinned: true });
    const ids = await feedIds(amy);
    expect(ids.indexOf(pinned.id)).toBeLessThan(ids.indexOf(plain.id));
  });

  it('7. announces a scheduled notice once, to exactly its audience', async () => {
    const emit = jest.spyOn(notifications, 'emit');
    const a = await draft({
      publishAt: '2099-01-01T00:00:00.000Z',
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    await call(hana, 'post', `/announcements/${a.id}/publish`, {});
    expect(emit).not.toHaveBeenCalledWith(
      expect.objectContaining({ relatedEntityId: a.id }),
    );
    const future = new Date('2099-01-02T00:00:00.000Z');
    // Two sweeps at once (two instances): the claim lets exactly one announce it.
    const sweeps = await Promise.all([
      service.announceDue(future),
      service.announceDue(future),
    ]);
    expect(sweeps[0] + sweeps[1]).toBeGreaterThanOrEqual(1);
    const calls = emit.mock.calls.filter((c) => c[0].relatedEntityId === a.id);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toMatchObject({
      eventKey: 'announcement.published',
      tenantId,
    });
    expect(calls[0][0].metadata?.recipientUserIds).toEqual([amy.id]);
    await service.announceDue(future);
    expect(
      emit.mock.calls.filter((c) => c[0].relatedEntityId === a.id),
    ).toHaveLength(1);
    emit.mockRestore();
  });

  it('8. publishing notifies the audience through the notification catalogue, once', async () => {
    const emit = jest.spyOn(notifications, 'emit');
    const a = await draft({ audiences: [{ type: 'TEAM', targetId: teamId }] });
    const [one, two] = await Promise.all([
      call(hana, 'post', `/announcements/${a.id}/publish`, {}),
      call(hana, 'post', `/announcements/${a.id}/publish`, {}),
    ]);
    expect([one.status, two.status].sort()).toEqual([201, 409]);
    const calls = emit.mock.calls.filter((c) => c[0].relatedEntityId === a.id);
    expect(calls).toHaveLength(1);
    expect(calls[0][0].metadata?.recipientUserIds).toEqual([bob.id]);
    expect(
      await prisma.auditLog.count({
        where: { entityId: a.id, action: 'ANNOUNCEMENT_PUBLISHED' },
      }),
    ).toBe(1);
    emit.mockRestore();
  });

  it('9. records edits, re-targets, and refuses to change an archived notice', async () => {
    const a = await published({
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    const edited = await call(hana, 'patch', `/announcements/${a.id}`, {
      title: 'Edited title',
      audiences: [{ type: 'DEPARTMENT', targetId: financeId }],
    });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ title: 'Edited title', revision: 2 });
    expect(await feedIds(amy)).not.toContain(a.id);
    expect(await feedIds(bob)).toContain(a.id);
    expect(
      await prisma.auditLog.count({
        where: { entityId: a.id, action: 'ANNOUNCEMENT_UPDATED' },
      }),
    ).toBe(1);
    expect(
      (await call(hana, 'patch', `/announcements/${a.id}`, { id: a.id }))
        .status,
    ).toBe(400);
    const archived = await call(
      hana,
      'post',
      `/announcements/${a.id}/archive`,
      {},
    );
    expect(archived.body.status).toBe('ARCHIVED');
    expect(await feedIds(bob)).not.toContain(a.id);
    const again = await call(hana, 'patch', `/announcements/${a.id}`, {
      title: 'No',
    });
    expect(again.status).toBe(409);
    expect(code(again.body)).toBe('ANNOUNCEMENT_STATE_CONFLICT');
    expect(
      (await call(hana, 'post', `/announcements/${a.id}/archive`, {})).status,
    ).toBe(409);
  });

  it('10. a publish needs a draft, and an employee cannot publish or archive', async () => {
    const a = await published();
    const again = await call(
      hana,
      'post',
      `/announcements/${a.id}/publish`,
      {},
    );
    expect(again.status).toBe(409);
    expect(
      (await call(amy, 'post', `/announcements/${a.id}/publish`, {})).status,
    ).toBe(403);
    expect(
      (await call(amy, 'post', `/announcements/${a.id}/archive`, {})).status,
    ).toBe(403);
    expect(
      (await call(amy, 'patch', `/announcements/${a.id}`, { title: 'Hacked' }))
        .status,
    ).toBe(403);
  });

  it('11. a read receipt is the caller\u2019s own, once, and only for a notice addressed to them', async () => {
    const a = await published({
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    const first = await call(amy, 'post', `/announcements/${a.id}/read`, {});
    expect(first.status).toBe(201);
    await call(amy, 'post', `/announcements/${a.id}/read`, {});
    const rows = await prisma.announcementRead.findMany({
      where: { announcementId: a.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(amy.id);
    expect(rows[0].tenantId).toBe(tenantId);
    expect(
      await prisma.auditLog.count({
        where: { entityId: a.id, action: 'ANNOUNCEMENT_READ' },
      }),
    ).toBe(1);
    // Nothing in the request can name another person.
    expect(
      (
        await call(amy, 'post', `/announcements/${a.id}/read`, {
          userId: bob.id,
        })
      ).status,
    ).toBe(201);
    expect(
      await prisma.announcementRead.count({
        where: { announcementId: a.id, userId: bob.id },
      }),
    ).toBe(0);
    // Not addressed: no receipt, no clue the notice exists.
    expect(
      (await call(bob, 'post', `/announcements/${a.id}/read`, {})).status,
    ).toBe(404);
    expect(
      await prisma.announcementRead.count({
        where: { announcementId: a.id, userId: bob.id },
      }),
    ).toBe(0);
    const mine = (await call(amy, 'get', '/announcements')).body;
    expect(mine.items.find((i: Ann) => i.id === a.id).read).toBe(true);
  });

  it('12. shows the author an aggregate and HR the per-person list, nobody else', async () => {
    const a = await published({
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    await call(amy, 'post', `/announcements/${a.id}/read`, {});
    const list = await call(
      hana,
      'get',
      '/announcements/manage?status=PUBLISHED',
    );
    expect(list.body.items.find((i: Ann) => i.id === a.id).readCount).toBe(1);
    const receipts = await call(hana, 'get', `/announcements/${a.id}/receipts`);
    expect(receipts.status).toBe(200);
    expect(receipts.body).toMatchObject({ audienceSize: 1, readCount: 1 });
    expect(receipts.body.rows).toEqual([
      expect.objectContaining({ name: 'E2E amy', readAt: expect.any(String) }),
    ]);
    expect(
      (await call(amy, 'get', `/announcements/${a.id}/receipts`)).status,
    ).toBe(403);
    const detail = await call(amy, 'get', `/announcements/${a.id}`);
    expect(detail.body).not.toHaveProperty('readCount');
    expect(detail.body).not.toHaveProperty('audiences');
    const feed = await call(amy, 'get', '/announcements');
    expect(feed.body.items[0]).not.toHaveProperty('readCount');
  });

  it('13. audits every write', async () => {
    const a = await published();
    await call(hana, 'patch', `/announcements/${a.id}`, { pinned: true });
    await call(hana, 'post', `/announcements/${a.id}/archive`, {});
    const actions = (
      await prisma.auditLog.findMany({
        where: { entityId: a.id },
        select: { action: true },
      })
    ).map((r) => r.action);
    expect(actions.sort()).toEqual(
      [
        'ANNOUNCEMENT_ARCHIVED',
        'ANNOUNCEMENT_CREATED',
        'ANNOUNCEMENT_PUBLISHED',
        'ANNOUNCEMENT_UPDATED',
      ].sort(),
    );
  });
});
