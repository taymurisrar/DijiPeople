/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped JSON */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * BUG-4786. The Route dialog on a blocker needs teams, and the general teams list
 * needs a permission most roles lack. The work module answers for itself: the teams
 * the caller may route THIS blocker to, within their own reach, plus server-derived
 * action flags on every blocker payload. Real database, real guards, real HTTP.
 *
 * Reach, by hand: ana (SELF, unit A) owns the work; bo (SELF, unit A) is on
 * Facilities; cy (SELF, unit B) is on Maintenance; maya manages unit A (so she
 * reaches ana and bo, hence Facilities and nothing else); hana is tenant-wide.
 */
describeWithDatabase()(
  'Blocker route-team lookup and action flags (e2e)',
  () => {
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
    let teamM: string;
    let teamF: string;
    let teamZ: string;
    let ana: HttpActor;
    let bo: HttpActor;
    let cy: HttpActor;
    let maya: HttpActor;
    let hana: HttpActor;
    let reader: HttpActor;
    let outsider: HttpActor;
    let blockerId: string;
    let itemId: string;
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
    const rw = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];
    const teamsFor = async (actor: HttpActor, query = '') => {
      const res = await call(
        actor,
        'get',
        `/work-blockers/route-teams?blockerId=${blockerId}${query}`,
      );
      expect(res.status).toBe(200);
      return (res.body.items as Array<{ id: string; name: string }>).map(
        (t) => t.name,
      );
    };
    const flagsFor = async (actor: HttpActor) => {
      const res = await call(
        actor,
        'get',
        `/work-blockers?workItemId=${itemId}`,
      );
      expect(res.status).toBe(200);
      return res.body.items.find((b: { id: string }) => b.id === blockerId);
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
      prisma = app.get(PrismaService);
      fixtures = new DbFixtures(prisma, 'wrtm');
      actors = new HttpActors(app, suffix);
      const tenant = await fixtures.createTenant('wrtm');
      tenantId = tenant.id;
      const org = await fixtures.createOrganization(tenantId);
      unitA = await fixtures.createBusinessUnit(tenantId, org);
      unitB = await fixtures.createBusinessUnit(tenantId, org, 'other');
      const mkTeam = async (name: string, isActive = true) =>
        (
          await prisma.team.create({
            data: {
              tenantId,
              name: `${name} ${suffix}`,
              key: `${name.toLowerCase()}-${suffix}`,
              isActive,
            },
            select: { id: true },
          })
        ).id;
      teamM = await mkTeam('Maintenance');
      teamF = await mkTeam('Facilities');
      teamZ = await mkTeam('Zeta');
      await mkTeam('Retired', false);

      const mk = async (
        label: string,
        unit: string,
        level: SecurityAccessLevel,
        teamId?: string,
        keys: string[] = workKeys,
      ) => {
        const made = await scopedActor(prisma, actors, {
          tenantId,
          unit,
          label,
          suffix,
          keys,
          level,
          privileges: rw,
          employee: teamId ? { teamId } : {},
        });
        if (teamId) {
          await prisma.teamMember.create({
            data: { tenantId, teamId, userId: made.actor.id },
          });
        }
        return made.actor;
      };
      ana = await mk('ana', unitA, SecurityAccessLevel.SELF);
      bo = await mk('bo', unitA, SecurityAccessLevel.SELF, teamF);
      cy = await mk('cy', unitB, SecurityAccessLevel.SELF, teamM);
      maya = await mk('maya', unitA, SecurityAccessLevel.BUSINESS_UNIT);
      hana = await mk('hana', unitA, SecurityAccessLevel.TENANT);
      reader = await mk(
        'reader',
        unitA,
        SecurityAccessLevel.TENANT,
        undefined,
        ['work-items.read'],
      );

      const other = await fixtures.createTenant('wrtmx');
      otherTenantId = other.id;
      const orgX = await fixtures.createOrganization(other.id);
      const unitX = await fixtures.createBusinessUnit(other.id, orgX);
      outsider = (
        await scopedActor(prisma, actors, {
          tenantId: other.id,
          unit: unitX,
          label: 'outsider',
          suffix,
          keys: workKeys,
          level: SecurityAccessLevel.TENANT,
          privileges: rw,
        })
      ).actor;
      await prisma.team.create({
        data: {
          tenantId: other.id,
          name: `Foreign ${suffix}`,
          key: `foreign-${suffix}`,
        },
      });

      const made = await call(ana, 'post', '/work-items', {
        kind: 'TASK',
        title: 'Line 3 is stopped',
      });
      itemId = made.body.id as string;
      await call(ana, 'post', `/work-items/${itemId}/transition`, {
        to: 'IN_PROGRESS',
      });
      const raised = await call(ana, 'post', `/work-items/${itemId}/blockers`, {
        category: 'EQUIPMENT_OR_SYSTEM_DOWNTIME',
        reason: 'Conveyor motor tripped',
      });
      expect(raised.status).toBe(201);
      blockerId = raised.body.id as string;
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
          prisma.workBlockerReroute.deleteMany({
            where: { tenantId: tenants },
          }),
        );
        await attempt('blockers', () =>
          prisma.workItemBlocker.deleteMany({ where: { tenantId: tenants } }),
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
        await attempt('actors', () => actors.cleanup());
        await attempt('fixtures', () => fixtures.cleanup());
      } finally {
        await app.close();
      }
      if (failures.length) throw new Error(failures.join('\n'));
    });

    describe('GET /work-blockers/route-teams', () => {
      it('gives the owner only teams within their own reach: none, here', async () => {
        expect(await teamsFor(ana)).toEqual([]);
      });

      it('gives a unit manager only the teams of the people they reach', async () => {
        // maya reaches ana (no team) and bo (Facilities). Not cy (unit B, Maintenance),
        // not the empty Zeta team, and never the retired team.
        expect(await teamsFor(maya)).toEqual([`Facilities ${suffix}`]);
      });

      it('gives a tenant-wide reader every active team, and honours a name search', async () => {
        expect(await teamsFor(hana)).toEqual([
          `Facilities ${suffix}`,
          `Maintenance ${suffix}`,
          `Zeta ${suffix}`,
        ]);
        expect(await teamsFor(hana, '&q=zet')).toEqual([`Zeta ${suffix}`]);
        expect(await teamsFor(hana, '&take=2')).toHaveLength(2);
      });

      it('returns id and name only, never another tenant team', async () => {
        const res = await call(
          hana,
          'get',
          `/work-blockers/route-teams?blockerId=${blockerId}`,
        );
        for (const team of res.body.items) {
          expect(Object.keys(team).sort()).toEqual(['id', 'name']);
          expect(team.name).not.toContain('Foreign');
        }
      });

      it('answers 404 to someone who cannot see the blocker, as the route action does', async () => {
        expect(
          (
            await call(
              bo,
              'get',
              `/work-blockers/route-teams?blockerId=${blockerId}`,
            )
          ).status,
        ).toBe(404);
        expect(
          (
            await call(
              outsider,
              'get',
              `/work-blockers/route-teams?blockerId=${blockerId}`,
            )
          ).status,
        ).toBe(404);
      });

      it('is refused to a caller without work-items.write, and validates its query', async () => {
        expect(
          (
            await call(
              reader,
              'get',
              `/work-blockers/route-teams?blockerId=${blockerId}`,
            )
          ).status,
        ).toBe(403);
        expect(
          (await call(hana, 'get', '/work-blockers/route-teams')).status,
        ).toBe(400);
        expect(
          (
            await call(
              hana,
              'get',
              `/work-blockers/route-teams?blockerId=${blockerId}&tenantId=${tenantId}`,
            )
          ).status,
        ).toBe(400);
      });

      it('a team in the picker is one the route action accepts', async () => {
        const [name] = await teamsFor(maya);
        expect(name).toBe(`Facilities ${suffix}`);
        const res = await call(
          maya,
          'post',
          `/work-blockers/${blockerId}/route`,
          {
            teamId: teamF,
            reason: 'Facilities owns the conveyor',
          },
        );
        expect(res.status).toBe(201);
      });
    });

    describe('server-derived action flags', () => {
      it('the owner and an in-reach manager may manage and route an open blocker', async () => {
        expect(await flagsFor(ana)).toMatchObject({
          canManage: true,
          canRoute: true,
          canWork: true,
        });
        expect(await flagsFor(maya)).toMatchObject({
          canManage: true,
          canRoute: true,
        });
        expect(await flagsFor(hana)).toMatchObject({ canManage: true });
      });

      it('a routed-team member works it but may not manage or route it', async () => {
        // The blocker now sits with Facilities, so bo (on Facilities) can see it.
        expect(await flagsFor(bo)).toMatchObject({
          canManage: false,
          canRoute: false,
          canWork: true,
        });
        const refused = await call(
          bo,
          'post',
          `/work-blockers/${blockerId}/route`,
          {
            teamId: teamM,
            reason: 'Pass it on',
          },
        );
        expect(refused.status).toBe(403);
        // The picker is the route action's own question: the same member is told why.
        const picker = await call(
          bo,
          'get',
          `/work-blockers/route-teams?blockerId=${blockerId}`,
        );
        expect(picker.status).toBe(403);
        expect(picker.body.code ?? picker.body.errorCode).toBe(
          'WORK_BLOCKER_MANAGE_RESTRICTED',
        );
      });

      it('a blocker nobody may act on offers nothing once it is closed', async () => {
        const closed = await call(
          ana,
          'post',
          `/work-blockers/${blockerId}/resolve`,
          {
            resolution: 'Motor replaced',
          },
        );
        expect(closed.status).toBe(201);
        expect(await flagsFor(ana)).toMatchObject({
          canManage: true,
          canRoute: false,
          canWork: false,
        });
        expect(await flagsFor(bo)).toMatchObject({ canWork: false });
      });
    });

    it('cy, on another team and unit, never sees the blocker', async () => {
      const list = await call(cy, 'get', '/work-blockers');
      expect(
        list.body.items.some((b: { id: string }) => b.id === blockerId),
      ).toBe(false);
      expect(teamZ).toBeDefined();
    });
  },
);
