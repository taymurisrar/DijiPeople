/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call -- supertest response bodies are untyped JSON; assertions read them directly. */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TenantSettingsResolverService } from '../src/modules/tenant-settings/tenant-settings-resolver.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';

/**
 * DP-MASTER WP-22.S1 (ITEM-0261, ITEM-0263) and WP-18.S2 (thresholds screen) read
 * models, against a real database, real guards, real HTTP: the DLP review names
 * the employee inside the caller's employee scope (an out-of-scope or foreign
 * employee stays unnamed), the employee-draft screen names its recruitment
 * sources inside the tenant, and the thresholds read reports value, default and
 * range per tenant.
 */
describeWithDatabase()(
  'display labels and thresholds read models (e2e, DB)',
  () => {
    jest.setTimeout(600_000);

    let moduleRef: TestingModule;
    let app: INestApplication;
    let prisma: PrismaService;
    let fixtures: DbFixtures;
    let actors: HttpActors;
    const suffix = randomUUID().slice(0, 6);

    let tenantA: string;
    let tenantB: string;
    let unitA1: string;
    let unitA2: string;
    let unitB: string;
    let reviewerTenantWide: HttpActor;
    let reviewerUnit: HttpActor;
    let noPermission: HttpActor;
    let settingsReader: HttpActor;
    let settingsWriter: HttpActor;
    let tenantBReviewer: HttpActor;
    let empInUnit1: string;
    let empInUnit2: string;
    let empForeign: string;
    let draftEmployeeId: string;
    let outsideDraftId: string;
    let crossTenantDraftId: string;
    let ruleId: string;
    const sourceIds: { candidate: string; job: string; application: string } = {
      candidate: '',
      job: '',
      application: '',
    };

    const get = (actor: HttpActor | null, path: string) => {
      const call = request(app.getHttpServer() as App).get(path);
      return actor ? call.set('Authorization', `Bearer ${actor.token}`) : call;
    };

    async function grantedActor(
      tenantId: string,
      unit: string,
      label: string,
      keys: string[],
      privileges: Array<{
        entityKey: string;
        privilege: SecurityPrivilege;
        level: SecurityAccessLevel;
      }>,
    ) {
      const actor = await actors.tenantUser(tenantId, unit, label);
      const role = await prisma.role.create({
        data: { tenantId, key: `lbl-${label}-${suffix}`, name: `Lbl ${label}` },
        select: { id: true },
      });
      for (const key of keys) {
        const permission = await prisma.permission.upsert({
          where: { tenantId_key: { tenantId, key } },
          update: {},
          create: { tenantId, key, name: `${key} (${suffix})` },
          select: { id: true },
        });
        await prisma.rolePermission.create({
          data: { tenantId, roleId: role.id, permissionId: permission.id },
        });
      }
      await prisma.rolePrivilege.createMany({
        data: privileges.map((p) => ({
          tenantId,
          roleId: role.id,
          entityKey: p.entityKey,
          privilege: p.privilege,
          accessLevel: p.level,
        })),
      });
      await prisma.userRole.create({
        data: { tenantId, userId: actor.id, roleId: role.id },
      });
      return actor;
    }

    const employee = (
      tenantId: string,
      unit: string,
      code: string,
      first: string,
      last: string,
    ) =>
      prisma.employee.create({
        data: {
          tenantId,
          employeeCode: code,
          firstName: first,
          lastName: last,
          phone: '0',
          hireDate: new Date('2024-01-01'),
          businessUnitId: unit,
          employmentStatus: 'ACTIVE',
        },
        select: { id: true },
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
      app.useGlobalFilters(app.get(HttpExceptionFilter));
      await app.init();
      prisma = app.get(PrismaService);
      fixtures = new DbFixtures(prisma, 'lbl');
      actors = new HttpActors(app, suffix);

      tenantA = (await fixtures.createTenant('lbla')).id;
      tenantB = (await fixtures.createTenant('lblb')).id;
      const orgA = await fixtures.createOrganization(tenantA);
      const orgB = await fixtures.createOrganization(tenantB);
      unitA1 = await fixtures.createBusinessUnit(tenantA, orgA, 'a1');
      unitA2 = await fixtures.createBusinessUnit(tenantA, orgA, 'a2');
      unitB = await fixtures.createBusinessUnit(tenantB, orgB, 'b');

      const R = SecurityPrivilege.READ;
      const dlpPrivs = (level: SecurityAccessLevel) => [
        {
          entityKey: ENTITY_KEYS.AGENT,
          privilege: R,
          level: SecurityAccessLevel.TENANT,
        },
        { entityKey: ENTITY_KEYS.EMPLOYEES, privilege: R, level },
      ];
      reviewerTenantWide = await grantedActor(
        tenantA,
        unitA1,
        'rev-tenant',
        ['dlp.review'],
        dlpPrivs(SecurityAccessLevel.TENANT),
      );
      reviewerUnit = await grantedActor(
        tenantA,
        unitA1,
        'rev-unit',
        ['dlp.review'],
        dlpPrivs(SecurityAccessLevel.BUSINESS_UNIT),
      );
      noPermission = await grantedActor(tenantA, unitA1, 'nobody', [], []);
      tenantBReviewer = await grantedActor(
        tenantB,
        unitB,
        'rev-b',
        ['dlp.review'],
        dlpPrivs(SecurityAccessLevel.TENANT),
      );
      settingsReader = await grantedActor(
        tenantA,
        unitA1,
        'set-read',
        ['settings.read'],
        [
          {
            entityKey: ENTITY_KEYS.SETTINGS,
            privilege: R,
            level: SecurityAccessLevel.TENANT,
          },
        ],
      );
      settingsWriter = await grantedActor(
        tenantA,
        unitA1,
        'set-write',
        ['settings.read', 'settings.update'],
        [
          {
            entityKey: ENTITY_KEYS.SETTINGS,
            privilege: R,
            level: SecurityAccessLevel.TENANT,
          },
          {
            entityKey: ENTITY_KEYS.SETTINGS,
            privilege: SecurityPrivilege.CONFIGURE,
            level: SecurityAccessLevel.TENANT,
          },
        ],
      );

      // The reviewer's own business unit needs the reviewer to belong to it: the
      // unit-scoped reviewer reaches unit A1 only.
      empInUnit1 = (
        await employee(
          tenantA,
          unitA1,
          `E1-${suffix}`,
          'Amina',
          `Khan${suffix}`,
        )
      ).id;
      empInUnit2 = (
        await employee(
          tenantA,
          unitA2,
          `E2-${suffix}`,
          'Bilal',
          `Shah${suffix}`,
        )
      ).id;
      empForeign = (
        await employee(
          tenantB,
          unitB,
          `EB-${suffix}`,
          'Zed',
          `Foreign${suffix}`,
        )
      ).id;

      const base = {
        occurredAt: new Date(),
        contentBytes: 1,
        contentSha256: 'x',
        agentVersion: '1',
        userId: reviewerTenantWide.id,
        sessionId: randomUUID(),
        deviceId: randomUUID(),
      };
      ruleId = (
        await prisma.dlpRule.create({
          data: {
            tenantId: tenantA,
            name: `Rule ${suffix}`,
            sourceAppPatterns: [],
            channelAppPatterns: [],
          },
          select: { id: true },
        })
      ).id;
      for (const [tenantId, employeeId] of [
        [tenantA, empInUnit1],
        [tenantA, empInUnit2],
        // A row in tenant A that points at an employee of tenant B: must never be named.
        [tenantA, empForeign],
      ] as const) {
        await prisma.clipboardCaptureEvent.create({
          data: {
            ...base,
            tenantId,
            employeeId,
            dedupeKey: randomUUID(),
            firedRuleId: ruleId,
          },
        });
        await prisma.dlpAlert.create({
          data: { tenantId, employeeId, ruleId, occurredAt: new Date() },
        });
      }

      const candidate = await prisma.candidate.create({
        data: {
          tenantId: tenantA,
          firstName: 'Cara',
          lastName: `Cand${suffix}`,
          email: `cand-${suffix}@example.invalid`,
          phone: '0',
        },
        select: { id: true },
      });
      const job = await prisma.jobOpening.create({
        data: {
          tenantId: tenantA,
          title: `Analyst ${suffix}`,
          code: `J-${suffix}`,
        },
        select: { id: true },
      });
      const application = await prisma.application.create({
        data: {
          tenantId: tenantA,
          candidateId: candidate.id,
          jobOpeningId: job.id,
        },
        select: { id: true },
      });
      sourceIds.candidate = candidate.id;
      sourceIds.job = job.id;
      sourceIds.application = application.id;
      const draft = await employee(
        tenantA,
        unitA1,
        `D1-${suffix}`,
        'Dara',
        `Draft${suffix}`,
      );
      draftEmployeeId = draft.id;
      await prisma.employee.update({
        where: { id: draft.id },
        data: {
          isDraftProfile: true,
          sourceCandidateId: candidate.id,
          sourceJobOpeningId: job.id,
          sourceApplicationId: application.id,
        },
      });
      const foreignCandidate = await prisma.candidate.create({
        data: {
          tenantId: tenantB,
          firstName: 'Fay',
          lastName: `ForeignCand${suffix}`,
          email: `fc-${suffix}@example.invalid`,
          phone: '0',
        },
        select: { id: true },
      });
      crossTenantDraftId = (
        await employee(
          tenantA,
          unitA1,
          `D3-${suffix}`,
          'Cross',
          `Draft${suffix}`,
        )
      ).id;
      await prisma.employee.update({
        where: { id: crossTenantDraftId },
        data: { isDraftProfile: true, sourceCandidateId: foreignCandidate.id },
      });
      outsideDraftId = (
        await employee(tenantA, unitA2, `D2-${suffix}`, 'Out', `Draft${suffix}`)
      ).id;
    });

    afterAll(async () => {
      try {
        for (const tenantId of [tenantA, tenantB]) {
          await prisma.dlpAlert.deleteMany({ where: { tenantId } });
          await prisma.dlpRule.deleteMany({ where: { tenantId } });
          await prisma.clipboardCaptureEvent.deleteMany({
            where: { tenantId },
          });
          await prisma.application.deleteMany({ where: { tenantId } });
          await prisma.candidate.deleteMany({ where: { tenantId } });
          await prisma.jobOpening.deleteMany({ where: { tenantId } });
          await prisma.tenantSetting.deleteMany({ where: { tenantId } });
          await prisma.employee.deleteMany({ where: { tenantId } });
        }
        await actors.cleanup();
        await fixtures.cleanup();
      } finally {
        await app.close();
      }
    });

    describe('DLP review names the employee (ITEM-0261)', () => {
      const named = (rows: any[], id: string) =>
        rows.find((r) => r.employeeId === id);

      it.each(['alerts', 'clipboard-events'])(
        '%s: tenant-wide reviewer sees tenant names, never a foreign one',
        async (route) => {
          const res = await get(reviewerTenantWide, `/agent/dlp/${route}`);
          expect(res.status).toBe(200);
          expect(named(res.body, empInUnit1)).toMatchObject({
            employeeName: `Amina Khan${suffix}`,
            employeeCode: `E1-${suffix}`,
          });
          expect(named(res.body, empInUnit2).employeeName).toBe(
            `Bilal Shah${suffix}`,
          );
          // The id belongs to tenant B: the join is tenant-scoped, so no name leaks.
          expect(named(res.body, empForeign)).toMatchObject({
            employeeName: null,
            employeeCode: null,
          });
          expect(JSON.stringify(res.body)).not.toContain('Foreign');
          // The rule is named, never left as an id.
          expect(named(res.body, empInUnit1).ruleName).toBe(`Rule ${suffix}`);
        },
      );

      it.each(['alerts', 'clipboard-events'])(
        '%s: a unit-scoped reviewer sees the row but only names inside the unit',
        async (route) => {
          const res = await get(reviewerUnit, `/agent/dlp/${route}`);
          expect(res.status).toBe(200);
          expect(res.body).toHaveLength(3); // the rows themselves are not hidden
          expect(named(res.body, empInUnit1).employeeName).toBe(
            `Amina Khan${suffix}`,
          );
          expect(named(res.body, empInUnit2)).toMatchObject({
            employeeName: null,
            employeeCode: null,
          });
          expect(JSON.stringify(res.body)).not.toContain(`Shah${suffix}`);
        },
      );

      it('does not show tenant A people to a tenant B reviewer', async () => {
        const res = await get(tenantBReviewer, '/agent/dlp/alerts');
        expect(res.status).toBe(200);
        expect(res.body).toEqual([]);
      });

      it('refuses a caller without dlp.review', async () => {
        expect((await get(noPermission, '/agent/dlp/alerts')).status).toBe(403);
        expect((await get(null, '/agent/dlp/alerts')).status).toBe(401);
      });
    });

    describe('employee draft names its recruitment sources (ITEM-0263)', () => {
      const path = (id: string) =>
        `/applications/draft-employees/${id}/source-labels`;
      const readers = () => [reviewerTenantWide];

      let recruiter: HttpActor;
      let recruiterUnit: HttpActor;
      beforeAll(async () => {
        const privs = (level: SecurityAccessLevel) => [
          {
            entityKey: ENTITY_KEYS.JOBS,
            privilege: SecurityPrivilege.READ,
            level: SecurityAccessLevel.TENANT,
          },
          {
            entityKey: ENTITY_KEYS.EMPLOYEES,
            privilege: SecurityPrivilege.READ,
            level,
          },
        ];
        recruiter = await grantedActor(
          tenantA,
          unitA1,
          'recruiter',
          ['recruitment.read'],
          privs(SecurityAccessLevel.TENANT),
        );
        recruiterUnit = await grantedActor(
          tenantA,
          unitA1,
          'recruiter-unit',
          ['recruitment.read'],
          privs(SecurityAccessLevel.BUSINESS_UNIT),
        );
      });

      it('returns names, not ids', async () => {
        const res = await get(recruiter, path(draftEmployeeId));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
          candidate: `Cara Cand${suffix}`,
          job: `Analyst ${suffix} (J-${suffix})`,
          application: `Cara Cand${suffix} - Analyst ${suffix}`,
        });
        for (const id of Object.values(sourceIds)) {
          expect(JSON.stringify(res.body)).not.toContain(id);
        }
      });

      it('returns nothing for a draft the caller cannot read, and 404s a foreign id', async () => {
        expect((await get(recruiterUnit, path(draftEmployeeId))).status).toBe(
          200,
        );
        expect((await get(recruiterUnit, path(outsideDraftId))).status).toBe(
          404,
        );
        expect((await get(recruiter, path(empForeign))).status).toBe(404);
        expect(readers()).toHaveLength(1);
      });

      it('never names a source record that belongs to another tenant', async () => {
        const res = await get(recruiter, path(crossTenantDraftId));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
          candidate: null,
          job: null,
          application: null,
        });
        expect(JSON.stringify(res.body)).not.toContain('ForeignCand');
      });

      it('refuses a caller without recruitment access', async () => {
        expect((await get(noPermission, path(draftEmployeeId))).status).toBe(
          403,
        );
      });
    });

    describe('thresholds read model (WP-18.S2 screen)', () => {
      const resolver = () => app.get(TenantSettingsResolverService);
      const write = (actor: HttpActor, key: string, value: unknown) =>
        request(app.getHttpServer() as App)
          .patch('/tenant-settings/system')
          .set('Authorization', `Bearer ${actor.token}`)
          .send({ updates: [{ category: 'system', key, value }] });

      it('reports value, default and range for the five alert thresholds', async () => {
        const res = await get(
          settingsReader,
          '/tenant-settings/work-operations-thresholds',
        );
        expect(res.status).toBe(200);
        expect(res.body.items.map((i: any) => i.key)).toEqual([
          'workOpsOvertimePercent',
          'workOpsOvertimeMinDays',
          'workOpsMissingTimePercent',
          'workOpsMissingTimeMinCapacityMinutes',
          'workOpsOverAllocationPercent',
        ]);
        expect(res.body.items[0]).toEqual({
          key: 'workOpsOvertimePercent',
          value: 10,
          defaultValue: 10,
          min: 1,
          max: 100,
        });
      });

      it('refuses a reader the write, refuses out-of-range, then saves, resets, and keeps tenants apart', async () => {
        expect(
          (await write(settingsReader, 'workOpsOvertimePercent', 20)).status,
        ).toBe(403);
        expect(
          (await write(settingsWriter, 'workOpsOvertimePercent', 0)).status,
        ).toBe(400);
        expect(
          (await write(settingsWriter, 'workOpsOvertimePercent', 101)).status,
        ).toBe(400);
        expect(
          (await write(settingsWriter, 'workOpsOvertimePercent', 12.5)).status,
        ).toBe(400);

        expect(
          (await write(settingsWriter, 'workOpsOvertimePercent', 25)).status,
        ).toBe(200);
        resolver().invalidateTenantCache(tenantA);
        const after = await get(
          settingsReader,
          '/tenant-settings/work-operations-thresholds',
        );
        expect(after.body.items[0].value).toBe(25);
        expect(after.body.items[0].defaultValue).toBe(10);

        // Another tenant still sees the default.
        const otherReader = await grantedActor(
          tenantB,
          unitB,
          'set-read-b',
          ['settings.read'],
          [
            {
              entityKey: ENTITY_KEYS.SETTINGS,
              privilege: SecurityPrivilege.READ,
              level: SecurityAccessLevel.TENANT,
            },
          ],
        );
        const other = await get(
          otherReader,
          '/tenant-settings/work-operations-thresholds',
        );
        expect(other.body.items[0].value).toBe(10);

        // Reset = write the default back through the same bounded update.
        expect(
          (await write(settingsWriter, 'workOpsOvertimePercent', 10)).status,
        ).toBe(200);
        const reset = await get(
          settingsReader,
          '/tenant-settings/work-operations-thresholds',
        );
        expect(reset.body.items[0].value).toBe(10);

        const audit = await prisma.auditLog.findMany({
          where: { tenantId: tenantA, action: 'TENANT_SETTINGS_UPDATED' },
        });
        expect(audit.length).toBeGreaterThanOrEqual(2);
      });

      it('needs the matrix privilege as well as the legacy key', async () => {
        const legacyOnly = await grantedActor(
          tenantA,
          unitA1,
          'set-legacy',
          ['settings.read'],
          [],
        );
        expect(
          (await get(legacyOnly, '/tenant-settings/work-operations-thresholds'))
            .status,
        ).toBe(403);
      });

      it('refuses a caller without settings.read, and an anonymous one', async () => {
        expect(
          (
            await get(
              noPermission,
              '/tenant-settings/work-operations-thresholds',
            )
          ).status,
        ).toBe(403);
        expect(
          (await get(null, '/tenant-settings/work-operations-thresholds'))
            .status,
        ).toBe(401);
      });
    });
  },
);
