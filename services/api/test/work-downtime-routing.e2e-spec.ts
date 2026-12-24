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
 * DP-MASTER WP-38.S3: cross-team blocker routing and equipment/asset downtime tied to
 * schedules. Real database, real guards, real HTTP. Every figure is hand-calculated:
 * the schedule is Monday-Friday 08:00-16:00 UTC (480 minutes a day), so the week of
 * 2026-03-02 has 2,400 minutes of capacity per person before an outage.
 */
describeWithDatabase()('Blocker routing and downtime (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let unitA: string;
  let unitB: string;
  let scheduleId: string;
  let teamM: string; // maintenance
  let teamF: string; // facilities
  let ana: HttpActor; // SELF, unit A: owns the work, no downtime keys
  let bo: HttpActor; // SELF, unit A, on facilities
  let cy: HttpActor; // SELF, unit B, on maintenance
  let maya: HttpActor; // manager of unit A: downtime read+manage
  let hana: HttpActor; // TENANT: downtime read+manage
  let outsider: HttpActor; // another tenant
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);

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
  const workKeys = ['work-items.read', 'work-items.write'];
  const downtimeKeys = ['work-downtime.read', 'work-downtime.manage'];
  const rw = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];
  const at = (day: string, hhmm: string) => `${day}T${hhmm}:00.000Z`;
  const PERIOD = `from=${at('2026-03-02', '00:00')}&to=${at('2026-03-09', '00:00')}`;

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
    fixtures = new DbFixtures(prisma, 'wdrt');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wdrt');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    unitA = await fixtures.createBusinessUnit(tenantId, org);
    unitB = await fixtures.createBusinessUnit(tenantId, org, 'other');

    scheduleId = (
      await prisma.workSchedule.create({
        data: {
          tenantId,
          name: `Day shift ${suffix}`,
          timezone: 'UTC',
          weeklyWorkDays: [
            'MONDAY',
            'TUESDAY',
            'WEDNESDAY',
            'THURSDAY',
            'FRIDAY',
          ],
          standardStartTime: '08:00',
          standardEndTime: '16:00',
          isDefault: true,
          isActive: true,
          status: 'ACTIVE',
          days: {
            create: (
              ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'] as const
            ).map((dayOfWeek) => ({
              tenantId,
              dayOfWeek,
              isWorkingDay: true,
              startTime: '08:00',
              endTime: '16:00',
              expectedHours: '8.00',
            })),
          },
        },
        select: { id: true },
      })
    ).id;
    teamM = (
      await prisma.team.create({
        data: {
          tenantId,
          name: `Maintenance ${suffix}`,
          key: `maint-${suffix}`,
        },
        select: { id: true },
      })
    ).id;
    teamF = (
      await prisma.team.create({
        data: { tenantId, name: `Facilities ${suffix}`, key: `fac-${suffix}` },
        select: { id: true },
      })
    ).id;

    const mk = async (
      label: string,
      unit: string,
      level: SecurityAccessLevel,
      withDowntime = false,
      teamId?: string,
    ) => {
      const made = await scopedActor(prisma, actors, {
        tenantId,
        unit,
        label,
        suffix,
        keys: withDowntime ? [...workKeys, ...downtimeKeys] : workKeys,
        level,
        privileges: rw,
        employee: teamId ? { teamId } : {},
      });
      emp[label] = made.employeeId;
      if (withDowntime) {
        const role = await prisma.role.findFirstOrThrow({
          where: { tenantId, key: `sa-${label}-${suffix}` },
          select: { id: true },
        });
        await prisma.rolePrivilege.createMany({
          data: [SecurityPrivilege.READ, SecurityPrivilege.MANAGE].map(
            (privilege) => ({
              tenantId,
              roleId: role.id,
              entityKey: ENTITY_KEYS.WORK_DOWNTIME,
              privilege,
              accessLevel: level,
            }),
          ),
        });
      }
      if (teamId) {
        await prisma.teamMember.create({
          data: { tenantId, teamId, userId: made.actor.id },
        });
      }
      return made.actor;
    };
    ana = await mk('ana', unitA, SecurityAccessLevel.SELF);
    bo = await mk('bo', unitA, SecurityAccessLevel.SELF, false, teamF);
    cy = await mk('cy', unitB, SecurityAccessLevel.SELF, false, teamM);
    maya = await mk('maya', unitA, SecurityAccessLevel.BUSINESS_UNIT, true);
    hana = await mk('hana', unitA, SecurityAccessLevel.TENANT, true);

    const other = await fixtures.createTenant('wdrtx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = (
      await scopedActor(prisma, actors, {
        tenantId: other.id,
        unit: unitX,
        label: 'outsider',
        suffix,
        keys: [...workKeys, ...downtimeKeys],
        level: SecurityAccessLevel.TENANT,
        privileges: rw,
      })
    ).actor;
    const outsiderRole = await prisma.role.findFirstOrThrow({
      where: { tenantId: other.id, key: `sa-outsider-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: [SecurityPrivilege.READ, SecurityPrivilege.MANAGE].map(
        (privilege) => ({
          tenantId: other.id,
          roleId: outsiderRole.id,
          entityKey: ENTITY_KEYS.WORK_DOWNTIME,
          privilege,
          accessLevel: SecurityAccessLevel.TENANT,
        }),
      ),
    });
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
      await attempt('reroutes', () =>
        prisma.workBlockerReroute.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('downtime', () =>
        prisma.workDowntimeEvent.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('blockers', () =>
        prisma.workItemBlocker.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('timesheet entries', () =>
        prisma.timesheetEntry.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('timesheets', () =>
        prisma.timesheet.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('work items', () =>
        prisma.workItem.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('team members', () =>
        prisma.teamMember.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('teams', () =>
        prisma.team.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('schedules', () =>
        prisma.workSchedule.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    // A cleanup failure is reported, never swallowed.
    if (failures.length) throw new Error(failures.join('\n'));
  });

  const task = async (owner: HttpActor, title: string) => {
    const made = await call(owner, 'post', '/work-items', {
      kind: 'TASK',
      title,
    });
    const id = made.body.id as string;
    await call(owner, 'post', `/work-items/${id}/transition`, {
      to: 'IN_PROGRESS',
    });
    return id;
  };
  const raise = async (
    owner: HttpActor,
    workItemId: string,
    over: Record<string, unknown> = {},
  ) => {
    const made = await call(
      owner,
      'post',
      `/work-items/${workItemId}/blockers`,
      { category: 'WAITING_ON_APPROVAL', reason: 'Needs sign-off', ...over },
    );
    expect(made.status).toBe(201);
    return made.body.id as string;
  };
  const outage = (over: Record<string, unknown> = {}) => ({
    assetName: 'Press 7',
    kind: 'EQUIPMENT_FAILURE',
    reason: 'Hydraulic pump failed',
    scheduleId,
    ...over,
  });
  const record = async (by: HttpActor, body: Record<string, unknown>) => {
    const made = await call(by, 'post', '/work-downtime', outage(body));
    expect(made.status).toBe(201);
    return made.body.id as string;
  };

  /* ---------------------------------------------------------------- routing */

  describe('cross-team blocker routing', () => {
    let itemId: string;
    let blockerId: string;
    const due = () => new Date(Date.now() + 2 * 86_400_000).toISOString();

    beforeAll(async () => {
      itemId = await task(ana, 'Line 3 is stopped');
      blockerId = await raise(ana, itemId, {
        category: 'EQUIPMENT_OR_SYSTEM_DOWNTIME',
        reason: 'Conveyor motor tripped',
      });
    });

    it('is invisible to a team and a colleague until it is routed', async () => {
      expect(
        (await call(cy, 'get', `/work-blockers/${blockerId}/links`)).status,
      ).toBe(404);
      expect(
        (await call(bo, 'get', `/work-blockers/${blockerId}/links`)).status,
      ).toBe(404);
    });

    it('refuses an unknown field, a missing reason and a foreign team', async () => {
      const route = (body: object) =>
        call(ana, 'post', `/work-blockers/${blockerId}/route`, body);
      expect(
        (
          await route({
            teamId: teamM,
            reason: 'Maintenance owns motors',
            tenantId,
          })
        ).status,
      ).toBe(400);
      expect((await route({ teamId: teamM })).status).toBe(400);
      const foreign = await prisma.team.create({
        data: {
          tenantId: otherTenantId,
          name: `Foreign ${suffix}`,
          key: `f-${suffix}`,
        },
        select: { id: true },
      });
      const res = await route({
        teamId: foreign.id,
        reason: 'Wrong tenant team',
      });
      expect(res.status).toBe(400);
      expect(res.body.code ?? res.body.errorCode).toBe(
        'WORK_BLOCKER_ROUTE_TEAM_INVALID',
      );
      expect(
        (await call(ana, 'get', `/work-blockers/${blockerId}/routing`)).body
          .items,
      ).toHaveLength(0);
    });

    it('routes to a team with a due date: the team sees it, a colleague still does not', async () => {
      const dueAt = due();
      const res = await call(ana, 'post', `/work-blockers/${blockerId}/route`, {
        teamId: teamM,
        dueAt,
        reason: 'Maintenance owns conveyor motors',
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ routedTeamId: teamM, routeVersion: 1 });
      expect(new Date(res.body.dueAt).toISOString()).toBe(dueAt);

      const seen = await call(cy, 'get', '/work-blockers');
      expect(seen.status).toBe(200);
      const row = seen.body.items.find(
        (b: { id: string }) => b.id === blockerId,
      );
      expect(row).toMatchObject({ routedTeamName: `Maintenance ${suffix}` });
      expect(
        (await call(bo, 'get', '/work-blockers')).body.items.some(
          (b: { id: string }) => b.id === blockerId,
        ),
      ).toBe(false);
      expect(
        (await call(bo, 'get', `/work-blockers/${blockerId}/links`)).status,
      ).toBe(404);
      // Filtering by the team the blocker was routed to.
      const filtered = await call(
        hana,
        'get',
        `/work-blockers?routedTeamId=${teamM}`,
      );
      expect(filtered.body.items.map((b: { id: string }) => b.id)).toContain(
        blockerId,
      );
    });

    it('a team member can act on it but cannot judge its cause', async () => {
      const cause = await call(
        cy,
        'post',
        `/work-blockers/${blockerId}/cause`,
        {
          cause: 'EXTERNAL',
        },
      );
      expect(cause.status).toBe(403);
      const left = await call(ana, 'get', `/work-blockers/${blockerId}/links`);
      expect(left.status).toBe(200);
    });

    /*
     * Owner decision B. A routed-team member WORKS the blocker (restates it, escalates
     * it) but may not manage it: ownership, routing, resolution and cause attribution
     * are the blocker owner's, an in-reach manager's, HR's and administrators'.
     */
    it('a routed-team member may escalate and restate it, nothing more', async () => {
      const restate = await call(cy, 'patch', `/work-blockers/${blockerId}`, {
        reason: 'Motor is with maintenance now',
      });
      expect(restate.status).toBe(200);
      expect(restate.body.reason).toBe('Motor is with maintenance now');
      const escalate = await call(
        cy,
        'post',
        `/work-blockers/${blockerId}/escalate`,
        { note: 'Line is idle' },
      );
      expect(escalate.status).toBe(201);
    });

    it.each([
      ['change its owner', 'patch', '', () => ({ ownerEmployeeId: emp.cy })],
      [
        'reroute it',
        'post',
        '/route',
        () => ({ teamId: teamF, reason: 'Facilities should have it' }),
      ],
      [
        'take it over by naming an owner',
        'post',
        '/route',
        () => ({ ownerEmployeeId: emp.cy, reason: 'I will take it over' }),
      ],
      ['resolve it', 'post', '/resolve', () => ({ resolution: 'Fixed it' })],
      ['cancel it', 'post', '/cancel', () => ({ resolution: 'Not needed' })],
      ['attribute its cause', 'post', '/cause', () => ({ cause: 'EXTERNAL' })],
    ] as const)(
      'a routed-team member cannot %s (403) and the blocker is untouched',
      async (_what, method, suffixPath, body) => {
        const before = await prisma.workItemBlocker.findFirstOrThrow({
          where: { id: blockerId },
          select: {
            status: true,
            ownerEmployeeId: true,
            routedTeamId: true,
            cause: true,
            routeVersion: true,
          },
        });
        const res = await call(
          cy,
          method,
          `/work-blockers/${blockerId}${suffixPath}`,
          body(),
        );
        expect(res.status).toBe(403);
        expect(
          await prisma.workItemBlocker.findFirstOrThrow({
            where: { id: blockerId },
            select: {
              status: true,
              ownerEmployeeId: true,
              routedTeamId: true,
              cause: true,
              routeVersion: true,
            },
          }),
        ).toEqual(before);
      },
    );

    it('a colleague outside the routed team still sees nothing to manage (404)', async () => {
      expect(
        (
          await call(bo, 'post', `/work-blockers/${blockerId}/resolve`, {
            resolution: 'Fixed it',
          })
        ).status,
      ).toBe(404);
    });

    it('rejects an owner who is not on the team, and a queue of another team', async () => {
      const mismatch = await call(
        ana,
        'post',
        `/work-blockers/${blockerId}/route`,
        {
          ownerEmployeeId: emp.bo,
          reason: 'Bo is on facilities, not maintenance',
        },
      );
      expect(mismatch.status).toBe(400);
      expect(mismatch.body.code ?? mismatch.body.errorCode).toBe(
        'WORK_BLOCKER_ROUTE_MISMATCH',
      );
      const queue = await prisma.workQueue.create({
        data: {
          tenantId,
          key: `q-${suffix}`,
          name: 'Facilities queue',
          teamId: teamF,
        },
        select: { id: true },
      });
      const wrong = await call(
        ana,
        'post',
        `/work-blockers/${blockerId}/route`,
        {
          queueId: queue.id,
          reason: 'Queue belongs to facilities',
        },
      );
      expect(wrong.status).toBe(400);
      expect(wrong.body.code ?? wrong.body.errorCode).toBe(
        'WORK_BLOCKER_ROUTE_MISMATCH',
      );
    });

    it('reroutes onward, keeps every hand in order, and an unchanged route is refused', async () => {
      // Owner decision B: a routed-team member cannot hand it on (403 above); the
      // person who raised it, who has authority over the work, can.
      const again = await call(
        ana,
        'post',
        `/work-blockers/${blockerId}/route`,
        {
          teamId: teamF,
          ownerEmployeeId: emp.bo,
          reason: 'It is the building power, facilities owns it',
        },
      );
      expect(again.status).toBe(201);
      expect(again.body).toMatchObject({
        routedTeamId: teamF,
        ownerEmployeeId: emp.bo,
        routeVersion: 2,
      });
      const same = await call(cy, 'post', `/work-blockers/${blockerId}/route`, {
        teamId: teamF,
        reason: 'No change at all',
      });
      // cy no longer holds the blocker: it left with the reroute.
      expect([404, 409]).toContain(same.status);
      const unchanged = await call(
        bo,
        'post',
        `/work-blockers/${blockerId}/route`,
        {
          teamId: teamF,
          reason: 'No change at all',
        },
      );
      expect(unchanged.status).toBe(409);
      expect(unchanged.body.code ?? unchanged.body.errorCode).toBe(
        'WORK_BLOCKER_ROUTE_UNCHANGED',
      );

      expect(
        (await call(cy, 'get', `/work-blockers/${blockerId}/links`)).status,
      ).toBe(404);
      const history = await call(
        ana,
        'get',
        `/work-blockers/${blockerId}/routing`,
      );
      expect(history.status).toBe(200);
      expect(history.body.items).toHaveLength(2);
      expect(history.body.items[0]).toMatchObject({
        reason: 'Maintenance owns conveyor motors',
        from: { teamId: null },
        to: { teamId: teamM, teamName: `Maintenance ${suffix}` },
      });
      expect(history.body.items[1]).toMatchObject({
        routedByName: 'ana Test',
        from: { teamId: teamM },
        to: { teamId: teamF, ownerEmployeeId: emp.bo, ownerName: 'bo Test' },
      });
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId,
            entityId: blockerId,
            action: 'WORK_BLOCKER_ROUTED',
          },
        }),
      ).toBe(2);
    });

    it('two simultaneous reroutes land once each and every landing is in the history', async () => {
      const item = await task(ana, 'Dock door jammed');
      const id = await raise(ana, item, {
        category: 'ACCESS_OR_TOOLING',
        reason: 'Door jammed',
      });
      const results = await Promise.all([
        call(ana, 'post', `/work-blockers/${id}/route`, {
          teamId: teamM,
          reason: 'Maintenance can free it',
        }),
        call(ana, 'post', `/work-blockers/${id}/route`, {
          teamId: teamF,
          reason: 'Facilities can free it',
        }),
      ]);
      const created = results.filter((r) => r.status === 201).length;
      expect(created).toBeGreaterThanOrEqual(1);
      expect(results.every((r) => [201, 409].includes(r.status))).toBe(true);
      const rows = await prisma.workBlockerReroute.count({
        where: { tenantId, blockerId: id },
      });
      expect(rows).toBe(created);
      const blocker = await prisma.workItemBlocker.findFirstOrThrow({
        where: { id },
        select: { routeVersion: true },
      });
      expect(blocker.routeVersion).toBe(created);
    });

    it('the summary counts exactly the blockers the list shows a routed-to owner', async () => {
      const from = new Date(Date.now() - 30 * 86_400_000).toISOString();
      const to = new Date(Date.now() + 86_400_000).toISOString();
      const summary = await call(
        bo,
        'get',
        `/work-blockers/summary?from=${from}&to=${to}`,
      );
      const list = await call(bo, 'get', '/work-blockers?take=100');
      expect(summary.status).toBe(200);
      expect(summary.body.blockers).toBeGreaterThanOrEqual(1);
      expect(summary.body.blockers).toBe(list.body.total);
    });

    it('refuses to route a closed blocker and hides routing across tenants', async () => {
      const item = await task(ana, 'Already fixed');
      const id = await raise(ana, item);
      expect(
        (
          await call(ana, 'post', `/work-blockers/${id}/resolve`, {
            resolution: 'Signed off',
          })
        ).status,
      ).toBe(201);
      const res = await call(ana, 'post', `/work-blockers/${id}/route`, {
        teamId: teamM,
        reason: 'Too late',
      });
      expect(res.status).toBe(409);
      expect(
        (
          await call(outsider, 'post', `/work-blockers/${blockerId}/route`, {
            teamId: teamM,
            reason: 'Cross-tenant attempt',
          })
        ).status,
      ).toBe(404);
      expect(
        (await call(outsider, 'get', `/work-blockers/${blockerId}/routing`))
          .status,
      ).toBe(404);
    });
  });

  /* --------------------------------------------------------------- downtime */

  describe('downtime events: scope, validation and cause', () => {
    it('keeps downtime away from roles without the key', async () => {
      for (const actor of [ana, bo, cy]) {
        expect((await call(actor, 'get', '/work-downtime')).status).toBe(403);
        expect(
          (
            await call(
              actor,
              'post',
              '/work-downtime',
              outage({
                startsAt: at('2026-03-02', '10:00'),
                endsAt: at('2026-03-02', '11:00'),
                employeeIds: [emp.ana],
              }),
            )
          ).status,
        ).toBe(403);
      }
    });

    it('validates the interval, the people and the links', async () => {
      const bad = (body: Record<string, unknown>) =>
        call(hana, 'post', '/work-downtime', outage(body));
      const base = {
        startsAt: at('2026-03-02', '10:00'),
        endsAt: at('2026-03-02', '11:00'),
      };
      expect(
        (
          await bad({
            ...base,
            employeeIds: [emp.ana],
            endsAt: at('2026-03-02', '09:00'),
          })
        ).status,
      ).toBe(400);
      expect(
        (await bad({ ...base, employeeIds: [emp.ana], tenantId })).status,
      ).toBe(400);
      expect(
        (
          await bad({
            ...base,
            employeeIds: [emp.ana],
            cause: 'WORKER_CONTROLLABLE',
          })
        ).status,
      ).toBe(400);
      const none = await bad({ ...base });
      expect(none.status).toBe(400);
      expect(none.body.code ?? none.body.errorCode).toBe(
        'WORK_DOWNTIME_NO_AFFECTED_PEOPLE',
      );
      const foreignSchedule = await bad({
        ...base,
        employeeIds: [emp.ana],
        scheduleId: randomUUID(),
      });
      expect(foreignSchedule.status).toBe(400);
      expect((await bad({ ...base, employeeIds: [randomUUID()] })).status).toBe(
        400,
      );
      const tooLong = await bad({
        startsAt: at('2026-03-02', '10:00'),
        endsAt: at('2026-07-02', '10:00'),
        employeeIds: [emp.ana],
      });
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.code ?? tooLong.body.errorCode).toBe(
        'WORK_DOWNTIME_PERIOD_INVALID',
      );
    });

    it('lets a manager record only for people they reach, and names only those they reach', async () => {
      const refused = await call(
        maya,
        'post',
        '/work-downtime',
        outage({
          startsAt: at('2026-03-02', '10:00'),
          endsAt: at('2026-03-02', '11:00'),
          employeeIds: [emp.cy],
        }),
      );
      expect(refused.status).toBe(400);
      expect(refused.body.code ?? refused.body.errorCode).toBe(
        'WORK_DOWNTIME_EMPLOYEE_INVALID',
      );

      const both = await call(
        hana,
        'post',
        '/work-downtime',
        outage({
          assetName: 'Boiler 2',
          startsAt: at('2026-03-10', '08:00'),
          endsAt: at('2026-03-10', '10:00'),
          employeeIds: [emp.ana, emp.cy],
        }),
      );
      expect(both.status).toBe(201);
      expect(both.body.cause).toBe('UNDETERMINED');
      expect(both.body).toMatchObject({ affectedCount: 2, affectedHidden: 0 });
      const forMaya = await call(maya, 'get', `/work-downtime/${both.body.id}`);
      expect(forMaya.status).toBe(200);
      expect(forMaya.body).toMatchObject({
        affectedCount: 2,
        affectedHidden: 1,
      });
      expect(
        forMaya.body.affected.map((a: { name: string }) => a.name),
      ).toEqual(['ana Test']);

      const onlyCy = await record(hana, {
        assetName: 'Boiler 3',
        startsAt: at('2026-03-10', '08:00'),
        endsAt: at('2026-03-10', '10:00'),
        employeeIds: [emp.cy],
      });
      expect((await call(maya, 'get', `/work-downtime/${onlyCy}`)).status).toBe(
        404,
      );
      const mayaList = await call(maya, 'get', '/work-downtime');
      expect(
        mayaList.body.items.map((e: { id: string }) => e.id),
      ).not.toContain(onlyCy);
      expect(mayaList.body.items.map((e: { id: string }) => e.id)).toContain(
        both.body.id,
      );
      expect(
        (await call(outsider, 'get', `/work-downtime/${both.body.id}`)).status,
      ).toBe(404);
      const outsiderList = await call(outsider, 'get', '/work-downtime');
      expect(outsiderList.body.items).toHaveLength(0);
      expect(
        (
          await call(outsider, 'post', `/work-downtime/${both.body.id}/void`, {
            reason: 'Cross-tenant attempt',
          })
        ).status,
      ).toBe(404);
    });

    it('derives the people from affected work and counts the owner and contributors', async () => {
      const item = await task(bo, 'Pack the order');
      const id = await record(hana, {
        assetName: 'Packer',
        startsAt: at('2026-03-11', '08:00'),
        endsAt: at('2026-03-11', '09:00'),
        workItemIds: [item],
      });
      const got = await call(hana, 'get', `/work-downtime/${id}`);
      expect(
        got.body.affected.map((a: { employeeId: string }) => a.employeeId),
      ).toEqual([emp.bo]);
      expect(got.body.affectedWorkItemIds).toEqual([item]);
      // A work item the caller cannot see cannot be named.
      const hidden = await call(
        maya,
        'post',
        '/work-downtime',
        outage({
          startsAt: at('2026-03-11', '08:00'),
          endsAt: at('2026-03-11', '09:00'),
          workItemIds: [randomUUID()],
        }),
      );
      expect(hidden.status).toBe(400);
    });

    it('the cause starts undetermined, is judged by a reviewer who is not affected, and is audited', async () => {
      const id = await record(hana, {
        startsAt: at('2026-03-12', '08:00'),
        endsAt: at('2026-03-12', '10:00'),
        employeeIds: [emp.maya],
      });
      const own = await call(maya, 'post', `/work-downtime/${id}/cause`, {
        cause: 'EXTERNAL',
      });
      expect(own.status).toBe(403);
      expect(own.body.code ?? own.body.errorCode).toBe(
        'WORK_DOWNTIME_CAUSE_PARTY',
      );
      const judged = await call(hana, 'post', `/work-downtime/${id}/cause`, {
        cause: 'MANAGEMENT',
        note: 'Maintenance was deferred',
      });
      expect(judged.status).toBe(201);
      expect(judged.body.cause).toBe('MANAGEMENT');
      expect(
        await prisma.auditLog.count({
          where: { tenantId, entityId: id, action: 'WORK_DOWNTIME_CAUSE_SET' },
        }),
      ).toBe(1);
      expect(
        await prisma.auditLog.count({
          where: { tenantId, entityId: id, action: 'WORK_DOWNTIME_RECORDED' },
        }),
      ).toBe(1);
    });

    /*
     * Owner decision C: nobody reviews a record about themselves. Maya manages
     * downtime for her unit and is one of the people this outage stopped, so she can
     * read it but cannot close it early, restate it, void it or judge its cause.
     */
    it('a manager the outage names cannot close, restate, void or judge it (self-review)', async () => {
      const id = await record(hana, {
        startsAt: at('2026-03-04', '09:00'),
        endsAt: null,
        employeeIds: [emp.maya, emp.ana],
      });
      expect((await call(maya, 'get', `/work-downtime/${id}`)).status).toBe(
        200,
      );
      const attempts = await Promise.all([
        call(maya, 'patch', `/work-downtime/${id}`, {
          endsAt: at('2026-03-04', '10:00'),
        }),
        call(maya, 'patch', `/work-downtime/${id}`, { reason: 'Minor' }),
        call(maya, 'post', `/work-downtime/${id}/void`, {
          reason: 'Entered in error',
        }),
        call(maya, 'post', `/work-downtime/${id}/cause`, {
          cause: 'EXTERNAL',
        }),
      ]);
      expect(attempts.map((a) => a.status)).toEqual([403, 403, 403, 403]);
      expect(attempts[0].body.errorCode ?? attempts[0].body.code).toBe(
        'WORK_DOWNTIME_SELF_REVIEW',
      );
      const after = await call(hana, 'get', `/work-downtime/${id}`);
      expect(after.body).toMatchObject({
        status: 'ACTIVE',
        cause: 'UNDETERMINED',
        ongoing: true,
      });
      // Someone it does not name can: the review is for a person who is not a party.
      expect(
        (
          await call(hana, 'post', `/work-downtime/${id}/void`, {
            reason: 'Test cleanup',
          })
        ).status,
      ).toBe(201);
    });

    it('closes an ongoing outage once, refuses a bad end, and a void is final', async () => {
      const id = await record(hana, {
        startsAt: at('2026-03-13', '08:00'),
        employeeIds: [emp.ana],
      });
      const open = await call(hana, 'get', `/work-downtime/${id}`);
      expect(open.body.ongoing).toBe(true);
      expect(
        (
          await call(hana, 'patch', `/work-downtime/${id}`, {
            endsAt: at('2026-03-13', '07:00'),
          })
        ).status,
      ).toBe(400);
      expect(
        (await call(hana, 'patch', `/work-downtime/${id}`, {})).status,
      ).toBe(400);
      const closed = await call(hana, 'patch', `/work-downtime/${id}`, {
        endsAt: at('2026-03-13', '09:30'),
      });
      expect(closed.status).toBe(200);
      expect(closed.body).toMatchObject({
        ongoing: false,
        durationMinutes: 90,
        version: 1,
      });
      const voided = await call(hana, 'post', `/work-downtime/${id}/void`, {
        reason: 'Entered against the wrong asset',
      });
      expect(voided.status).toBe(201);
      expect(voided.body.status).toBe('VOIDED');
      expect(
        (
          await call(hana, 'post', `/work-downtime/${id}/void`, {
            reason: 'Again',
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await call(hana, 'patch', `/work-downtime/${id}`, {
            reason: 'Too late to edit',
          })
        ).status,
      ).toBe(409);
      expect(await prisma.workDowntimeEvent.count({ where: { id } })).toBe(1);
    });

    it('leaks nothing it should not', async () => {
      const list = await call(hana, 'get', '/work-downtime?take=100');
      const text = JSON.stringify(list.body);
      for (const forbidden of [
        'passwordHash',
        'tenantId',
        otherTenantId,
        'refreshToken',
        'password',
      ]) {
        expect(text).not.toContain(forbidden);
      }
    });
  });

  /* ------------------------------------------------ capacity reconciliation */

  describe('net capacity, blocked minutes and recognised effort reconcile', () => {
    let e1: string;
    let e5: string;
    let sheetId: string;

    const utilization = async (employeeId: string) => {
      const res = await call(
        hana,
        'get',
        `/work-utilization?${PERIOD}&employeeId=${employeeId}`,
      );
      expect(res.status).toBe(200);
      return res.body.people[0] as Record<string, number | string>;
    };

    beforeAll(async () => {
      sheetId = (
        await prisma.timesheet.create({
          data: {
            tenantId,
            employeeId: emp.ana,
            periodStart: new Date('2026-03-01'),
            periodEnd: new Date('2026-03-31'),
            month: 3,
            year: 2026,
          },
          select: { id: true },
        })
      ).id;
      // Ana worked and was approved 08:00-12:00 on Tuesday: 240 recognised minutes.
      await prisma.timesheetEntry.create({
        data: {
          tenantId,
          timesheetId: sheetId,
          employeeId: emp.ana,
          date: new Date('2026-03-03'),
          dayOfWeek: 'TUESDAY',
          entryType: 'ON_WORK',
          approvalStatus: 'APPROVED',
          hours: '4.00',
          startTime: new Date(at('2026-03-03', '08:00')),
          endTime: new Date(at('2026-03-03', '12:00')),
        } as never,
      });
      // A blocker on Ana's work, Tuesday 09:00-11:00 (120 minutes), fixed times.
      const item = await task(ana, 'Run the press line');
      const blocker = await raise(ana, item, {
        category: 'EQUIPMENT_OR_SYSTEM_DOWNTIME',
        reason: 'Press 7 down',
      });
      await prisma.workItemBlocker.update({
        where: { id: blocker },
        data: {
          raisedAt: new Date(at('2026-03-03', '09:00')),
          resolvedAt: new Date(at('2026-03-03', '11:00')),
          status: 'RESOLVED',
        },
      });
    });

    it('before any outage: capacity 2,400, recognised 240, blocked 120', async () => {
      expect(await utilization(emp.ana)).toMatchObject({
        capacityMinutes: 2400,
        scheduledMinutes: 2400,
        downtimeMinutes: 0,
        recognisedMinutes: 240,
        blockedMinutes: 120,
        capacityBasis: 'SCHEDULE',
      });
    });

    it('overlapping outages reconcile by union: Tue 10:00-14:00 is 240 off capacity, not 300', async () => {
      // 10:00-13:00 (180) on Press 7 and 12:00-14:00 (120) on its controller: union 240.
      e1 = await record(hana, {
        startsAt: at('2026-03-03', '10:00'),
        endsAt: at('2026-03-03', '13:00'),
        employeeIds: [emp.ana, emp.bo],
        kind: 'EQUIPMENT_FAILURE',
      });
      await record(hana, {
        assetName: 'Press 7 controller',
        kind: 'SYSTEM_OUTAGE',
        startsAt: at('2026-03-03', '12:00'),
        endsAt: at('2026-03-03', '14:00'),
        employeeIds: [emp.ana],
      });
      const ana1 = await utilization(emp.ana);
      expect(ana1).toMatchObject({
        capacityMinutes: 2400 - 240,
        downtimeMinutes: 240,
        // Recognised effort is exactly what it was: an outage is never netted out of it.
        recognisedMinutes: 240,
        // Blocker 09:00-11:00 U outage 10:00-14:00 = 09:00-14:00 = 300.
        blockedMinutes: 300,
      });
      // missing = 2160 - 240 - (300 - 240) = 1860; the 240 outage minutes leave once.
      expect(ana1.missingMinutes).toBe(1860);
      expect(ana1.utilizationPercent).toBe(Math.round((240 / 2160) * 100));
    });

    it('an outage outside the working window costs only the part inside it', async () => {
      // Thursday 07:00-09:00: only 08:00-09:00 is working time (60); blocked sees all 120.
      await record(hana, {
        assetName: 'Chiller',
        kind: 'UTILITY_OR_FACILITY',
        startsAt: at('2026-03-05', '07:00'),
        endsAt: at('2026-03-05', '09:00'),
        employeeIds: [emp.ana],
      });
      expect(await utilization(emp.ana)).toMatchObject({
        capacityMinutes: 2400 - 240 - 60,
        downtimeMinutes: 300,
        recognisedMinutes: 240,
        blockedMinutes: 300 + 120,
      });
    });

    it('a weekend outage removes no capacity but is reported as blocked time', async () => {
      await record(hana, {
        assetName: 'Generator',
        kind: 'PLANNED_MAINTENANCE',
        startsAt: at('2026-03-07', '08:00'),
        endsAt: at('2026-03-07', '16:00'),
        employeeIds: [emp.bo],
      });
      const bo1 = await utilization(emp.bo);
      // Bo: Tuesday 10:00-13:00 (180) from the first outage; Saturday costs nothing.
      expect(bo1).toMatchObject({
        capacityMinutes: 2400 - 180,
        downtimeMinutes: 180,
        recognisedMinutes: 0,
        blockedMinutes: 180 + 480,
      });
      // missing = 2220 - 0 - (660 - 180) = 1740.
      expect(bo1.missingMinutes).toBe(1740);
    });

    it('a voided outage leaves every figure; someone the outage did not name is unchanged', async () => {
      e5 = await record(hana, {
        assetName: 'Dock lift',
        startsAt: at('2026-03-06', '08:00'),
        endsAt: at('2026-03-06', '16:00'),
        employeeIds: [emp.ana],
      });
      expect((await utilization(emp.ana)).capacityMinutes).toBe(
        2400 - 300 - 480,
      );
      expect(
        (
          await call(hana, 'post', `/work-downtime/${e5}/void`, {
            reason: 'Entered in error',
          })
        ).status,
      ).toBe(201);
      expect(await utilization(emp.ana)).toMatchObject({
        capacityMinutes: 2100,
        downtimeMinutes: 300,
      });
      expect(await utilization(emp.cy)).toMatchObject({
        capacityMinutes: 2400,
        downtimeMinutes: 0,
        blockedMinutes: 0,
      });
    });

    it('the sources list names each outage beside effort and still reconciles', async () => {
      const res = await call(
        hana,
        'get',
        `/work-utilization/${emp.ana}/sources?${PERIOD}`,
      );
      expect(res.status).toBe(200);
      expect(res.body.reconciles).toBe(true);
      expect(res.body.figures).toMatchObject({
        downtimeMinutes: 300,
        recognisedMinutes: 240,
      });
      const outages = res.body.rows.filter(
        (r: { kind: string }) => r.kind === 'DOWNTIME',
      );
      expect(outages).toHaveLength(3);
      expect(
        outages.every(
          (r: { countedMinutes: number; overlapDecision: string }) =>
            r.countedMinutes === 0 && r.overlapDecision === 'REDUCES_CAPACITY',
        ),
      ).toBe(true);
      expect(
        outages
          .map((r: { minutes: number }) => r.minutes)
          .sort((a: number, b: number) => a - b),
      ).toEqual([120, 120, 180]);
    });

    it('workload capacity reads the same figure utilization does, with and without the outage', async () => {
      // Ana carries estimated work, so she appears in the workload list at all.
      await prisma.workItem.create({
        data: {
          tenantId,
          kind: 'TASK',
          title: `Workload fixture ${suffix}`,
          status: 'IN_PROGRESS',
          ownerEmployeeId: emp.ana,
          contributors: {
            create: [
              {
                tenantId,
                employeeId: emp.ana,
                estimateMinutes: 600,
                actualMinutes: 0,
              },
            ],
          },
        } as never,
      });
      const util = await utilization(emp.ana);
      const load = await call(hana, 'get', `/work-items/workload?${PERIOD}`);
      expect(load.status).toBe(200);
      const row = load.body.people.find(
        (p: { employeeId: string }) => p.employeeId === emp.ana,
      );
      expect(row).toBeDefined();
      // One shared formula: planner, workload and utilization cannot disagree.
      expect(row.netCapacityMinutes).toBe(util.capacityMinutes);
      expect(row.downtimeMinutes).toBe(util.downtimeMinutes);
      expect(row.downtimeMinutes).toBeGreaterThan(0);
      // Someone the outages did not name keeps the full week in workload too.
      const untouched = load.body.people.find(
        (p: { employeeId: string }) => p.employeeId === emp.cy,
      );
      if (untouched) expect(untouched.downtimeMinutes).toBe(0);
    });

    it('the event list and summary report time by cause without reallocating the undetermined', async () => {
      const res = await call(hana, 'get', `/work-downtime/summary?${PERIOD}`);
      expect(res.status).toBe(200);
      // Union of everything in the week: Tue 10:00-14:00 (240) + Thu 07:00-09:00 (120)
      // + Sat 08:00-16:00 (480) = 840; the voided outage is out of it.
      expect(res.body.totalMinutes).toBe(840);
      expect(res.body.events).toBe(4);
      expect(res.body.byCause).toEqual([
        { cause: 'UNDETERMINED', events: 4, minutes: 840 },
      ]);
      const kinds = Object.fromEntries(
        res.body.byKind.map((k: { kind: string; minutes: number }) => [
          k.kind,
          k.minutes,
        ]),
      );
      expect(kinds).toMatchObject({
        EQUIPMENT_FAILURE: 180,
        SYSTEM_OUTAGE: 120,
        UTILITY_OR_FACILITY: 120,
        PLANNED_MAINTENANCE: 480,
      });
      // Maya reaches only Ana and Bo (unit A): the same four events, her own reach.
      expect(
        (await call(maya, 'get', `/work-downtime/summary?${PERIOD}`)).body
          .events,
      ).toBe(4);
      expect(
        (await call(cy, 'get', `/work-downtime/summary?${PERIOD}`)).status,
      ).toBe(403);
      const listed = await call(
        hana,
        'get',
        `/work-downtime?${PERIOD}&status=ACTIVE&kind=EQUIPMENT_FAILURE`,
      );
      expect(listed.body.items.map((e: { id: string }) => e.id)).toEqual([e1]);
      expect(listed.body.items[0].scheduleName).toBe(`Day shift ${suffix}`);
    });

    it('an employee reads their own capacity reduced but is not shown the event list', async () => {
      const own = await call(
        ana,
        'get',
        `/work-utilization?${PERIOD}&employeeId=${emp.ana}`,
      );
      expect(own.status).toBe(200);
      expect(own.body.people[0]).toMatchObject({
        downtimeMinutes: 300,
        capacityMinutes: 2100,
      });
      expect((await call(ana, 'get', '/work-downtime')).status).toBe(403);
    });
  });
  /* ----------------------------------------------- self-reported downtime */

  /*
   * Owner decision: an employee reports their OWN downtime, subject to review. A report
   * waits as PENDING_REVIEW and is in no figure until a reviewer who is not named on it
   * confirms it. Eli's schedule is Monday-Friday 08:00-16:00, so his week has 2,400
   * minutes before any outage.
   *   Wed 10:00-12:00 self-report                        = 120 once confirmed -> 2,280
   *   + Wed 11:00-13:00 recorded by Hana (CONFIRMED)     = union 10:00-13:00 = 180 -> 2,220
   *   + Thu 09:00-17:00 self-report, REJECTED            = counts for nothing -> 2,220
   *     (had it counted it would have cost 420 more: its 08:00-16:00 working overlap is 7h)
   */
  describe('self-reported downtime with review', () => {
    let eli: HttpActor; // SELF, unit A: may only report
    let mia: HttpActor; // unit A manager who also holds report: her own report is named on her
    let eliReport: string;
    let miaReport: string;
    const report = (over: Record<string, unknown> = {}) => ({
      assetName: 'Packing line 2',
      kind: 'EQUIPMENT_FAILURE',
      reason: 'Conveyor jammed',
      startsAt: at('2026-03-04', '10:00'),
      endsAt: at('2026-03-04', '12:00'),
      ...over,
    });
    const utilization = async (employeeId: string) => {
      const res = await call(
        hana,
        'get',
        `/work-utilization?${PERIOD}&employeeId=${employeeId}`,
      );
      expect(res.status).toBe(200);
      return res.body.people[0] as Record<string, number | string>;
    };
    const workloadRow = async (employeeId: string) => {
      const load = await call(hana, 'get', `/work-items/workload?${PERIOD}`);
      expect(load.status).toBe(200);
      return (load.body.people as Array<Record<string, number>>).find(
        (p) => p.employeeId === (employeeId as unknown),
      ) as Record<string, number>;
    };

    beforeAll(async () => {
      const mkReporter = async (
        label: string,
        level: SecurityAccessLevel,
        manager: boolean,
      ) => {
        const made = await scopedActor(prisma, actors, {
          tenantId,
          unit: unitA,
          label,
          suffix,
          keys: [
            ...workKeys,
            'work-downtime.report',
            ...(manager ? downtimeKeys : []),
          ],
          level,
          privileges: rw,
        });
        emp[label] = made.employeeId;
        const role = await prisma.role.findFirstOrThrow({
          where: { tenantId, key: `sa-${label}-${suffix}` },
          select: { id: true },
        });
        await prisma.rolePrivilege.createMany({
          data: [
            SecurityPrivilege.CREATE,
            ...(manager
              ? [SecurityPrivilege.READ, SecurityPrivilege.MANAGE]
              : []),
          ].map((privilege) => ({
            tenantId,
            roleId: role.id,
            entityKey: ENTITY_KEYS.WORK_DOWNTIME,
            privilege,
            accessLevel: level,
          })),
        });
        return made.actor;
      };
      eli = await mkReporter('eli', SecurityAccessLevel.SELF, false);
      mia = await mkReporter('mia', SecurityAccessLevel.BUSINESS_UNIT, true);
      // Eli carries estimated work, so he appears in the workload list at all.
      await prisma.workItem.create({
        data: {
          tenantId,
          kind: 'TASK',
          title: `Eli workload ${suffix}`,
          status: 'IN_PROGRESS',
          ownerEmployeeId: emp.eli,
          contributors: {
            create: [
              {
                tenantId,
                employeeId: emp.eli,
                estimateMinutes: 600,
                actualMinutes: 0,
              },
            ],
          },
        } as never,
      });
    });

    it('an employee reports only their own outage: it names them, waits, and is audited', async () => {
      const made = await call(eli, 'post', '/work-downtime/report', report());
      expect(made.status).toBe(201);
      eliReport = made.body.id as string;
      expect(made.body).toMatchObject({
        reviewStatus: 'PENDING_REVIEW',
        affectedCount: 1,
        reviewedAt: null,
      });
      expect(made.body.affected).toEqual([
        { employeeId: emp.eli, name: expect.any(String) },
      ]);
      const row = await prisma.workDowntimeEvent.findFirstOrThrow({
        where: { id: eliReport, tenantId },
      });
      expect(row.affectedEmployeeIds).toEqual([emp.eli]);
      expect(row.reportedById).toBe(eli.id);
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId,
            entityId: eliReport,
            action: 'WORK_DOWNTIME_REPORTED',
          },
        }),
      ).toBe(1);
    });

    it('refuses naming someone else, setting a status, a future end and a non-employee', async () => {
      for (const extra of [
        { employeeIds: [emp.ana] },
        { workItemIds: [randomUUID()] },
        { reviewStatus: 'CONFIRMED' },
        { assetId: randomUUID() },
      ]) {
        expect(
          (await call(eli, 'post', '/work-downtime/report', report(extra)))
            .status,
        ).toBe(400);
      }
      const future = new Date(Date.now() + 3 * 86_400_000);
      expect(
        (
          await call(
            eli,
            'post',
            '/work-downtime/report',
            report({
              startsAt: new Date(future.getTime() - 3_600_000).toISOString(),
              endsAt: future.toISOString(),
            }),
          )
        ).status,
      ).toBe(400);
      // Ana holds no report privilege at all.
      expect(
        (await call(ana, 'post', '/work-downtime/report', report())).status,
      ).toBe(403);
      expect((await call(ana, 'get', '/work-downtime/mine')).status).toBe(403);
    });

    it('a PENDING report reduces nothing: utilization, workload and sources agree', async () => {
      expect(await utilization(emp.eli)).toMatchObject({
        capacityMinutes: 2400,
        downtimeMinutes: 0,
        blockedMinutes: 0,
      });
      const row = await workloadRow(emp.eli);
      expect(row).toBeDefined();
      expect(row.netCapacityMinutes).toBe(2400);
      expect(row.downtimeMinutes).toBe(0);
      const sources = await call(
        hana,
        'get',
        `/work-utilization/${emp.eli}/sources?${PERIOD}`,
      );
      expect(sources.status).toBe(200);
      expect(
        sources.body.rows.filter(
          (r: { kind: string }) => r.kind === 'DOWNTIME',
        ),
      ).toHaveLength(0);
    });

    it('the reporter sees their own reports and status; others see none of them', async () => {
      const mine = await call(eli, 'get', '/work-downtime/mine');
      expect(mine.status).toBe(200);
      expect(mine.body.items.map((e: { id: string }) => e.id)).toEqual([
        eliReport,
      ]);
      expect(mine.body.items[0].reviewStatus).toBe('PENDING_REVIEW');
      // Mia has her own, and never sees Eli's in her own list.
      const made = await call(mia, 'post', '/work-downtime/report', report());
      expect(made.status).toBe(201);
      miaReport = made.body.id as string;
      const miaMine = await call(mia, 'get', '/work-downtime/mine');
      expect(miaMine.body.items.map((e: { id: string }) => e.id)).toEqual([
        miaReport,
      ]);
      // Eli reads no team list and cannot reach a report by id.
      expect((await call(eli, 'get', '/work-downtime')).status).toBe(403);
      expect(
        (await call(eli, 'get', `/work-downtime/${miaReport}`)).status,
      ).toBe(403);
      // Reviewers in reach find the pending ones through the filter.
      const pending = await call(
        hana,
        'get',
        '/work-downtime?reviewStatus=PENDING_REVIEW&take=100',
      );
      const ids = pending.body.items.map((e: { id: string }) => e.id);
      expect(ids).toEqual(expect.arrayContaining([eliReport, miaReport]));
      expect(JSON.stringify(mine.body)).not.toContain(otherTenantId);
    });

    it('nobody reviews a report that names them or that they filed (403), and tenants stay apart (404)', async () => {
      const own = await call(
        mia,
        'post',
        `/work-downtime/${miaReport}/confirm`,
        {},
      );
      expect(own.status).toBe(403);
      expect(own.body.code ?? own.body.errorCode).toBe(
        'WORK_DOWNTIME_SELF_REVIEW',
      );
      expect(
        (
          await call(mia, 'post', `/work-downtime/${miaReport}/reject`, {
            note: 'Not accurate',
          })
        ).status,
      ).toBe(403);
      // The employee holds no manage privilege.
      expect(
        (await call(eli, 'post', `/work-downtime/${eliReport}/confirm`, {}))
          .status,
      ).toBe(403);
      // Another tenant's reviewer finds nothing.
      expect(
        (
          await call(
            outsider,
            'post',
            `/work-downtime/${eliReport}/confirm`,
            {},
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await prisma.workDowntimeEvent.findFirstOrThrow({
            where: { id: eliReport },
          })
        ).reviewStatus,
      ).toBe('PENDING_REVIEW');
      // A pending report is decided before it is edited.
      expect(
        (
          await call(hana, 'patch', `/work-downtime/${eliReport}`, {
            reason: 'Edited reason',
          })
        ).status,
      ).toBe(409);
      // Someone else reviews Mia's.
      expect(
        (await call(hana, 'post', `/work-downtime/${miaReport}/confirm`, {}))
          .status,
      ).toBe(201);
    });

    it('a pending report that names a reviewer cannot be reviewed by them, whoever filed it', async () => {
      // Defence in depth: the API only writes self-reports, but the rule must hold on the
      // row itself. Eli filed it; it names Mia.
      const seeded = await prisma.workDowntimeEvent.create({
        data: {
          tenantId,
          assetName: 'Seeded',
          kind: 'OTHER',
          reason: 'Names the reviewer',
          startsAt: new Date(at('2026-03-11', '08:00')),
          endsAt: new Date(at('2026-03-11', '09:00')),
          reviewStatus: 'PENDING_REVIEW',
          affectedEmployeeIds: [emp.mia],
          reportedById: eli.id,
        },
        select: { id: true },
      });
      const res = await call(
        mia,
        'post',
        `/work-downtime/${seeded.id}/confirm`,
        {},
      );
      expect(res.status).toBe(403);
      expect(res.body.code ?? res.body.errorCode).toBe(
        'WORK_DOWNTIME_SELF_REVIEW',
      );
      // ...and the reverse: Mia filed it, naming someone else.
      const filed = await prisma.workDowntimeEvent.create({
        data: {
          tenantId,
          assetName: 'Seeded',
          kind: 'OTHER',
          reason: 'Filed by the reviewer',
          startsAt: new Date(at('2026-03-11', '10:00')),
          endsAt: new Date(at('2026-03-11', '11:00')),
          reviewStatus: 'PENDING_REVIEW',
          affectedEmployeeIds: [emp.eli],
          reportedById: mia.id,
        },
        select: { id: true },
      });
      expect(
        (
          await call(mia, 'post', `/work-downtime/${filed.id}/reject`, {
            note: 'Not accurate',
          })
        ).status,
      ).toBe(403);
    });

    it('confirming removes capacity once, by the union with an overlapping recorded outage', async () => {
      // The summary counts confirmed outage time only: the pending report is not in it.
      const summaryOf = async () =>
        (await call(hana, 'get', `/work-downtime/summary?${PERIOD}`)).body as {
          events: number;
          totalMinutes: number;
        };
      const beforeSummary = await summaryOf();
      const confirmed = await call(
        hana,
        'post',
        `/work-downtime/${eliReport}/confirm`,
        {
          note: 'Seen on the floor',
        },
      );
      expect(confirmed.status).toBe(201);
      expect(confirmed.body).toMatchObject({
        reviewStatus: 'CONFIRMED',
        reviewNote: 'Seen on the floor',
      });
      expect(await utilization(emp.eli)).toMatchObject({
        capacityMinutes: 2280,
        downtimeMinutes: 120,
      });
      const afterSummary = await summaryOf();
      expect(afterSummary.events).toBe(beforeSummary.events + 1);
      expect(afterSummary.totalMinutes).toBeGreaterThanOrEqual(
        beforeSummary.totalMinutes,
      );
      await record(hana, {
        startsAt: at('2026-03-04', '11:00'),
        endsAt: at('2026-03-04', '13:00'),
        employeeIds: [emp.eli],
      });
      expect(await utilization(emp.eli)).toMatchObject({
        capacityMinutes: 2220,
        downtimeMinutes: 180,
      });
      const row = await workloadRow(emp.eli);
      expect(row.netCapacityMinutes).toBe(2220);
      expect(row.downtimeMinutes).toBe(180);
      // A second decision, and an edit of a reviewed report, are refused.
      expect(
        (await call(hana, 'post', `/work-downtime/${eliReport}/confirm`, {}))
          .status,
      ).toBe(409);
      expect(
        (
          await call(hana, 'post', `/work-downtime/${eliReport}/reject`, {
            note: 'Changed my mind',
          })
        ).status,
      ).toBe(409);
      const edit = await call(hana, 'patch', `/work-downtime/${eliReport}`, {
        reason: 'Edited reason',
      });
      expect(edit.status).toBe(409);
      expect(edit.body.code ?? edit.body.errorCode).toBe(
        'WORK_DOWNTIME_REVIEWED',
      );
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId,
            entityId: eliReport,
            action: 'WORK_DOWNTIME_CONFIRMED',
          },
        }),
      ).toBe(1);
    });

    it('rejecting needs a note, leaves capacity unchanged and shows the reporter why', async () => {
      const second = await call(
        eli,
        'post',
        '/work-downtime/report',
        report({
          startsAt: at('2026-03-05', '09:00'),
          endsAt: at('2026-03-05', '17:00'),
        }),
      );
      expect(second.status).toBe(201);
      const id = second.body.id as string;
      expect(
        (await call(maya, 'post', `/work-downtime/${id}/reject`, {})).status,
      ).toBe(400);
      expect(
        (
          await call(maya, 'post', `/work-downtime/${id}/reject`, {
            note: 'no',
          })
        ).status,
      ).toBe(400);
      // Maya manages Eli's unit, so a manager in reach may decide.
      const rejected = await call(maya, 'post', `/work-downtime/${id}/reject`, {
        note: 'Line ran all day',
      });
      expect(rejected.status).toBe(201);
      expect(rejected.body.reviewStatus).toBe('REJECTED');
      expect(await utilization(emp.eli)).toMatchObject({
        capacityMinutes: 2220,
        downtimeMinutes: 180,
      });
      const mine = await call(
        eli,
        'get',
        '/work-downtime/mine?reviewStatus=REJECTED',
      );
      expect(mine.body.items).toHaveLength(1);
      expect(mine.body.items[0]).toMatchObject({
        id,
        reviewStatus: 'REJECTED',
        reviewNote: 'Line ran all day',
      });
      expect(
        await prisma.auditLog.count({
          where: { tenantId, entityId: id, action: 'WORK_DOWNTIME_REJECTED' },
        }),
      ).toBe(1);
      // Immutable except void, and a void is still allowed.
      expect(
        (
          await call(maya, 'patch', `/work-downtime/${id}`, {
            reason: 'Edited reason',
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await call(maya, 'post', `/work-downtime/${id}/void`, {
            reason: 'Entered in error',
          })
        ).status,
      ).toBe(201);
    });

    it('a record a manager makes is CONFIRMED at once, and nothing leaks', async () => {
      const id = await record(hana, {
        startsAt: at('2026-03-10', '08:00'),
        endsAt: at('2026-03-10', '09:00'),
        employeeIds: [emp.bo],
      });
      expect(
        (await call(hana, 'get', `/work-downtime/${id}`)).body.reviewStatus,
      ).toBe('CONFIRMED');
      const text = JSON.stringify(
        (await call(eli, 'get', '/work-downtime/mine')).body,
      );
      for (const forbidden of [
        'passwordHash',
        'tenantId',
        otherTenantId,
        'refreshToken',
        'password',
      ]) {
        expect(text).not.toContain(forbidden);
      }
    });
  });
});
