/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- supertest response bodies are untyped JSON */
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
import { roleActor } from './helpers/role-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-15.S2 residuals over HTTP against a real database: skills, retainer
 * periods, the overtime premium, and what each role may see. Figures are worked by
 * hand beside their assertions.
 *
 * Pia has no schedule: 480 minutes Monday-Friday. On Tue 2026-12-01 she books
 * 08:00-18:00 = 600 on one project, so overtime is 120; attendance approved 90.
 * Rate 60.00/hour (1.00 a minute), policy multiplier 1.5:
 *   base 600 x 1.00 = 600.00, premium min(120, 90) = 90 x 0.5 = 45.00 -> 645.00.
 */
describeWithDatabase()('Work planning residuals (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let unit: string;
  let pia: HttpActor; // SELF: an employee
  let hana: HttpActor; // employees read+write at business unit: records skills
  let carl: HttpActor; // project-costs.read + projects.read + employees.read (tenant)
  let pat: HttpActor; // projects.read + employees.read (tenant): no project cost
  let adm: HttpActor; // projects write + project-costs manage/read
  let wes: HttpActor; // projects write, no project costs
  let zed: HttpActor; // another tenant
  let projectS: string; // retainer + premium project
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);

  const send = (
    actor: HttpActor,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) => {
    const r = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body ? r.send(body) : r;
  };
  const READ = [SecurityPrivilege.READ];
  const WEEK = 'from=2026-11-30T00:00:00.000Z&to=2026-12-06T00:00:00.000Z';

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
    fixtures = new DbFixtures(prisma, 'wres');
    actors = new HttpActors(app, suffix);

    const tenant = await fixtures.createTenant('wres');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    unit = await fixtures.createBusinessUnit(tenantId, org);

    const scoped = async (
      label: string,
      level: SecurityAccessLevel,
      privileges: SecurityPrivilege[],
      keys: string[],
    ) => {
      const made = await scopedActor(prisma, actors, {
        tenantId,
        unit,
        label,
        suffix,
        keys,
        level,
        privileges,
      });
      emp[label] = made.employeeId;
      return made.actor;
    };
    pia = await scoped('pia', SecurityAccessLevel.SELF, READ, [
      'employees.read',
      'employees.update',
      'work-items.read',
    ]);
    hana = await scoped(
      'hana',
      SecurityAccessLevel.BUSINESS_UNIT,
      [SecurityPrivilege.READ, SecurityPrivilege.WRITE],
      ['employees.read', 'employees.update', 'work-items.read'],
    );
    await scoped('lee', SecurityAccessLevel.SELF, READ, ['employees.read']);

    const role = (
      label: string,
      keys: string[],
      grants: Array<[string, SecurityPrivilege[]]>,
      level?: SecurityAccessLevel,
    ) =>
      roleActor(prisma, actors, {
        tenantId,
        unit,
        label,
        suffix,
        ...(level ? { level } : {}),
        keys,
        grants: grants.map(([entityKey, privileges]) => ({
          entityKey,
          privileges,
        })),
      });
    carl = await role(
      'carl',
      ['projects.read', 'project-costs.read', 'employees.read'],
      [
        [ENTITY_KEYS.PROJECTS, READ],
        [ENTITY_KEYS.PROJECT_COSTS, READ],
        [ENTITY_KEYS.EMPLOYEES, READ],
      ],
    );
    pat = await role(
      'pat',
      ['projects.read', 'employees.read'],
      [
        [ENTITY_KEYS.PROJECTS, READ],
        [ENTITY_KEYS.EMPLOYEES, READ],
      ],
    );
    adm = await role(
      'adm',
      [
        'projects.read',
        'projects.update',
        'project-costs.read',
        'project-costs.manage',
        'employees.read',
      ],
      [
        [
          ENTITY_KEYS.PROJECTS,
          [SecurityPrivilege.READ, SecurityPrivilege.WRITE],
        ],
        [
          ENTITY_KEYS.PROJECT_COSTS,
          [SecurityPrivilege.READ, SecurityPrivilege.MANAGE],
        ],
        [ENTITY_KEYS.EMPLOYEES, READ],
      ],
    );

    wes = await role(
      'wes',
      ['projects.read', 'projects.update', 'employees.read'],
      [
        [
          ENTITY_KEYS.PROJECTS,
          [SecurityPrivilege.READ, SecurityPrivilege.WRITE],
        ],
        [ENTITY_KEYS.EMPLOYEES, READ],
      ],
    );

    const other = await fixtures.createTenant('wres-b');
    otherTenantId = other.id;
    const otherOrg = await fixtures.createOrganization(otherTenantId);
    const otherUnit = await fixtures.createBusinessUnit(
      otherTenantId,
      otherOrg,
    );
    zed = await roleActor(prisma, actors, {
      tenantId: otherTenantId,
      unit: otherUnit,
      label: 'zed',
      suffix,
      keys: [
        'projects.read',
        'projects.update',
        'employees.read',
        'employees.update',
      ],
      grants: [
        {
          entityKey: ENTITY_KEYS.EMPLOYEES,
          privileges: [SecurityPrivilege.READ, SecurityPrivilege.WRITE],
        },
        {
          entityKey: ENTITY_KEYS.PROJECTS,
          privileges: [SecurityPrivilege.READ, SecurityPrivilege.WRITE],
        },
      ],
    });

    projectS = (
      await prisma.project.create({
        data: {
          tenantId,
          name: `Retainer ${suffix}`,
          billingType: 'RETAINER',
          requiredSkills: 'React, SQL',
        } as never,
        select: { id: true },
      })
    ).id;

    // Pia: 10:00 booked on Tue 1 Dec, a COST rate, an approved 90 overtime minutes.
    const sheet = await prisma.timesheet.create({
      data: {
        tenantId,
        employeeId: emp.pia,
        periodStart: new Date('2026-12-01T00:00:00Z'),
        periodEnd: new Date('2026-12-31T00:00:00Z'),
        month: 12,
        year: 2026,
      },
      select: { id: true },
    });
    await prisma.timesheetEntry.create({
      data: {
        tenantId,
        timesheetId: sheet.id,
        employeeId: emp.pia,
        projectId: projectS,
        date: new Date('2026-12-01'),
        dayOfWeek: 'TUESDAY',
        entryType: 'ON_WORK',
        approvalStatus: 'APPROVED',
        hours: '10.00',
        startTime: new Date('2026-12-01T08:00:00Z'),
        endTime: new Date('2026-12-01T18:00:00Z'),
        billableFlag: true,
      } as never,
    });
    await prisma.laborRate.create({
      data: {
        tenantId,
        employeeId: emp.pia,
        kind: 'COST',
        amount: '60',
        currency: 'USD',
        effectiveFrom: new Date('2026-01-01'),
      },
    });
    await prisma.laborRate.create({
      data: {
        tenantId,
        employeeId: emp.pia,
        kind: 'BILLABLE',
        amount: '120',
        currency: 'USD',
        effectiveFrom: new Date('2026-01-01'),
      },
    });
    await prisma.attendanceDay.create({
      data: {
        tenantId,
        employeeId: emp.pia,
        attendanceDate: new Date('2026-12-01'),
        approvedOvertimeMinutes: 90,
      } as never,
    });
  });

  afterAll(async () => {
    try {
      for (const id of [tenantId, otherTenantId]) {
        await prisma.projectRetainer.deleteMany({ where: { tenantId: id } });
        await prisma.employeeSkill.deleteMany({ where: { tenantId: id } });
        await prisma.overtimePolicy.deleteMany({ where: { tenantId: id } });
        await prisma.attendanceDay.deleteMany({ where: { tenantId: id } });
        await prisma.laborRate.deleteMany({ where: { tenantId: id } });
        await prisma.timesheetEntry.deleteMany({ where: { tenantId: id } });
        await prisma.timesheet.deleteMany({ where: { tenantId: id } });
        await prisma.project.deleteMany({ where: { tenantId: id } });
        await prisma.employee.deleteMany({ where: { tenantId: id } });
        await prisma.employmentType.deleteMany({ where: { tenantId: id } });
      }
      await actors.cleanup();
      await fixtures.cleanup();
    } finally {
      await app.close();
    }
  });

  /* -------------------------------------------------------------- skills */

  describe('employee skills', () => {
    let skillId: string;

    it('records a skill, audited, and normalises its name', async () => {
      const res = await send(hana, 'post', '/employee-skills', {
        employeeId: emp.pia,
        skill: '  React  ',
        proficiency: 'ADVANCED',
        effectiveFrom: '2026-01-01',
      });
      expect(res.status).toBe(201);
      expect(res.body.skill).toMatchObject({
        skill: 'react',
        displayName: 'React',
        verificationStatus: 'UNVERIFIED',
        effectiveTo: null,
      });
      skillId = res.body.skill.id;
      const audit = await prisma.auditLog.count({
        where: {
          tenantId,
          entityId: skillId,
          action: 'EMPLOYEE_SKILL_CREATED',
        },
      });
      expect(audit).toBe(1);
    });

    it('refuses an overlapping window for the same skill', async () => {
      const res = await send(hana, 'post', '/employee-skills', {
        employeeId: emp.pia,
        skill: 'react',
        proficiency: 'EXPERT',
        effectiveFrom: '2026-06-01',
      });
      expect(res.status).toBe(409);
    });

    it('lets the employee read their own skills and nobody elses, and write none', async () => {
      const mine = await send(pia, 'get', '/employee-skills/me');
      expect(mine.status).toBe(200);
      expect(mine.body.skills.map((s: { skill: string }) => s.skill)).toEqual([
        'react',
      ]);
      const list = await send(pia, 'get', '/employee-skills');
      expect(list.body.skills).toHaveLength(1);
      const write = await send(pia, 'post', '/employee-skills', {
        employeeId: emp.pia,
        skill: 'sql',
        proficiency: 'EXPERT',
        effectiveFrom: '2026-01-01',
      });
      expect(write.status).toBe(403);
      const edit = await send(pia, 'patch', `/employee-skills/${skillId}`, {
        proficiency: 'EXPERT',
      });
      expect(edit.status).toBe(403);
    });

    it('verifies a skill, and a proficiency change makes it unverified again', async () => {
      const verified = await send(
        hana,
        'post',
        `/employee-skills/${skillId}/verify`,
      );
      expect(verified.status).toBe(201);
      expect(verified.body.skill.verificationStatus).toBe('VERIFIED');
      const changed = await send(hana, 'patch', `/employee-skills/${skillId}`, {
        proficiency: 'EXPERT',
      });
      expect(changed.body.skill).toMatchObject({
        proficiency: 'EXPERT',
        verificationStatus: 'UNVERIFIED',
        verifiedById: null,
      });
      await send(hana, 'post', `/employee-skills/${skillId}/verify`);
    });

    it('is invisible and untouchable across tenants', async () => {
      expect((await send(zed, 'get', '/employee-skills')).body.skills).toEqual(
        [],
      );
      const cross = await send(zed, 'post', '/employee-skills', {
        employeeId: emp.pia,
        skill: 'x',
        proficiency: 'BEGINNER',
        effectiveFrom: '2026-01-01',
      });
      expect(cross.status).toBe(404);
      expect(
        (await send(zed, 'delete', `/employee-skills/${skillId}`)).status,
      ).toBe(404);
    });

    it('feeds the forecast: React held, SQL a named gap, never a zero', async () => {
      // Pia needs an open estimate for the project to have anyone to forecast.
      await prisma.workItem.create({
        data: {
          tenantId,
          kind: 'TASK',
          title: 'Estimated',
          ownerEmployeeId: emp.pia,
          projectId: projectS,
          status: 'OPEN',
          contributors: {
            create: { tenantId, employeeId: emp.pia, estimateMinutes: 480 },
          },
        } as never,
      });
      const res = await send(
        carl,
        'get',
        `/work-planning/projects/${projectS}/forecast?asOf=2026-12-06T10:00:00.000Z`,
      );
      expect(res.status).toBe(200);
      expect(res.body.skills.available).toBe(true);
      const by: Record<string, unknown> = {};
      for (const s of res.body.skills.skills as Array<{ skill: string }>) {
        by[s.skill] = s;
      }
      expect(by.react).toMatchObject({ qualifiedPeople: 1, verifiedPeople: 1 });
      expect(by.sql).toMatchObject({ qualifiedPeople: 0 });
      expect(res.body.skills.gaps).toEqual(['sql']);
    });
  });

  /* ------------------------------------------------------------ retainers */

  describe('retainers', () => {
    let retainerId: string;

    it('refuses a value from someone without project-costs.manage', async () => {
      const refused = await send(
        wes,
        'post',
        `/work-retainer-setup/projects/${projectS}`,
        {
          period: 'MONTHLY',
          anchorDate: '2026-01-01',
          allocatedHours: 20,
          allocatedValue: 1000,
          currency: 'USD',
          effectiveFrom: '2026-01-01',
        },
      );
      // ITEM-0258: every retainer write now needs project-costs.manage at the route,
      // so the permission guard refuses before the service's own check is reached.
      expect(refused.status).toBe(403);
      const res = await send(
        adm,
        'post',
        `/work-retainer-setup/projects/${projectS}`,
        {
          period: 'MONTHLY',
          anchorDate: '2026-01-01',
          allocatedHours: 20,
          allocatedValue: 1000,
          currency: 'USD',
          effectiveFrom: '2026-01-01',
        },
      );
      // adm holds project-costs.manage: allowed.
      expect(res.status).toBe(201);
      retainerId = res.body.retainer.id;
      expect(res.body.retainer).toMatchObject({
        allocatedHours: 20,
        allocatedValue: '1000.00',
        currency: 'USD',
      });
    });

    it('leaves the value out of every route without project-costs.read', async () => {
      const consumption = await send(
        pat,
        'get',
        `/work-retainers/projects/${projectS}/consumption?asOf=2026-12-10`,
      );
      expect(consumption.status).toBe(200);
      const text = JSON.stringify(consumption.body);
      for (const forbidden of [
        'allocatedValue',
        'currency',
        'amount',
        'rate',
        '1000',
      ]) {
        expect(text).not.toContain(forbidden);
      }
      // Dec 2026 period, 1200 minutes allowed, Pia's 600 recognised.
      expect(consumption.body.retainer.balance).toMatchObject({
        available: true,
        allocatedMinutes: 1200,
        consumedMinutes: 600,
        remainingMinutes: 600,
      });
      expect(consumption.body.retainer.period).toMatchObject({
        startsOn: '2026-12-01',
        endsBefore: '2027-01-01',
      });
      const setup = await send(
        pat,
        'get',
        `/work-retainer-setup/projects/${projectS}`,
      );
      expect(setup.status).toBe(200);
      expect(JSON.stringify(setup.body)).not.toContain('allocatedValue');
      const value = await send(
        pat,
        'get',
        `/work-labor-cost/projects/${projectS}/retainer?asOf=2026-12-10`,
      );
      expect(value.status).toBe(403);
    });

    it('shows the value to project-costs.read: 600 billable minutes at 120/h = 1200 against 1000', async () => {
      const res = await send(
        carl,
        'get',
        `/work-labor-cost/projects/${projectS}/retainer?asOf=2026-12-10`,
      );
      expect(res.status).toBe(200);
      expect(res.body.value).toMatchObject({
        available: true,
        currency: 'USD',
        budget: '1000.00',
        cost: '1200.00',
        status: 'EXCEEDED',
      });
      const setup = await send(
        carl,
        'get',
        `/work-retainer-setup/projects/${projectS}`,
      );
      expect(setup.body.retainers[0].allocatedValue).toBe('1000.00');
    });

    it('does not let an employee reach consumption, and is 404 across tenants', async () => {
      expect(
        (
          await send(
            pia,
            'get',
            `/work-retainers/projects/${projectS}/consumption`,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await send(
            zed,
            'get',
            `/work-retainers/projects/${projectS}/consumption`,
          )
        ).status,
      ).toBe(404);
      expect(
        (await send(zed, 'get', `/work-retainer-setup/projects/${projectS}`))
          .status,
      ).toBe(404);
      expect(
        (
          await send(
            zed,
            'delete',
            `/work-retainer-setup/projects/${projectS}/${retainerId}`,
          )
        ).status,
        // ITEM-0258: zed holds no project-costs.manage, so the route refuses first; the
        // cross-tenant 404 of a holder is proved in work-retainer-overtime-residuals.
      ).toBe(403);
    });

    it('is Unavailable with a reason, not zero, when no retainer is in force', async () => {
      const res = await send(
        carl,
        'get',
        `/work-labor-cost/projects/${projectS}/retainer?asOf=2025-06-01`,
      );
      expect(res.body.value).toEqual({
        available: false,
        reason: 'UNAVAILABLE_NO_RETAINER',
      });
    });

    it('refuses an overlapping retainer window and audits changes', async () => {
      const clash = await send(
        adm,
        'post',
        `/work-retainer-setup/projects/${projectS}`,
        {
          period: 'QUARTERLY',
          anchorDate: '2026-07-01',
          allocatedHours: 5,
          effectiveFrom: '2026-07-01',
        },
      );
      expect(clash.status).toBe(409);
      const patch = await send(
        adm,
        'patch',
        `/work-retainer-setup/projects/${projectS}/${retainerId}`,
        { allocatedHours: 30 },
      );
      expect(patch.status).toBe(200);
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId,
            entityId: retainerId,
            action: 'PROJECT_RETAINER_UPDATED',
          },
        }),
      ).toBe(1);
    });
  });

  /* ------------------------------------------------------ overtime premium */

  describe('overtime premium on labor cost', () => {
    const cost = () =>
      send(carl, 'get', `/work-labor-cost/projects/${projectS}?${WEEK}`);

    it('is unchanged for a tenant with no policy: 600.00 and no premium', async () => {
      const res = await cost();
      expect(res.status).toBe(200);
      expect(res.body.cost.byCurrency).toEqual([
        { currency: 'USD', amount: '600.00', minutes: 600 },
      ]);
      expect(res.body.cost.overtimePremium).toMatchObject({
        applied: false,
        policyConfigured: false,
      });
    });

    it('applies nothing while the employment type is not overtime-eligible', async () => {
      await prisma.overtimePolicy.create({
        data: {
          tenantId,
          code: `OT-${suffix}`,
          name: 'Standard',
          calculationPeriod: 'DAILY',
          thresholdHours: '8',
          rateMultiplier: '1.5',
          normalOtMultiplier: '1.5',
          effectiveFrom: new Date('2026-01-01'),
        },
      });
      const res = await cost();
      expect(res.body.cost.byCurrency[0].amount).toBe('600.00');
      expect(res.body.cost.overtimePremium).toMatchObject({
        applied: false,
        policyConfigured: true,
      });
    });

    it('adds only the 45.00 increment for eligible approved overtime: 645.00, not 900.00', async () => {
      const type = await prisma.employmentType.create({
        data: {
          tenantId,
          name: 'Salaried OT',
          code: `OT${suffix}`,
          overtimeEligible: true,
        },
      });
      await prisma.employee.update({
        where: { id: emp.pia },
        data: { employmentTypeId: type.id },
      });
      const res = await cost();
      expect(res.body.cost.byCurrency).toEqual([
        { currency: 'USD', amount: '645.00', minutes: 600 },
      ]);
      expect(res.body.cost.overtimePremium).toMatchObject({
        applied: true,
        appliedMinutes: 90,
        byCurrency: [{ currency: 'USD', amount: '45.00' }],
      });
    });

    it('never shows cost or the premium without project-costs.read', async () => {
      const res = await send(
        pat,
        'get',
        `/work-labor-cost/projects/${projectS}?${WEEK}`,
      );
      expect(res.status).toBe(403);
      const util = await send(
        hana,
        'get',
        `/work-utilization?${WEEK}&employeeId=${emp.pia}`,
      );
      expect(util.status).toBe(200);
      const text = JSON.stringify(util.body);
      for (const forbidden of [
        'overtimePremium',
        'amount',
        'currency',
        'rate',
        'cost',
      ]) {
        expect(text).not.toContain(`"${forbidden}"`);
      }
      // Overtime minutes themselves are not money: 600 recognised - 480 capacity.
      expect(util.body.people[0].overtime.overtimeMinutes).toBe(120);
    });
  });

  /* ------------------------------------------- own metrics, no budgets */

  describe('an employee and their own work metrics', () => {
    it('sees their own nonfinancial metrics, only theirs', async () => {
      const res = await send(pia, 'get', `/work-utilization?${WEEK}`);
      expect(res.status).toBe(200);
      expect(res.body.people).toHaveLength(1);
      expect(res.body.people[0]).toMatchObject({
        employeeId: emp.pia,
        recognisedMinutes: 600,
        overtime: { overtimeMinutes: 120 },
        billable: { billableMinutes: 600 },
      });
    });

    it('is refused every budget, cost, forecast and retainer figure', async () => {
      for (const path of [
        `/work-planning/projects/${projectS}/budget`,
        `/work-planning/projects/${projectS}/forecast`,
        `/work-labor-cost/projects/${projectS}?${WEEK}`,
        `/work-labor-cost/projects/${projectS}/retainer`,
        `/work-retainers/projects/${projectS}/consumption`,
      ]) {
        const res = await send(pia, 'get', path);
        expect({ path, status: res.status }).toEqual({ path, status: 403 });
      }
    });
  });
});
