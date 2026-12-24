/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- supertest response bodies are untyped JSON */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { TENANT_FEATURE_KEYS } from '../src/common/constants/tenant-features';
import { AppError } from '../src/common/errors/app-error';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TenantEntitlementService } from '../src/common/security/tenant-entitlement.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { roleActor } from './helpers/role-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * ITEM-0258 / WP-15.S2 residuals over HTTP against a real database. Every figure is
 * worked by hand beside its assertion.
 *
 * RETAINER BOUNDARY. Pia works an overnight shift from Mon 30 Nov 22:00 to Tue 1 Dec
 * 06:00 UTC (480 minutes) and a plain 2 hours on Wed 2 Dec. The retainer is monthly,
 * anchored 1 Nov, 10 hours (600 minutes) a period, billable at 120.00/h. The period
 * boundary is the configured one, midnight 1 Dec, whatever time the shift began:
 *   November  = 120 minutes (22:00 to 24:00)           -> 240.00
 *   December  = 360 (00:00 to 06:00) + 120 = 480 min   -> 960.00, 120 minutes remain.
 *
 * OVERTIME. Quin has no schedule (480 a day, Monday to Friday) and books 08:00-18:00,
 * 600 minutes, so overtime is 120 a day. Cost rate 60.00/h = 1.00 a minute, so the base
 * cost of one such day is 600.00. Policy: multiplier 1.5, night 2.0, round to 15,
 * cap 1.5 h (90 minutes). Approved overtime on the days of the week of 7 Dec:
 *   Mon 7  approved 100, normal : min(120,100)=100 -> round 90 -> cap 90   x0.5 = 45.00
 *   Tue 8  approved 120, night  : 120 -> round 120 -> cap 90               x1.0 = 90.00
 *   Wed 9  approved  40, normal : 40 -> round 30 -> under cap 30           x0.5 = 15.00
 *   Thu 10 approved  10, normal : 10 -> round 0                                 =  0.00
 * Base 4 x 600.00 = 2400.00; premium 45 + 90 + 15 = 150.00; total 2550.00. A second
 * policy with a WEEKLY cap of 2 h (120): Mon 90, Tue min(120, 30 left) = 30 at night,
 * Wed 0 left, Thu 0 = 45.00 + 30.00 = 75.00 -> 2475.00. The night multiplier is chosen
 * instead of the normal one, never on top of it.
 */
describeWithDatabase()('Retainer setup and overtime residuals (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let entitlements: TenantEntitlementService;
  let tenantId: string;
  let otherTenantId: string;
  let unit: string;
  let adm: HttpActor; // project-costs manage+read, projects write
  let wes: HttpActor; // projects write, no project costs
  let carl: HttpActor; // project-costs.read only
  let hana: HttpActor; // employees write at business unit: records skills
  let pia: HttpActor; // SELF: an employee
  let zed: HttpActor; // another tenant, project-costs manage
  let projectR: string;
  let projectO: string;
  let zedProject: string;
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
  const WRITE = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];

  const entry = async (
    sheetId: string,
    employeeId: string,
    projectId: string,
    date: string,
    startIso: string,
    endIso: string,
  ) =>
    prisma.timesheetEntry.create({
      data: {
        tenantId,
        timesheetId: sheetId,
        employeeId,
        projectId,
        date: new Date(date),
        dayOfWeek: 'MONDAY',
        entryType: 'ON_WORK',
        approvalStatus: 'APPROVED',
        hours: '1.00',
        startTime: new Date(startIso),
        endTime: new Date(endIso),
        billableFlag: true,
      } as never,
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
    await app.init();
    prisma = app.get(PrismaService);
    entitlements = app.get(TenantEntitlementService);
    fixtures = new DbFixtures(prisma, 'wr2');
    actors = new HttpActors(app, suffix);

    const tenant = await fixtures.createTenant('wr2');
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
    ]);
    hana = await scoped('hana', SecurityAccessLevel.BUSINESS_UNIT, WRITE, [
      'employees.read',
      'employees.update',
    ]);
    await scoped('quin', SecurityAccessLevel.SELF, READ, ['employees.read']);

    const role = (
      label: string,
      keys: string[],
      grants: Array<[string, SecurityPrivilege[]]>,
      forTenant = tenantId,
      forUnit = unit,
    ) =>
      roleActor(prisma, actors, {
        tenantId: forTenant,
        unit: forUnit,
        label,
        suffix,
        keys,
        grants: grants.map(([entityKey, privileges]) => ({
          entityKey,
          privileges,
        })),
      });
    const COSTS_KEYS = [
      'projects.read',
      'projects.update',
      'project-costs.read',
      'project-costs.manage',
      'employees.read',
    ];
    const COSTS_GRANTS: Array<[string, SecurityPrivilege[]]> = [
      [ENTITY_KEYS.PROJECTS, WRITE],
      [
        ENTITY_KEYS.PROJECT_COSTS,
        [SecurityPrivilege.READ, SecurityPrivilege.MANAGE],
      ],
      [ENTITY_KEYS.EMPLOYEES, READ],
    ];
    adm = await role('adm', COSTS_KEYS, COSTS_GRANTS);
    wes = await role(
      'wes',
      ['projects.read', 'projects.update', 'employees.read'],
      [
        [ENTITY_KEYS.PROJECTS, WRITE],
        [ENTITY_KEYS.EMPLOYEES, READ],
      ],
    );
    carl = await role(
      'carl',
      ['projects.read', 'project-costs.read', 'employees.read'],
      [
        [ENTITY_KEYS.PROJECTS, READ],
        [ENTITY_KEYS.PROJECT_COSTS, READ],
        [ENTITY_KEYS.EMPLOYEES, READ],
      ],
    );

    const other = await fixtures.createTenant('wr2-b');
    otherTenantId = other.id;
    const otherOrg = await fixtures.createOrganization(otherTenantId);
    const otherUnit = await fixtures.createBusinessUnit(
      otherTenantId,
      otherOrg,
    );
    zed = await role('zed', COSTS_KEYS, COSTS_GRANTS, otherTenantId, otherUnit);
    zedProject = (
      await prisma.project.create({
        data: { tenantId: otherTenantId, name: `Zed ${suffix}` } as never,
        select: { id: true },
      })
    ).id;

    projectR = (
      await prisma.project.create({
        data: {
          tenantId,
          name: `Retainer ${suffix}`,
          billingType: 'RETAINER',
        } as never,
        select: { id: true },
      })
    ).id;
    projectO = (
      await prisma.project.create({
        data: { tenantId, name: `Overtime ${suffix}` } as never,
        select: { id: true },
      })
    ).id;

    // Pia: the overnight shift across the 1 Dec period boundary, and a plain 2 hours.
    const piaSheet = await prisma.timesheet.create({
      data: {
        tenantId,
        employeeId: emp.pia,
        periodStart: new Date('2026-11-01T00:00:00Z'),
        periodEnd: new Date('2026-12-31T00:00:00Z'),
        month: 12,
        year: 2026,
      },
      select: { id: true },
    });
    await entry(
      piaSheet.id,
      emp.pia,
      projectR,
      '2026-11-30',
      '2026-11-30T22:00:00Z',
      '2026-12-01T06:00:00Z',
    );
    await entry(
      piaSheet.id,
      emp.pia,
      projectR,
      '2026-12-02',
      '2026-12-02T08:00:00Z',
      '2026-12-02T10:00:00Z',
    );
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

    // Quin: four 600-minute days on the overtime project, with approved overtime.
    const quinSheet = await prisma.timesheet.create({
      data: {
        tenantId,
        employeeId: emp.quin,
        periodStart: new Date('2026-12-01T00:00:00Z'),
        periodEnd: new Date('2026-12-31T00:00:00Z'),
        month: 12,
        year: 2026,
      },
      select: { id: true },
    });
    const night = await prisma.shiftTemplate.create({
      data: {
        tenantId,
        name: `Night ${suffix}`,
        code: `N-${suffix}`.toUpperCase(),
        startTime: '22:00',
        endTime: '06:00',
        expectedHours: 8,
        isNightShift: true,
      },
      select: { id: true },
    });
    const days: Array<[string, number, boolean]> = [
      ['2026-12-07', 100, false],
      ['2026-12-08', 120, true],
      ['2026-12-09', 40, false],
      ['2026-12-10', 10, false],
    ];
    for (const [d, approved, isNight] of days) {
      await entry(
        quinSheet.id,
        emp.quin,
        projectO,
        d,
        `${d}T08:00:00Z`,
        `${d}T18:00:00Z`,
      );
      await prisma.attendanceDay.create({
        data: {
          tenantId,
          employeeId: emp.quin,
          attendanceDate: new Date(d),
          approvedOvertimeMinutes: approved,
          ...(isNight ? { shiftTemplateId: night.id } : {}),
        } as never,
      });
    }
    await prisma.laborRate.create({
      data: {
        tenantId,
        employeeId: emp.quin,
        kind: 'COST',
        amount: '60',
        currency: 'USD',
        effectiveFrom: new Date('2026-01-01'),
      },
    });
    const type = await prisma.employmentType.create({
      data: {
        tenantId,
        name: 'Salaried OT',
        code: `OT${suffix}`,
        overtimeEligible: true,
      },
    });
    await prisma.employee.update({
      where: { id: emp.quin },
      data: { employmentTypeId: type.id },
    });
  });

  afterAll(async () => {
    try {
      for (const id of [tenantId, otherTenantId]) {
        await prisma.projectRetainer.deleteMany({ where: { tenantId: id } });
        await prisma.employeeSkill.deleteMany({ where: { tenantId: id } });
        await prisma.overtimePolicy.deleteMany({ where: { tenantId: id } });
        await prisma.attendanceDay.deleteMany({ where: { tenantId: id } });
        await prisma.shiftTemplate.deleteMany({ where: { tenantId: id } });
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

  /* ------------------------------------------------------------ retainer setup */

  describe('retainer terms are a financial act', () => {
    const body = {
      period: 'MONTHLY',
      anchorDate: '2026-11-01',
      allocatedHours: 10,
      effectiveFrom: '2026-11-01',
    };
    let retainerId: string;

    it('refuses every write from projects.update alone, even hours-only', async () => {
      for (const [method, path, payload] of [
        ['post', `/work-retainer-setup/projects/${projectR}`, body],
        [
          'patch',
          `/work-retainer-setup/projects/${projectR}/${randomUUID()}`,
          { allocatedHours: 5 },
        ],
        [
          'delete',
          `/work-retainer-setup/projects/${projectR}/${randomUUID()}`,
          undefined,
        ],
      ] as const) {
        const res = await send(wes, method, path, payload);
        expect({ method, status: res.status }).toEqual({
          method,
          status: 403,
        });
      }
      expect(await prisma.projectRetainer.count({ where: { tenantId } })).toBe(
        0,
      );
    });

    it('lets project-costs.manage set hours, value, currency and a contract reference, audited', async () => {
      const res = await send(
        adm,
        'post',
        `/work-retainer-setup/projects/${projectR}`,
        {
          ...body,
          allocatedValue: 1000,
          currency: 'usd',
          contractReference: '  MSA-2026-04  ',
        },
      );
      expect(res.status).toBe(201);
      retainerId = res.body.retainer.id;
      expect(res.body.retainer).toMatchObject({
        allocatedHours: 10,
        allocatedValue: '1000.00',
        currency: 'USD',
        contractReference: 'MSA-2026-04',
      });
      const audit = await prisma.auditLog.findFirst({
        where: {
          tenantId,
          entityId: retainerId,
          action: 'PROJECT_RETAINER_CREATED',
        },
      });
      expect(audit).not.toBeNull();
      expect(
        (audit!.afterSnapshot as Record<string, unknown>).contractReference,
      ).toBe('MSA-2026-04');
    });

    it('rejects an over-long contract reference, an unknown field and an overlapping window', async () => {
      const long = await send(
        adm,
        'post',
        `/work-retainer-setup/projects/${projectR}`,
        {
          ...body,
          effectiveFrom: '2027-01-01',
          contractReference: 'x'.repeat(121),
        },
      );
      expect(long.status).toBe(400);
      const mass = await send(
        adm,
        'post',
        `/work-retainer-setup/projects/${projectR}`,
        { ...body, effectiveFrom: '2027-01-01', tenantId: otherTenantId },
      );
      expect(mass.status).toBe(400);
      const overlap = await send(
        adm,
        'post',
        `/work-retainer-setup/projects/${projectR}`,
        { ...body, effectiveFrom: '2026-12-01' },
      );
      expect(overlap.status).toBe(409);
    });

    it('shows the commercial fields to project-costs.read and hides them from a projects-only reader', async () => {
      const cost = await send(
        carl,
        'get',
        `/work-retainer-setup/projects/${projectR}`,
      );
      expect(cost.body.retainers[0]).toMatchObject({
        allocatedHours: 10,
        contractReference: 'MSA-2026-04',
        allocatedValue: '1000.00',
      });
      const plain = await send(
        wes,
        'get',
        `/work-retainer-setup/projects/${projectR}`,
      );
      expect(plain.status).toBe(200);
      expect(plain.body.retainers[0].allocatedHours).toBe(10);
      expect(plain.body.retainers[0]).not.toHaveProperty('contractReference');
      expect(plain.body.retainers[0]).not.toHaveProperty('allocatedValue');
      expect(plain.body.retainers[0]).not.toHaveProperty('currency');
    });

    it('edits and clears the contract reference, audited with before and after', async () => {
      const res = await send(
        adm,
        'patch',
        `/work-retainer-setup/projects/${projectR}/${retainerId}`,
        { contractReference: '' },
      );
      expect(res.status).toBe(200);
      expect(res.body.retainer.contractReference).toBeNull();
      const audit = await prisma.auditLog.findFirst({
        where: {
          tenantId,
          entityId: retainerId,
          action: 'PROJECT_RETAINER_UPDATED',
        },
      });
      expect(
        (audit!.beforeSnapshot as Record<string, unknown>).contractReference,
      ).toBe('MSA-2026-04');
      expect(
        (audit!.afterSnapshot as Record<string, unknown>).contractReference,
      ).toBeNull();
      await send(
        adm,
        'patch',
        `/work-retainer-setup/projects/${projectR}/${retainerId}`,
        { contractReference: 'MSA-2026-04' },
      );
    });

    it('is invisible and untouchable across tenants', async () => {
      const read = await send(
        zed,
        'get',
        `/work-retainer-setup/projects/${projectR}`,
      );
      expect(read.status).toBe(404);
      const write = await send(
        zed,
        'patch',
        `/work-retainer-setup/projects/${projectR}/${retainerId}`,
        { allocatedHours: 99 },
      );
      expect(write.status).toBe(404);
      const del = await send(
        zed,
        'delete',
        `/work-retainer-setup/projects/${projectR}/${retainerId}`,
      );
      expect(del.status).toBe(404);
      const own = await send(
        zed,
        'post',
        `/work-retainer-setup/projects/${zedProject}`,
        { ...body, allocatedHours: 3 },
      );
      expect(own.status).toBe(201);
      expect(
        await prisma.projectRetainer.count({
          where: { id: retainerId, tenantId, allocatedMinutes: 600 },
        }),
      ).toBe(1);
    });

    it('on a work-management-only plan: hours are set, the commercial fields are refused and hidden', async () => {
      const asked: string[] = [];
      const assert = jest
        .spyOn(entitlements, 'assertEntitled')
        .mockImplementation((_t, keys) => {
          asked.push(...keys);
          if (keys.includes(TENANT_FEATURE_KEYS.WORK_INTELLIGENCE)) {
            return Promise.reject(
              new AppError('TENANT_FEATURE_NOT_ENTITLED', {
                details: { featureKeys: [...keys] },
              }),
            );
          }
          return Promise.resolve();
        });
      const offered = jest
        .spyOn(entitlements, 'isOffered')
        .mockImplementation((_t, keys) =>
          Promise.resolve(
            !keys.includes(TENANT_FEATURE_KEYS.WORK_INTELLIGENCE),
          ),
        );
      try {
        const hoursOnly = await send(
          adm,
          'post',
          `/work-retainer-setup/projects/${projectO}`,
          { ...body, effectiveFrom: '2027-06-01', anchorDate: '2027-06-01' },
        );
        expect(hoursOnly.status).toBe(201);
        expect(hoursOnly.body.retainer).not.toHaveProperty('allocatedValue');
        expect(hoursOnly.body.retainer).not.toHaveProperty('contractReference');
        const value = await send(
          adm,
          'patch',
          `/work-retainer-setup/projects/${projectO}/${hoursOnly.body.retainer.id}`,
          { allocatedValue: 5, currency: 'USD' },
        );
        expect(value.status).toBe(403);
        const reference = await send(
          adm,
          'patch',
          `/work-retainer-setup/projects/${projectO}/${hoursOnly.body.retainer.id}`,
          { contractReference: 'X' },
        );
        expect(reference.status).toBe(403);
        const list = await send(
          adm,
          'get',
          `/work-retainer-setup/projects/${projectO}`,
        );
        for (const r of list.body.retainers) {
          expect(r).not.toHaveProperty('allocatedValue');
          expect(r).not.toHaveProperty('contractReference');
        }
        expect(asked).toContain(TENANT_FEATURE_KEYS.WORK_INTELLIGENCE);
        const removed = await send(
          adm,
          'delete',
          `/work-retainer-setup/projects/${projectO}/${hoursOnly.body.retainer.id}`,
        );
        expect(removed.status).toBe(200);
      } finally {
        assert.mockRestore();
        offered.mockRestore();
      }
    });
  });

  /* --------------------------------------------- billing boundary vs overnight */

  describe('the billing period is the configured one, not the shift start', () => {
    it('November holds the 120 minutes before midnight, December the 360 after plus 120', async () => {
      const nov = await send(
        carl,
        'get',
        `/work-retainers/projects/${projectR}/consumption?asOf=2026-11-15`,
      );
      expect(nov.status).toBe(200);
      expect(nov.body.retainer.period).toMatchObject({
        startsOn: '2026-11-01',
        endsBefore: '2026-12-01',
      });
      expect(nov.body.retainer.balance).toMatchObject({
        consumedMinutes: 120,
        remainingMinutes: 480,
      });
      const dec = await send(
        carl,
        'get',
        `/work-retainers/projects/${projectR}/consumption?asOf=2026-12-15`,
      );
      expect(dec.body.retainer.period).toMatchObject({
        startsOn: '2026-12-01',
        endsBefore: '2027-01-01',
      });
      expect(dec.body.retainer.balance).toMatchObject({
        consumedMinutes: 480,
        remainingMinutes: 120,
      });
    });

    it('values the same split at the billable rate: 240.00 and 960.00 against 1000.00', async () => {
      const nov = await send(
        carl,
        'get',
        `/work-labor-cost/projects/${projectR}/retainer?asOf=2026-11-15`,
      );
      expect(nov.body.value).toMatchObject({
        available: true,
        budget: '1000.00',
        cost: '240.00',
      });
      const dec = await send(
        carl,
        'get',
        `/work-labor-cost/projects/${projectR}/retainer?asOf=2026-12-15`,
      );
      expect(dec.body.value).toMatchObject({
        budget: '1000.00',
        cost: '960.00',
      });
    });

    it('gives the same split with an overtime policy in force, whose day cut follows the person', async () => {
      await prisma.overtimePolicy.create({
        data: {
          tenantId,
          code: `OTB-${suffix}`,
          name: 'Boundary',
          calculationPeriod: 'DAILY',
          thresholdHours: '8',
          rateMultiplier: '1.5',
          effectiveFrom: new Date('2026-01-01'),
        },
      });
      try {
        const nov = await send(
          carl,
          'get',
          `/work-retainers/projects/${projectR}/consumption?asOf=2026-11-15`,
        );
        expect(nov.body.retainer.balance.consumedMinutes).toBe(120);
        const dec = await send(
          carl,
          'get',
          `/work-labor-cost/projects/${projectR}/retainer?asOf=2026-12-15`,
        );
        expect(dec.body.value.cost).toBe('960.00');
      } finally {
        await prisma.overtimePolicy.deleteMany({ where: { tenantId } });
      }
    });
  });

  /* ------------------------------------------------------ overtime policy rules */

  describe('overtime respects the policy cap, rounding and night multiplier', () => {
    const WEEK = 'from=2026-12-07T00:00:00.000Z&to=2026-12-14T00:00:00.000Z';
    const cost = () =>
      send(carl, 'get', `/work-labor-cost/projects/${projectO}?${WEEK}`);
    const policy = (extra: Record<string, unknown>) =>
      prisma.overtimePolicy.create({
        data: {
          tenantId,
          code: `OT-${randomUUID().slice(0, 6)}`,
          name: 'Policy',
          calculationPeriod: 'DAILY',
          thresholdHours: '8',
          rateMultiplier: '1.5',
          normalOtMultiplier: '1.5',
          nightOtMultiplier: '2',
          roundToMinutes: 15,
          effectiveFrom: new Date('2026-01-01'),
          ...extra,
        } as never,
        select: { id: true },
      });

    it('rounds to 15 and caps a day at 1.5 hours: 2550.00', async () => {
      const made = await policy({ maximumOtHours: '1.5' });
      try {
        const res = await cost();
        expect(res.status).toBe(200);
        // Base 4 x 600.00 = 2400.00; premium 45.00 + 90.00 + 15.00 + 0.00 = 150.00.
        expect(res.body.cost.byCurrency).toEqual([
          { currency: 'USD', amount: '2550.00', minutes: 2400 },
        ]);
        expect(res.body.cost.overtimePremium).toMatchObject({
          applied: true,
          appliedMinutes: 210,
          byCurrency: [{ currency: 'USD', amount: '150.00' }],
        });
      } finally {
        await prisma.overtimePolicy.delete({ where: { id: made.id } });
      }
    });

    it('counts a weekly cap across days: 75.00 premium, 2475.00', async () => {
      const made = await policy({
        calculationPeriod: 'WEEKLY',
        maximumOtHours: '2',
      });
      try {
        const res = await cost();
        // Mon 90 x 0.5 = 45.00; Tue 30 left x 1.0 = 30.00; Wed and Thu nothing left.
        expect(res.body.cost.byCurrency).toEqual([
          { currency: 'USD', amount: '2475.00', minutes: 2400 },
        ]);
        expect(res.body.cost.overtimePremium).toMatchObject({
          appliedMinutes: 120,
          byCurrency: [{ currency: 'USD', amount: '75.00' }],
          capWindowPartial: false,
        });
        const partial = await send(
          carl,
          'get',
          `/work-labor-cost/projects/${projectO}?from=2026-12-08T00:00:00.000Z&to=2026-12-14T00:00:00.000Z`,
        );
        expect(partial.body.cost.overtimePremium.capWindowPartial).toBe(true);
      } finally {
        await prisma.overtimePolicy.delete({ where: { id: made.id } });
      }
    });

    it('pays the night multiplier instead of the normal one, and never both', async () => {
      const made = await policy({ roundToMinutes: null });
      try {
        const res = await cost();
        // No rounding, no cap: Mon 100 x 0.5 = 50.00, Tue 120 x 1.0 = 120.00 (night 2.0,
        // not 1.5 and not 1.5 x 2.0), Wed 40 x 0.5 = 20.00, Thu 10 x 0.5 = 5.00.
        expect(res.body.cost.overtimePremium.byCurrency).toEqual([
          { currency: 'USD', amount: '195.00' },
        ]);
        expect(res.body.cost.byCurrency[0].amount).toBe('2595.00');
      } finally {
        await prisma.overtimePolicy.delete({ where: { id: made.id } });
      }
    });

    it('costs the base minutes once: the premium is only the increment', async () => {
      const made = await policy({ maximumOtHours: '1.5' });
      try {
        const res = await cost();
        const premium = Number(
          res.body.cost.overtimePremium.byCurrency[0].amount,
        );
        expect(Number(res.body.cost.byCurrency[0].amount)).toBe(2400 + premium);
      } finally {
        await prisma.overtimePolicy.delete({ where: { id: made.id } });
      }
    });
  });

  /* ------------------------------------------------------------------ skills */

  describe('skills', () => {
    let skillId: string;

    it('records, verifies and unverifies on a proficiency change, audited, by someone who manages the person', async () => {
      const created = await send(hana, 'post', '/employee-skills', {
        employeeId: emp.quin,
        skill: '  React ',
        proficiency: 'INTERMEDIATE',
        effectiveFrom: '2026-01-01',
      });
      expect(created.status).toBe(201);
      skillId = created.body.skill.id;
      expect(created.body.skill).toMatchObject({
        skill: 'react',
        displayName: 'React',
        verificationStatus: 'UNVERIFIED',
      });
      const verified = await send(
        hana,
        'post',
        `/employee-skills/${skillId}/verify`,
      );
      expect(verified.body.skill.verificationStatus).toBe('VERIFIED');
      const changed = await send(hana, 'patch', `/employee-skills/${skillId}`, {
        proficiency: 'EXPERT',
      });
      expect(changed.body.skill).toMatchObject({
        proficiency: 'EXPERT',
        verificationStatus: 'UNVERIFIED',
      });
      expect(
        await prisma.auditLog.count({
          where: { tenantId, entityId: skillId },
        }),
      ).toBeGreaterThanOrEqual(3);
    });

    it('lets an employee read their own skills and write none, and hides others across tenants', async () => {
      const own = await send(hana, 'post', '/employee-skills', {
        employeeId: emp.pia,
        skill: 'SQL',
        proficiency: 'ADVANCED',
        effectiveFrom: '2026-02-01',
        effectiveTo: '2026-12-31',
      });
      expect(own.status).toBe(201);
      const mine = await send(pia, 'get', '/employee-skills/me');
      expect(mine.body.skills.map((s: { skill: string }) => s.skill)).toEqual([
        'sql',
      ]);
      // The screen reads who may record skills from the server, not from employees.update,
      // which every employee holds for their own profile.
      expect(mine.body.canManage).toBe(false);
      const managed = await send(hana, 'get', '/employee-skills/me');
      expect(managed.body.canManage).toBe(true);
      const self = await send(pia, 'post', '/employee-skills', {
        employeeId: emp.pia,
        skill: 'Go',
        proficiency: 'EXPERT',
        effectiveFrom: '2026-03-01',
      });
      expect(self.status).toBe(403);
      const cross = await send(
        zed,
        'get',
        `/employee-skills?employeeId=${emp.quin}`,
      );
      expect(cross.body.skills).toEqual([]);
      const crossWrite = await send(
        zed,
        'patch',
        `/employee-skills/${skillId}`,
        { proficiency: 'BEGINNER' },
      );
      expect([403, 404]).toContain(crossWrite.status);
    });

    it('refuses an end before the start and an overlapping window of the same skill', async () => {
      const backwards = await send(hana, 'post', '/employee-skills', {
        employeeId: emp.quin,
        skill: 'Rust',
        proficiency: 'BEGINNER',
        effectiveFrom: '2026-05-01',
        effectiveTo: '2026-04-01',
      });
      expect(backwards.status).toBe(400);
      const overlap = await send(hana, 'post', '/employee-skills', {
        employeeId: emp.quin,
        skill: 'react',
        proficiency: 'BEGINNER',
        effectiveFrom: '2026-06-01',
      });
      expect(overlap.status).toBe(409);
    });
  });
});
