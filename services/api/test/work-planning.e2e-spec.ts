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
 * DP-MASTER WP-15.S2: overtime, billable minutes, budget burn and the delivery
 * forecast on the reconciled foundation, through the real guards over HTTP against a
 * real database. Every expected number is worked out by hand beside its assertion.
 *
 * Ana has no schedule, so her week is the plain 8h Monday-to-Friday (480 min a day,
 * 2400 for 2026-11-30 .. 2026-12-04). Her evidence, all on project P:
 *   Mon 11-30  approved 08:00-18:00 = 600, billable
 *              verified contribution 09:00-10:00 lies inside it: reconciled away
 *   Tue 12-01  approved 09:00-13:00 = 240, NOT billable
 *   Wed 12-02  verified contribution 09:00-10:00 = 60 (carries no billable flag)
 *   Sat 12-05  approved 10:00-12:00 = 120, billable (a day she is not scheduled)
 * Recognised 600 + 240 + 60 + 120 = 1020. Overtime: Mon 600-480 = 120, Sat 120 -> 240.
 * Billable 600 + 120 = 720.
 */
describeWithDatabase()(
  'Work planning: overtime, budgets, forecast (e2e)',
  () => {
    jest.setTimeout(600_000);

    let moduleRef: TestingModule;
    let app: INestApplication<App>;
    let prisma: PrismaService;
    let fixtures: DbFixtures;
    let actors: HttpActors;
    let tenantId: string;
    let otherTenantId: string;
    let unit: string;
    let ana: HttpActor;
    let bo: HttpActor;
    let maya: HttpActor; // manager of the business unit
    let pat: HttpActor; // projects.read, no project cost
    let carl: HttpActor; // project-costs.read + projects.read
    let sam: HttpActor; // projects.read, but reaches only themselves among people
    let fin: HttpActor; // project-costs.read only
    let outsider: HttpActor; // projects reach below tenant level
    let zed: HttpActor; // another tenant
    let projectP: string;
    let projectR: string;
    let projectF: string;
    let projectE: string;
    let projectT: string;
    let projectOld: string;
    let projectFuture: string;
    const emp: Record<string, string> = {};
    const suffix = randomUUID().slice(0, 6);

    const call = (actor: HttpActor, path: string) =>
      request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${actor.token}`)
        .set('X-DijiPeople-App', 'web');
    const WEEK = 'from=2026-11-30T00:00:00.000Z&to=2026-12-06T00:00:00.000Z';
    const employeeKeys = ['work-items.read', 'work-items.write'];
    const rw = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];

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
      fixtures = new DbFixtures(prisma, 'wplan');
      actors = new HttpActors(app, suffix);

      const tenant = await fixtures.createTenant('wplan');
      tenantId = tenant.id;
      const org = await fixtures.createOrganization(tenantId);
      unit = await fixtures.createBusinessUnit(tenantId, org);

      const mk = async (label: string, level: SecurityAccessLevel) => {
        const made = await scopedActor(prisma, actors, {
          tenantId,
          unit,
          label,
          suffix,
          keys: employeeKeys,
          level,
          privileges: rw,
        });
        emp[label] = made.employeeId;
        return made.actor;
      };
      ana = await mk('ana', SecurityAccessLevel.SELF);
      bo = await mk('bo', SecurityAccessLevel.SELF);
      maya = await mk('maya', SecurityAccessLevel.BUSINESS_UNIT);
      await mk('tom', SecurityAccessLevel.SELF);

      const role = (
        label: string,
        keys: string[],
        entities: Array<[string, SecurityPrivilege[]]>,
        level?: SecurityAccessLevel,
      ) =>
        roleActor(prisma, actors, {
          tenantId,
          unit,
          label,
          suffix,
          ...(level ? { level } : {}),
          keys,
          grants: entities.map(([entityKey, privileges]) => ({
            entityKey,
            privileges,
          })),
        });
      const READ = [SecurityPrivilege.READ];
      pat = await role(
        'pat',
        ['projects.read', 'work-items.read', 'employees.read'],
        [
          [ENTITY_KEYS.PROJECTS, READ],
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
      sam = await role(
        'sam',
        ['projects.read', 'employees.read'],
        [
          [ENTITY_KEYS.PROJECTS, READ],
          [ENTITY_KEYS.EMPLOYEES, READ],
        ],
        SecurityAccessLevel.SELF,
      );
      fin = await role(
        'fin',
        ['project-costs.read'],
        [[ENTITY_KEYS.PROJECT_COSTS, READ]],
      );
      outsider = await role(
        'outsider',
        ['projects.read', 'employees.read'],
        [
          [ENTITY_KEYS.PROJECTS, READ],
          [ENTITY_KEYS.EMPLOYEES, READ],
        ],
        SecurityAccessLevel.BUSINESS_UNIT,
      );

      const other = await fixtures.createTenant('wplan-b');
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
          'project-costs.read',
          'work-items.read',
          'employees.read',
        ],
        grants: [
          { entityKey: ENTITY_KEYS.EMPLOYEES, privileges: READ },
          { entityKey: ENTITY_KEYS.PROJECTS, privileges: READ },
          { entityKey: ENTITY_KEYS.PROJECT_COSTS, privileges: READ },
        ],
      });

      const project = async (
        name: string,
        data: Record<string, unknown> = {},
      ) =>
        (
          await prisma.project.create({
            data: { tenantId, name: `${name} ${suffix}`, ...data } as never,
            select: { id: true },
          })
        ).id;
      projectP = await project('Budgeted', {
        budgetHours: '10.00',
        costBudgetAmount: '100.00',
        budgetAmount: '150.00',
        budgetCurrencyCode: 'USD',
      });
      projectR = await project('Retainer', {
        billingType: 'RETAINER',
        budgetHours: '8.00',
      });
      projectF = await project('Forecast');
      projectE = await project('Unestimated');
      projectT = await project('Leaver');
      projectOld = await project('Old', {
        budgetHours: '5.00',
        startDate: new Date('2019-01-01'),
      });
      projectFuture = await project('Future', {
        budgetHours: '5.00',
        startDate: new Date('2090-01-01'),
      });
      await seedAna();
      await seedBoRetainer();
      await seedForecast();
    });

    afterAll(async () => {
      try {
        for (const id of [tenantId, otherTenantId]) {
          await prisma.laborRate.deleteMany({ where: { tenantId: id } });
          await prisma.workDowntimeEvent.deleteMany({
            where: { tenantId: id },
          });
          await prisma.contributionEntry.deleteMany({
            where: { tenantId: id },
          });
          await prisma.workItem.deleteMany({ where: { tenantId: id } });
          await prisma.timesheetEntry.deleteMany({ where: { tenantId: id } });
          await prisma.timesheet.deleteMany({ where: { tenantId: id } });
          await prisma.project.deleteMany({ where: { tenantId: id } });
          await prisma.employee.deleteMany({ where: { tenantId: id } });
        }
        await actors.cleanup();
        await fixtures.cleanup();
      } finally {
        await app.close();
      }
    });

    async function sheetFor(employeeId: string, month: number, year: number) {
      return (
        await prisma.timesheet.create({
          data: {
            tenantId,
            employeeId,
            periodStart: new Date(Date.UTC(year, month - 1, 1)),
            periodEnd: new Date(Date.UTC(year, month, 0)),
            month,
            year,
          },
          select: { id: true },
        })
      ).id;
    }

    const entry = (
      sheetId: string,
      employeeId: string,
      projectId: string,
      date: string,
      dayOfWeek: string,
      start: string,
      end: string,
      hours: string,
      billableFlag: boolean,
    ) =>
      prisma.timesheetEntry.create({
        data: {
          tenantId,
          timesheetId: sheetId,
          employeeId,
          projectId,
          date: new Date(date),
          dayOfWeek,
          entryType: 'ON_WORK',
          approvalStatus: 'APPROVED',
          hours,
          startTime: new Date(`${date}T${start}:00Z`),
          endTime: new Date(`${date}T${end}:00Z`),
          billableFlag,
        } as never,
      });

    async function seedAna() {
      const nov = await sheetFor(emp.ana, 11, 2026);
      const dec = await sheetFor(emp.ana, 12, 2026);
      await entry(
        nov,
        emp.ana,
        projectP,
        '2026-11-30',
        'MONDAY',
        '08:00',
        '18:00',
        '10.00',
        true,
      );
      await entry(
        dec,
        emp.ana,
        projectP,
        '2026-12-01',
        'TUESDAY',
        '09:00',
        '13:00',
        '4.00',
        false,
      );
      await entry(
        dec,
        emp.ana,
        projectP,
        '2026-12-05',
        'SATURDAY',
        '10:00',
        '12:00',
        '2.00',
        true,
      );
      const item = await prisma.workItem.create({
        data: {
          tenantId,
          kind: 'TASK',
          title: 'Verified work',
          ownerEmployeeId: emp.ana,
          projectId: projectP,
        },
        select: { id: true },
      });
      for (const [s, e] of [
        ['2026-11-30T09:00:00Z', '2026-11-30T10:00:00Z'],
        ['2026-12-02T09:00:00Z', '2026-12-02T10:00:00Z'],
      ]) {
        await prisma.contributionEntry.create({
          data: {
            tenantId,
            employeeId: emp.ana,
            workKind: 'TASK',
            workItemId: item.id,
            measure: 'INTERVAL',
            occurredAt: new Date(s),
            startsAt: new Date(s),
            endsAt: new Date(e),
            timezone: 'UTC',
            source: 'SELF_REPORT',
            verification: 'VERIFIED',
          },
        });
      }
      // Rates, written directly: this spec proves what leaves the API, not rate CRUD.
      for (const [kind, amount] of [
        ['COST', '10'],
        ['BILLABLE', '25'],
      ] as const) {
        await prisma.laborRate.create({
          data: {
            tenantId,
            employeeId: emp.ana,
            kind,
            amount,
            currency: 'USD',
            effectiveFrom: new Date('2026-01-01'),
          },
        });
      }
    }

    // Bo, Mon 11-30 09:00-15:00 = 360 on the retainer project; no rate on file.
    async function seedBoRetainer() {
      const nov = await sheetFor(emp.bo, 11, 2026);
      await entry(
        nov,
        emp.bo,
        projectR,
        '2026-11-30',
        'MONDAY',
        '09:00',
        '15:00',
        '6.00',
        true,
      );
    }

    /*
     * Forecast project F. Ana: item 1 est 600 / done 100 = 500 left (in progress);
     * item 2 est 300 / done 0 = 300 left (BLOCKED); item 3 has no estimate; item 4 is
     * DONE and is not open work. Remaining 800.
     */
    async function seedForecast() {
      const make = (
        title: string,
        status: string,
        projectId: string,
        contributors: Array<{ est: number; act: number }>,
      ) =>
        prisma.workItem.create({
          data: {
            tenantId,
            kind: 'TASK',
            title,
            status,
            projectId,
            ownerEmployeeId: emp.ana,
            contributors: {
              create: contributors.map((c) => ({
                tenantId,
                employeeId: emp.ana,
                estimateMinutes: c.est,
                actualMinutes: c.act,
              })),
            },
          } as never,
        });
      await make('one', 'IN_PROGRESS', projectF, [{ est: 600, act: 100 }]);
      await make('two', 'BLOCKED', projectF, [{ est: 300, act: 0 }]);
      await make('three', 'OPEN', projectF, []);
      await make('four', 'DONE', projectF, [{ est: 900, act: 900 }]);
      await make('only unestimated', 'OPEN', projectE, []);
      // Tom has an estimate but has left the company.
      await prisma.employee.update({
        where: { id: emp.tom },
        data: { employmentStatus: 'TERMINATED' },
      });
      await prisma.workItem.create({
        data: {
          tenantId,
          kind: 'TASK',
          title: 'Leaver work',
          status: 'OPEN',
          projectId: projectT,
          ownerEmployeeId: emp.tom,
          contributors: {
            create: [
              {
                tenantId,
                employeeId: emp.tom,
                estimateMinutes: 120,
                actualMinutes: 0,
              },
            ],
          },
        } as never,
      });
    }

    /* ----------------------------------------------- overtime and billable */

    it('reports overtime day by day and billable minutes that reconcile to the hand figures', async () => {
      const res = await call(
        maya,
        `/work-utilization?${WEEK}&employeeId=${emp.ana}`,
      );
      expect(res.status).toBe(200);
      expect(res.body.people).toHaveLength(1);
      const person = res.body.people[0];
      expect(person).toMatchObject({
        capacityMinutes: 2400,
        // 600 + 240 + 60 + 120; the Monday contribution was inside the timesheet.
        recognisedMinutes: 1020,
        overlapRemovedMinutes: 60,
        overtime: {
          // Mon 600 - 480 = 120; Sat 120 on a day not scheduled; Tue/Wed are under.
          overtimeMinutes: 240,
          overtimeDays: 2,
          // 240 / 2400 = 10%.
          overtimePercentOfCapacity: 10,
          unavailableReason: null,
        },
        billable: {
          billableMinutes: 720,
          nonBillableMinutes: 240,
          unclassifiedMinutes: 60,
          // 720 / 1020 = 70.59 -> 71.
          billablePercent: 71,
          unavailableReason: null,
        },
      });
      expect(person.overtime.byDay).toBeUndefined();
      expect(res.body.definition.overtime).toMatch(/NEVER_CAPPED/);
    });

    it('drills overtime through to the day, and each source row says whether it is billable', async () => {
      const res = await call(
        maya,
        `/work-utilization/${emp.ana}/sources?${WEEK}`,
      );
      expect(res.status).toBe(200);
      expect(res.body.reconciles).toBe(true);
      expect(res.body.figures.overtime.byDay).toEqual({
        '2026-11-30': {
          recognisedMinutes: 600,
          capacityMinutes: 480,
          overtimeMinutes: 120,
          kind: 'BEYOND_SCHEDULE',
        },
        '2026-12-05': {
          recognisedMinutes: 120,
          capacityMinutes: 0,
          overtimeMinutes: 120,
          kind: 'OFF_SCHEDULE',
        },
      });
      const billableRows = res.body.rows.filter(
        (r: { kind: string; billable: boolean }) =>
          r.kind === 'TIMESHEET' && r.billable,
      );
      expect(billableRows).toHaveLength(2);
      expect(
        res.body.rows.every((r: { billable?: boolean }) => 'billable' in r),
      ).toBe(true);
    });

    it('says unavailable, with a reason, where there is no capacity or nothing recognised', async () => {
      // A weekend: no capacity, so no overtime percentage; Ana's Saturday is all overtime.
      const weekend = await call(
        maya,
        `/work-utilization?from=2026-12-05T00:00:00.000Z&to=2026-12-07T00:00:00.000Z&employeeId=${emp.ana}`,
      );
      expect(weekend.body.people[0].overtime).toMatchObject({
        overtimeMinutes: 120,
        overtimePercentOfCapacity: null,
        unavailableReason: 'UNAVAILABLE_NO_CAPACITY',
      });
      // Bo has recognised time only on Monday: another week has none.
      const empty = await call(
        maya,
        `/work-utilization?from=2026-12-07T00:00:00.000Z&to=2026-12-09T00:00:00.000Z&employeeId=${emp.bo}`,
      );
      expect(empty.body.people[0].billable).toMatchObject({
        billablePercent: null,
        unavailableReason: 'UNAVAILABLE_NO_RECOGNISED_TIME',
      });
      expect(empty.body.people[0].overtime.overtimeMinutes).toBe(0);
    });

    it('shows overtime only inside the reach of the caller', async () => {
      // Bo is SELF scope: asking for Ana is an empty list, not a leak.
      const res = await call(
        bo,
        `/work-utilization?${WEEK}&employeeId=${emp.ana}`,
      );
      expect(res.body.people).toEqual([]);
    });

    /* ---------------------------------------------------------------- budgets */

    it('burns the hours budget against reconciled minutes and reports the overrun', async () => {
      const res = await call(
        pat,
        `/work-planning/projects/${projectP}/budget?${WEEK}`,
      );
      expect(res.status).toBe(200);
      expect(res.body.budgetBasis).toBe(
        'WINDOW_CONSUMPTION_AGAINST_TOTAL_BUDGET_HOURS',
      );
      // Budget 10h = 600. Consumed 1020 (the overlapped contribution counted once).
      expect(res.body.hours).toEqual({
        available: true,
        budgetMinutes: 600,
        consumedMinutes: 1020,
        remainingMinutes: -420,
        overrunMinutes: 420,
        // 1020 / 600 = 170%.
        burnPercent: 170,
        status: 'EXCEEDED',
      });
      expect(res.body.billable).toMatchObject({
        billableMinutes: 720,
        nonBillableMinutes: 240,
        unclassifiedMinutes: 60,
        billablePercent: 71,
      });
      expect(res.body.people).toBe(1);
    });

    it('reads the whole project life when no window is given', async () => {
      const res = await call(pat, `/work-planning/projects/${projectP}/budget`);
      expect(res.status).toBe(200);
      expect(res.body.window.basis).toBe('PROJECT_LIFE_TO_DATE');
      expect(res.body.window.from).toBe('2026-11-30T00:00:00.000Z');
      expect(res.body.hours).toMatchObject({
        consumedMinutes: 1020,
        status: 'EXCEEDED',
      });
    });

    it('reads a retainer window as its allowance and says it did', async () => {
      const res = await call(
        pat,
        `/work-planning/projects/${projectR}/budget?${WEEK}`,
      );
      expect(res.status).toBe(200);
      expect(res.body.billingType).toBe('RETAINER');
      expect(res.body.budgetBasis).toBe(
        'BUDGET_HOURS_TAKEN_AS_ALLOWANCE_FOR_THE_WINDOW',
      );
      // 8h = 480; Bo 360 -> 75%, 120 left.
      expect(res.body.hours).toMatchObject({
        budgetMinutes: 480,
        consumedMinutes: 360,
        remainingMinutes: 120,
        burnPercent: 75,
        status: 'WITHIN',
      });
    });

    it('is unavailable, not zero, for a project with no budget hours', async () => {
      const res = await call(
        pat,
        `/work-planning/projects/${projectF}/budget?${WEEK}`,
      );
      expect(res.status).toBe(200);
      expect(res.body.hours).toEqual({
        available: false,
        reason: 'UNAVAILABLE_NO_BUDGET',
      });
    });

    it('puts cost and billable value against their money budgets for project-costs holders only', async () => {
      const res = await call(
        carl,
        `/work-labor-cost/projects/${projectP}?${WEEK}`,
      );
      expect(res.status).toBe(200);
      // Cost 1020/60 x 10 = 170.00 against 100.00; value 720/60 x 25 = 300.00 against 150.00.
      expect(res.body.budget.cost).toEqual({
        available: true,
        currency: 'USD',
        budget: '100.00',
        cost: '170.00',
        remaining: '-70.00',
        burnPercent: 170,
        status: 'EXCEEDED',
        costIsFloor: false,
      });
      expect(res.body.budget.billableValue).toMatchObject({
        available: true,
        budget: '150.00',
        cost: '300.00',
        burnPercent: 200,
        status: 'EXCEEDED',
      });
      // The retainer project has no money budget, and Bo has no rate: unavailable.
      const retainer = await call(
        carl,
        `/work-labor-cost/projects/${projectR}?${WEEK}`,
      );
      expect(retainer.body.budget.cost).toEqual({
        available: false,
        reason: 'UNAVAILABLE_NO_BUDGET',
      });
      // HR-like (projects.read, no project-costs) is refused the money.
      expect(
        (await call(pat, `/work-labor-cost/projects/${projectP}?${WEEK}`))
          .status,
      ).toBe(403);
    });

    /* --------------------------------------------------------------- forecast */

    it('forecasts a range from remaining estimates against the persons own net capacity', async () => {
      const res = await call(
        pat,
        `/work-planning/projects/${projectF}/forecast?asOf=2026-12-06T10:00:00.000Z`,
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        startsOn: '2026-12-07',
        openItems: 3,
        unestimatedItems: 1,
        // 500 + 300; the DONE item is not open work.
        remainingMinutes: 800,
        blockedRemainingMinutes: 300,
      });
      // 480 < 800 <= 960: the second working day after 12-06, Tuesday 12-08.
      // Pace: Ana recognised 1020 over 9600 net minutes in the 28 days before 12-07 =
      // 0.10625, so 51 min a working day; 16 x 51 = 816 >= 800 > 765: the 16th working
      // day, Monday 12-28.
      expect(res.body.forecast).toEqual({
        available: true,
        earliestDate: '2026-12-08',
        likelyDate: '2026-12-28',
        likelyUnavailableReason: null,
        remainingMinutes: 800,
      });
      expect(res.body.assumptions).toEqual(
        expect.arrayContaining([
          'ONLY_ESTIMATED_WORK_IS_FORECAST',
          'BLOCKED_WORK_IS_ASSUMED_TO_CLEAR',
        ]),
      );
    });

    /*
     * WP-38.S3 (owner decision A): the planner reads recorded downtime through the same
     * shared capacity function /work-utilization uses. Ana has no schedule here, so her
     * day is the standard Monday-Friday 09:00-17:00 UTC (480). A full-day outage on
     * Monday 12-07 leaves 0 that day: 12-08 holds 480 and 12-09 reaches 960 >= 800, so the
     * earliest date moves from 12-08 to 12-09 and the paced date one working day later.
     */
    it("a recorded outage removes the person's capacity from the forecast, as utilization does", async () => {
      const outage = await prisma.workDowntimeEvent.create({
        data: {
          tenantId,
          assetName: 'Press 7',
          kind: 'EQUIPMENT_FAILURE',
          reason: 'Pump failed',
          startsAt: new Date('2026-12-07T09:00:00.000Z'),
          endsAt: new Date('2026-12-07T17:00:00.000Z'),
          affectedEmployeeIds: [emp.ana],
          affectedWorkItemIds: [],
          reportedById: ana.id,
        },
        select: { id: true },
      });
      try {
        const res = await call(
          pat,
          `/work-planning/projects/${projectF}/forecast?asOf=2026-12-06T10:00:00.000Z`,
        );
        expect(res.status).toBe(200);
        expect(res.body.forecast).toEqual({
          available: true,
          earliestDate: '2026-12-09',
          likelyDate: '2026-12-29',
          likelyUnavailableReason: null,
          remainingMinutes: 800,
        });
        expect(res.body.assumptions).toContain(
          'CAPACITY_IS_THE_PERSONS_OWN_SCHEDULE_LESS_LEAVE_HOLIDAYS_AND_RECORDED_OUTAGES',
        );
        // The same outage, voided, leaves the forecast exactly as it was.
        await prisma.workDowntimeEvent.update({
          where: { id: outage.id },
          data: { status: 'VOIDED' },
        });
        const back = await call(
          pat,
          `/work-planning/projects/${projectF}/forecast?asOf=2026-12-06T10:00:00.000Z`,
        );
        expect(back.body.forecast.earliestDate).toBe('2026-12-08');
        expect(back.body.forecast.likelyDate).toBe('2026-12-28');
      } finally {
        await prisma.workDowntimeEvent.deleteMany({ where: { id: outage.id } });
      }
    });

    it('is unavailable when nothing is estimated or the horizon cannot hold the work', async () => {
      const none = await call(
        pat,
        `/work-planning/projects/${projectE}/forecast`,
      );
      expect(none.status).toBe(200);
      expect(none.body.forecast).toEqual({
        available: false,
        reason: 'UNAVAILABLE_NO_ESTIMATES',
      });
      expect(none.body.unestimatedItems).toBe(1);
      // One day of horizon holds 480 of the 800 minutes.
      const short = await call(
        pat,
        `/work-planning/projects/${projectF}/forecast?asOf=2026-12-06T10:00:00.000Z&horizonDays=1`,
      );
      expect(short.body.forecast).toEqual({
        available: false,
        reason: 'UNAVAILABLE_NO_CAPACITY_IN_HORIZON',
      });
    });

    it('does not forecast with the capacity of someone who has left', async () => {
      const res = await call(
        pat,
        `/work-planning/projects/${projectT}/forecast?asOf=2026-12-06T10:00:00.000Z`,
      );
      expect(res.status).toBe(200);
      expect(res.body.remainingMinutes).toBe(120);
      expect(res.body.forecast).toEqual({
        available: false,
        reason: 'UNAVAILABLE_NO_CAPACITY_IN_HORIZON',
      });
    });

    it('reads life to date for a project older than the longest window, or not yet started', async () => {
      const old = await call(
        pat,
        `/work-planning/projects/${projectOld}/budget`,
      );
      expect(old.status).toBe(200);
      expect(old.body.window.basis).toBe(
        'PROJECT_LIFE_TO_DATE_CAPPED_AT_LONGEST_WINDOW',
      );
      // Nothing was worked: 0 of 5h = 0%, within budget, not unavailable.
      expect(old.body.hours).toMatchObject({
        consumedMinutes: 0,
        burnPercent: 0,
        status: 'WITHIN',
      });
      const future = await call(
        pat,
        `/work-planning/projects/${projectFuture}/budget`,
      );
      expect(future.status).toBe(200);
      expect(future.body.hours).toMatchObject({
        consumedMinutes: 0,
        budgetMinutes: 300,
      });
    });

    /* --------------------------------------------- access, validation, leaks */

    it('requires the projects privilege and the callers own reach, and never crosses tenants', async () => {
      for (const path of [
        `/work-planning/projects/${projectP}/budget?${WEEK}`,
        `/work-planning/projects/${projectP}/forecast`,
      ]) {
        // Employees, and a role holding only project cost, are refused outright.
        expect((await call(ana, path)).status).toBe(403);
        expect((await call(fin, path)).status).toBe(403);
        // Holds the route but reaches no people beyond themselves: the burn is not theirs.
        const own = await call(sam, path);
        expect(own.status).toBe(403);
        expect(own.body.code ?? own.body.errorCode).toBe(
          'WORK_PLANNING_PEOPLE_REACH_REQUIRED',
        );
        // Narrower than tenant: the project is outside their reach. Another tenant: same.
        expect((await call(outsider, path)).status).toBe(404);
        expect((await call(zed, path)).status).toBe(404);
        expect((await call(carl, path)).status).toBe(200);
      }
      expect(
        (await call(carl, `/work-planning/projects/${randomUUID()}/forecast`))
          .status,
      ).toBe(404);
      expect(
        (await call(carl, '/work-planning/projects/nope/forecast')).status,
      ).toBe(400);
    });

    it('refuses unknown fields and bad windows', async () => {
      const base = `/work-planning/projects/${projectP}`;
      expect(
        (await call(pat, `${base}/budget?tenantId=${otherTenantId}`)).status,
      ).toBe(400);
      expect(
        (await call(pat, `${base}/budget?from=2026-11-30T00:00:00.000Z`))
          .status,
      ).toBe(400);
      expect(
        (
          await call(
            pat,
            `${base}/budget?from=2026-12-06T00:00:00.000Z&to=2026-11-30T00:00:00.000Z`,
          )
        ).status,
      ).toBe(400);
      expect((await call(pat, `${base}/forecast?horizonDays=0`)).status).toBe(
        400,
      );
      expect(
        (await call(pat, `${base}/forecast?horizonDays=9999`)).status,
      ).toBe(400);
    });

    it('never returns a rate or an amount of money outside project-costs', async () => {
      const forbidden =
        /laborRate|costRate|billableRate|hourlyRate|"rate"|"amount"|"cost"|billableValue|USD|10\.0000|25\.0000|170\.00|300\.00/i;
      const probes: Array<[HttpActor, string]> = [
        [maya, `/work-utilization?${WEEK}`],
        [maya, `/work-utilization/${emp.ana}/sources?${WEEK}`],
        [pat, `/work-planning/projects/${projectP}/budget?${WEEK}`],
        [pat, `/work-planning/projects/${projectP}/budget`],
        [pat, `/work-planning/projects/${projectR}/budget?${WEEK}`],
        [pat, `/work-planning/projects/${projectF}/forecast`],
        // Even the holder of project cost gets no money from the planning endpoints.
        [carl, `/work-planning/projects/${projectP}/budget?${WEEK}`],
        [carl, `/work-planning/projects/${projectF}/forecast`],
      ];
      let served = 0;
      for (const [actor, path] of probes) {
        const res = await call(actor, path);
        if (res.status === 200) served += 1;
        expect({
          path,
          leaks: forbidden.test(JSON.stringify(res.body)),
        }).toEqual({ path, leaks: false });
      }
      expect(served).toBe(probes.length);
    });
  },
);
