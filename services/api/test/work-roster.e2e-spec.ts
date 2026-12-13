/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped JSON */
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
 * DP-MASTER WP-09.S3: the roster calendar, open shifts and shift swaps, through the
 * real guard against a real database. What it proves beyond the unit specs: the
 * effective day (pattern vs roster entry), overlap including overnight spill in
 * both directions, approved leave needing a governed exception, race-safe claims
 * and decisions, a swap that is revalidated at the moment it is approved, and that
 * work-load capacity and "who owes a daily update" follow the roster.
 *
 * 2026-11-02 is a Monday, and every date used is in the past so a per-shift
 * deadline has passed.
 */
describeWithDatabase()('Roster, open shifts and swaps (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let foreignTenantId: string;
  let unit: string;
  let teamId: string;
  let hr: HttpActor;
  let mgr: HttpActor;
  let ana: HttpActor;
  let bo: HttpActor;
  let cy: HttpActor;
  let dee: HttpActor;
  let fox: HttpActor;
  let hal: HttpActor;
  let foreign: HttpActor;
  let foreignEmployee: string;
  const emp: Record<string, string> = {};
  const shiftId: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);

  const MON = '2026-11-02';
  const TUE = '2026-11-03';
  const WED = '2026-11-04';
  const THU = '2026-11-05';
  const FRI = '2026-11-06';
  const SAT = '2026-11-07';
  const SUN = '2026-11-08';
  const NEXT_MON = '2026-11-09';
  const NEXT_TUE = '2026-11-10';
  const NEXT_WED = '2026-11-11';
  const NEXT_THU = '2026-11-12';
  const LATER_FRI = '2026-11-20';
  const LATER_SAT = '2026-11-21';

  const call = (
    actor: HttpActor,
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body ? req.send(body) : req;
  };

  const rw = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];
  const work = ['work-items.read', 'work-items.write'];
  const daily = ['daily-updates.read', 'daily-updates.write'];

  const assign = (
    actor: HttpActor,
    employeeId: string,
    forDate: string,
    shift: string,
    extra: object = {},
  ) =>
    call(actor, 'put', '/work-roster/entries', {
      employeeId,
      forDate,
      ...(shift === 'OFF'
        ? { isOff: true }
        : { shiftTemplateId: shiftId[shift] }),
      ...extra,
    });

  const dayOf = async (
    actor: HttpActor,
    employeeId: string,
    date: string,
    teamFilter = false,
  ) => {
    const res = await call(
      actor,
      'get',
      `/work-roster?from=${date}&to=${date}${teamFilter ? `&teamId=${teamId}` : ''}`,
    );
    expect(res.status).toBe(200);
    const person = res.body.people.find(
      (p: { employeeId: string }) => p.employeeId === employeeId,
    );
    return person?.days[0];
  };

  const rosterRows = (employeeId: string, date: string) =>
    prisma.rosterEntry.findMany({
      where: { tenantId, employeeId, forDate: new Date(date) },
    });

  const netFor = async (employeeId: string, from: string, to: string) => {
    const res = await call(
      hr,
      'get',
      `/work-items/workload?from=${from}T00:00:00.000Z&to=${to}T00:00:00.000Z`,
    );
    expect(res.status).toBe(200);
    return res.body.people.find(
      (p: { employeeId: string }) => p.employeeId === employeeId,
    );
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
    fixtures = new DbFixtures(prisma, 'rost');
    actors = new HttpActors(app, suffix);

    const tenant = await fixtures.createTenant('rost');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    unit = await fixtures.createBusinessUnit(tenantId, org);
    teamId = (
      await prisma.team.create({
        data: { tenantId, name: `Ops ${suffix}`, key: `ops-${suffix}` },
        select: { id: true },
      })
    ).id;

    const mkShift = async (
      code: string,
      startTime: string,
      endTime: string,
      expectedHours: string,
      extra: Record<string, unknown> = {},
    ) => {
      const row = await prisma.shiftTemplate.create({
        data: {
          tenantId,
          name: `${code} ${suffix}`,
          code: `${code}-${suffix}`,
          startTime,
          endTime,
          expectedHours,
          ...extra,
        },
        select: { id: true },
      });
      shiftId[code] = row.id;
    };
    await mkShift('DAY', '09:00', '17:00', '8');
    await mkShift('SHORT', '09:00', '13:00', '4');
    await mkShift('NIGHT', '22:00', '06:00', '8', { isNightShift: true });
    await mkShift('LONGNIGHT', '22:00', '10:00', '12', { isNightShift: true });
    await mkShift('EARLY', '05:00', '13:00', '8');
    await mkShift('RETIRED', '08:00', '12:00', '4', {
      isActive: false,
      status: 'INACTIVE',
    });

    const weekdays = [
      'MONDAY',
      'TUESDAY',
      'WEDNESDAY',
      'THURSDAY',
      'FRIDAY',
    ] as const;
    const schedule = async (
      name: string,
      days: readonly ('SATURDAY' | 'SUNDAY' | (typeof weekdays)[number])[],
    ) =>
      (
        await prisma.workSchedule.create({
          data: {
            tenantId,
            name: `${name} ${suffix}`,
            timezone: 'UTC',
            weeklyWorkDays: [...days],
            standardStartTime: '09:00',
            standardEndTime: '17:00',
            days: {
              create: days.map((dayOfWeek) => ({
                tenantId,
                dayOfWeek,
                isWorkingDay: true,
                shiftTemplateId: shiftId.DAY,
              })),
            },
          },
          select: { id: true },
        })
      ).id;
    const weekSchedule = await schedule('Week', weekdays);
    const weekendSchedule = await schedule('Weekend', ['SATURDAY', 'SUNDAY']);

    const mk = async (
      label: string,
      level: SecurityAccessLevel,
      keys: string[],
      privileges = rw,
      employee: Record<string, unknown> = {},
    ) => {
      const made = await scopedActor(prisma, actors, {
        tenantId,
        unit,
        label,
        suffix,
        keys,
        level,
        privileges,
        employee: { defaultWorkScheduleId: weekSchedule, ...employee },
      });
      emp[label] = made.employeeId;
      return made.actor;
    };
    hr = await mk(
      'hr',
      SecurityAccessLevel.TENANT,
      [
        'roster.read',
        'roster.manage',
        'roster.exception',
        ...work,
        ...daily,
        'daily-updates.manage',
      ],
      [...rw, SecurityPrivilege.MANAGE],
    );
    mgr = await mk(
      'mgr',
      SecurityAccessLevel.BUSINESS_UNIT,
      ['roster.read', 'roster.manage', ...work],
      rw,
      { teamId },
    );
    ana = await mk('ana', SecurityAccessLevel.SELF, ['roster.read'], rw, {
      teamId,
    });
    bo = await mk('bo', SecurityAccessLevel.SELF, ['roster.read'], rw, {
      teamId,
    });
    cy = await mk('cy', SecurityAccessLevel.SELF, ['roster.read'], rw, {
      teamId,
    });
    dee = await mk('dee', SecurityAccessLevel.SELF, ['roster.read']);
    fox = await mk('fox', SecurityAccessLevel.SELF, ['roster.read'], rw, {
      teamId,
    });
    hal = await mk('hal', SecurityAccessLevel.SELF, ['roster.read'], rw, {
      teamId,
      defaultWorkScheduleId: weekendSchedule,
    });
    // Someone no longer active: in reach, never rosterable.
    emp.gone = (
      await prisma.employee.create({
        data: {
          tenantId,
          employeeCode: `gone-${suffix}`,
          firstName: 'Gone',
          lastName: 'Test',
          phone: '0',
          hireDate: new Date('2024-01-01'),
          businessUnitId: unit,
          employmentStatus: 'INACTIVE',
          defaultWorkScheduleId: weekSchedule,
        },
        select: { id: true },
      })
    ).id;

    // A real second tenant, with its own person and shift.
    const other = await fixtures.createTenant('rostx');
    foreignTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    const madeX = await scopedActor(prisma, actors, {
      tenantId: other.id,
      unit: unitX,
      label: 'fran',
      suffix,
      keys: ['roster.read', 'roster.manage'],
      level: SecurityAccessLevel.TENANT,
      privileges: rw,
    });
    foreign = madeX.actor;
    foreignEmployee = madeX.employeeId;
    const foreignShift = await prisma.shiftTemplate.create({
      data: {
        tenantId: other.id,
        name: `Foreign ${suffix}`,
        code: `FX-${suffix}`,
        startTime: '09:00',
        endTime: '17:00',
        expectedHours: '8',
      },
      select: { id: true },
    });
    shiftId.FOREIGN = foreignShift.id;
  });

  afterAll(async () => {
    try {
      for (const id of [tenantId, foreignTenantId]) {
        if (!id) continue;
        await prisma.dailyUpdateScopePolicy
          .deleteMany({ where: { tenantId: id } })
          .catch(() => undefined);
        await prisma.shiftSwapRequest.deleteMany({ where: { tenantId: id } });
        await prisma.openShift.deleteMany({ where: { tenantId: id } });
        await prisma.rosterEntry.deleteMany({ where: { tenantId: id } });
        await prisma.workItem.deleteMany({ where: { tenantId: id } });
        await prisma.leaveRequest.deleteMany({ where: { tenantId: id } });
        await prisma.leaveType.deleteMany({ where: { tenantId: id } });
        await prisma.workScheduleDay.deleteMany({ where: { tenantId: id } });
        await prisma.shiftTemplate.deleteMany({ where: { tenantId: id } });
        await prisma.workSchedule.deleteMany({ where: { tenantId: id } });
        await prisma.employee.deleteMany({ where: { tenantId: id } });
        await prisma.team.deleteMany({ where: { tenantId: id } });
      }
      await actors.cleanup();
      await fixtures.cleanup();
    } finally {
      await app.close();
    }
  });

  // ---------------------------------------------------------------- reading

  it('shows the pattern as the effective day, and an employee sees only their own row', async () => {
    const own = await call(ana, 'get', `/work-roster?from=${MON}&to=${SUN}`);
    expect(own.status).toBe(200);
    expect(
      own.body.people.map((p: { employeeId: string }) => p.employeeId),
    ).toEqual([emp.ana]);
    const days = own.body.people[0].days;
    expect(days[0]).toMatchObject({
      date: MON,
      working: true,
      minutes: 480,
      source: 'SCHEDULE',
      shiftCode: `DAY-${suffix}`,
    });
    expect(days[5]).toMatchObject({ date: SAT, working: false });

    const all = await call(hr, 'get', `/work-roster?from=${MON}&to=${MON}`);
    const seen = all.body.people.map(
      (p: { employeeId: string }) => p.employeeId,
    );
    expect(seen).toEqual(
      expect.arrayContaining([emp.ana, emp.bo, emp.cy, emp.hr]),
    );
    // An inactive person is not on the grid.
    expect(seen).not.toContain(emp.gone);

    const mine = await call(
      ana,
      'get',
      `/work-roster/mine?from=${MON}&to=${TUE}`,
    );
    expect(mine.body.person.employeeId).toBe(emp.ana);
  });

  it('refuses a period that is too long, backwards or not a date', async () => {
    for (const q of [
      'from=2026-01-01&to=2026-06-30',
      `from=${TUE}&to=${MON}`,
      'from=2026-02-30&to=2026-03-02',
      'from=nope&to=2026-03-02',
    ]) {
      const res = await call(hr, 'get', `/work-roster?${q}`);
      expect(res.status).toBe(400);
    }
    const long = await call(
      hr,
      'get',
      '/work-roster?from=2026-01-01&to=2026-06-30',
    );
    expect(long.body.code ?? long.body.errorCode).toBeDefined();
  });

  it('keeps the manage routes from an employee and unknown fields from everyone', async () => {
    expect((await assign(ana, emp.ana, MON, 'SHORT')).status).toBe(403);
    expect(
      (
        await call(mgr, 'put', '/work-roster/entries', {
          employeeId: emp.ana,
          forDate: MON,
          isOff: true,
          tenantId,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          ana,
          'get',
          `/work-roster/coverage?from=${MON}&to=${MON}&minimum=1`,
        )
      ).status,
    ).toBe(403);
  });

  // ---------------------------------------------------------------- entries

  it('a manual shift beats the pattern and capacity follows it exactly', async () => {
    // Work for Ana and Bo to appear in the workload.
    for (const [owner, name] of [
      [emp.ana, 'Ana item'],
      [emp.bo, 'Bo item'],
      [emp.cy, 'Cy item'],
    ] as const) {
      const made = await call(hr, 'post', '/work-items', {
        kind: 'TASK',
        title: name,
        ownerEmployeeId: owner,
      });
      expect(made.status).toBe(201);
      await call(
        hr,
        'put',
        `/work-items/${made.body.id}/contributors/${owner}`,
        {
          estimateMinutes: 60,
        },
      );
    }
    const before = await netFor(emp.ana, MON, NEXT_MON);
    expect(before.netCapacityMinutes).toBe(5 * 480);
    expect(before.capacityBasis).toBe('SCHEDULE');

    const res = await assign(mgr, emp.ana, TUE, 'SHORT');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ source: 'MANUAL', isOff: false });
    expect(await dayOf(ana, emp.ana, TUE)).toMatchObject({
      working: true,
      minutes: 240,
      source: 'MANUAL',
      shiftCode: `SHORT-${suffix}`,
    });
    const after = await netFor(emp.ana, MON, NEXT_MON);
    expect(after.netCapacityMinutes).toBe(4 * 480 + 240);
    // An off entry removes a pattern working day, with no capacity left for it.
    expect((await assign(mgr, emp.bo, WED, 'OFF')).status).toBe(200);
    expect((await netFor(emp.bo, MON, NEXT_MON)).netCapacityMinutes).toBe(
      4 * 480,
    );
    expect(await dayOf(bo, emp.bo, WED)).toMatchObject({
      working: false,
      rosteredOff: true,
      source: 'MANUAL',
    });
    // Clearing the entry returns the day to the pattern.
    expect(
      (
        await call(
          mgr,
          'delete',
          `/work-roster/entries?employeeId=${emp.bo}&forDate=${WED}`,
        )
      ).status,
    ).toBe(200);
    expect((await netFor(emp.bo, MON, NEXT_MON)).netCapacityMinutes).toBe(
      5 * 480,
    );
    expect(
      (
        await call(
          mgr,
          'delete',
          `/work-roster/entries?employeeId=${emp.bo}&forDate=${WED}`,
        )
      ).status,
    ).toBe(404);
  });

  it('refuses an assignment that overlaps the next day, including an overnight spill', async () => {
    // A 22:00-10:00 shift on Tuesday runs into Wednesday's 09:00 pattern shift.
    const res = await assign(mgr, emp.ana, TUE, 'LONGNIGHT');
    expect(res.status).toBe(409);
    expect(res.body.code ?? res.body.errorCode).toBe('ROSTER_SHIFT_OVERLAP');
    // Nothing was written.
    expect((await rosterRows(emp.ana, TUE))[0].isOff).toBe(false);
    expect((await rosterRows(emp.ana, TUE))[0].shiftTemplateId).toBe(
      shiftId.SHORT,
    );
  });

  it('refuses an assignment that overlaps the previous night, and allows one that just clears it', async () => {
    // Bo works NIGHT on Thursday (22:00 -> Friday 06:00).
    expect((await assign(mgr, emp.bo, THU, 'NIGHT')).status).toBe(200);
    // Friday 05:00 starts inside it: refused.
    const early = await assign(mgr, emp.bo, FRI, 'EARLY');
    expect(early.status).toBe(409);
    expect(early.body.code ?? early.body.errorCode).toBe(
      'ROSTER_SHIFT_OVERLAP',
    );
    // The pattern's own Friday 09:00 does not collide: the night ends at 06:00.
    expect(await dayOf(bo, emp.bo, FRI)).toMatchObject({
      working: true,
      conflicts: [],
    });
    expect(await dayOf(bo, emp.bo, THU)).toMatchObject({ source: 'MANUAL' });
  });

  it('validates the entry itself', async () => {
    const none = await call(mgr, 'put', '/work-roster/entries', {
      employeeId: emp.ana,
      forDate: MON,
    });
    expect(none.status).toBe(400);
    const both = await call(mgr, 'put', '/work-roster/entries', {
      employeeId: emp.ana,
      forDate: MON,
      isOff: true,
      shiftTemplateId: shiftId.DAY,
    });
    expect(both.status).toBe(400);
    // A retired shift, and another tenant's shift, are simply not found.
    expect((await assign(mgr, emp.ana, MON, 'RETIRED')).status).toBe(404);
    expect(
      (
        await call(mgr, 'put', '/work-roster/entries', {
          employeeId: emp.ana,
          forDate: MON,
          shiftTemplateId: shiftId.FOREIGN,
        })
      ).status,
    ).toBe(404);
    // An inactive person cannot be rostered.
    const gone = await assign(mgr, emp.gone, MON, 'DAY');
    expect(gone.status).toBe(409);
    expect(gone.body.code ?? gone.body.errorCode).toBe(
      'ROSTER_EMPLOYEE_INACTIVE',
    );
  });

  it('keeps another tenant out in both directions', async () => {
    expect((await assign(mgr, foreignEmployee, MON, 'DAY')).status).toBe(404);
    expect(
      (
        await call(foreign, 'put', '/work-roster/entries', {
          employeeId: emp.ana,
          forDate: MON,
          shiftTemplateId: shiftId.DAY,
        })
      ).status,
    ).toBe(404);
    const theirs = await call(
      foreign,
      'get',
      `/work-roster?from=${MON}&to=${MON}`,
    );
    expect(
      theirs.body.people.map((p: { employeeId: string }) => p.employeeId),
    ).toEqual([foreignEmployee]);
    expect(
      (
        await call(
          mgr,
          'delete',
          `/work-roster/entries?employeeId=${foreignEmployee}&forDate=${MON}`,
        )
      ).status,
    ).toBe(404);
  });

  it('needs a governed exception, with a reason and the permission, to roster over approved leave', async () => {
    const type = await prisma.leaveType.create({
      data: {
        tenantId,
        name: `Annual ${suffix}`,
        code: `AN-${suffix}`,
        category: 'ANNUAL' as never,
      },
      select: { id: true },
    });
    await prisma.leaveRequest.create({
      data: {
        tenantId,
        employeeId: emp.dee,
        leaveTypeId: type.id,
        startDate: new Date(THU),
        endDate: new Date(THU),
        totalDays: '1',
        status: 'APPROVED',
      },
    });
    expect(await dayOf(hr, emp.dee, THU)).toMatchObject({
      overlay: 'LEAVE',
      conflicts: ['LEAVE_ON_SHIFT'],
    });

    const plain = await assign(mgr, emp.dee, THU, 'SHORT');
    expect(plain.status).toBe(409);
    expect(plain.body.code ?? plain.body.errorCode).toBe('ROSTER_ON_LEAVE');
    // A manager may ask, but without roster.exception it is refused.
    const asked = await assign(mgr, emp.dee, THU, 'SHORT', {
      governedException: true,
      reason: 'Short staffed',
    });
    expect(asked.status).toBe(403);
    expect(asked.body.code ?? asked.body.errorCode).toBe(
      'ROSTER_EXCEPTION_FORBIDDEN',
    );
    // HR must say why.
    const unsaid = await assign(hr, emp.dee, THU, 'SHORT', {
      governedException: true,
    });
    expect(unsaid.status).toBe(400);
    expect(await rosterRows(emp.dee, THU)).toHaveLength(0);
    // Marking someone off on a leave day needs no exception.
    expect((await assign(mgr, emp.dee, THU, 'OFF')).status).toBe(200);

    const allowed = await assign(hr, emp.dee, THU, 'SHORT', {
      governedException: true,
      reason: 'Covering the clinic',
    });
    expect(allowed.status).toBe(200);
    const audit = await prisma.auditLog.findFirst({
      where: {
        tenantId,
        action: 'ROSTER_GOVERNED_EXCEPTION',
        entityId: allowed.body.id,
      },
    });
    expect(audit?.afterSnapshot).toMatchObject({
      reason: 'Covering the clinic',
      overrides: 'APPROVED_LEAVE',
    });
    const assigned = await prisma.auditLog.findMany({
      where: {
        tenantId,
        action: 'ROSTER_ENTRY_ASSIGNED',
        entityId: allowed.body.id,
      },
    });
    expect(assigned.length).toBeGreaterThan(0);
    // Updating an entry records what it was before.
    expect(JSON.stringify(assigned[0])).toContain('isOff');
  });

  it('counts coverage per day against a minimum, flagging the shortfall', async () => {
    // Friday: Ana, Bo and Cy all work the pattern DAY shift; Fox and Hal's team is the same.
    const res = await call(
      mgr,
      'get',
      `/work-roster/coverage?from=${FRI}&to=${FRI}&teamId=${teamId}&shiftTemplateId=${shiftId.DAY}&minimum=5`,
    );
    expect(res.status).toBe(200);
    // mgr, ana, bo, cy, fox work Friday in the team; hal works weekends.
    expect(res.body.days[0]).toMatchObject({
      date: FRI,
      rostered: 5,
      minimum: 5,
      shortfall: 0,
      short: false,
    });
    const short = await call(
      mgr,
      'get',
      `/work-roster/coverage?from=${FRI}&to=${FRI}&teamId=${teamId}&shiftTemplateId=${shiftId.DAY}&minimum=7`,
    );
    expect(short.body.days[0]).toMatchObject({
      rostered: 5,
      shortfall: 2,
      short: true,
    });
    // Thursday: Bo is on NIGHT, so a DAY-only count loses him.
    const thu = await call(
      mgr,
      'get',
      `/work-roster/coverage?from=${THU}&to=${THU}&teamId=${teamId}&shiftTemplateId=${shiftId.DAY}&minimum=5`,
    );
    expect(thu.body.days[0]).toMatchObject({
      rostered: 4,
      shortfall: 1,
      short: true,
    });
  });

  // ------------------------------------------------------------ open shifts

  describe('open shifts', () => {
    const open = (day: string, shift: string, withTeam = true) =>
      call(mgr, 'post', '/work-open-shifts', {
        forDate: day,
        shiftTemplateId: shiftId[shift],
        ...(withTeam ? { teamId } : {}),
      });

    it('lets a manager open a shift, an employee not', async () => {
      expect(
        (
          await call(ana, 'post', '/work-open-shifts', {
            forDate: SAT,
            shiftTemplateId: shiftId.DAY,
            teamId,
          })
        ).status,
      ).toBe(403);
      // A manager cannot open a shift for no team: that is tenant-wide reach.
      expect((await open(SAT, 'DAY', false)).status).toBe(403);
      expect((await open(SAT, 'RETIRED')).status).toBe(404);
      const made = await open(SAT, 'DAY');
      expect(made.status).toBe(201);
      expect(made.body).toMatchObject({ status: 'OPEN', teamId });
      // HR may open one for nobody in particular.
      const anyone = await call(hr, 'post', '/work-open-shifts', {
        forDate: SAT,
        shiftTemplateId: shiftId.DAY,
      });
      expect(anyone.status).toBe(201);
      await call(hr, 'post', `/work-open-shifts/${anyone.body.id}/cancel`);
    });

    it('lets exactly one of two simultaneous claims win', async () => {
      const made = await open(SUN, 'DAY');
      const id = made.body.id as string;
      const [a, b] = await Promise.all([
        call(ana, 'post', `/work-open-shifts/${id}/claim`),
        call(cy, 'post', `/work-open-shifts/${id}/claim`),
      ]);
      const statuses = [a.status, b.status].sort();
      expect(statuses).toEqual([201, 409]);
      const loser = a.status === 409 ? a : b;
      expect(loser.body.code ?? loser.body.errorCode).toBe(
        'ROSTER_OPEN_SHIFT_TAKEN',
      );
      const winnerId = a.status === 201 ? emp.ana : emp.cy;
      const row = await prisma.openShift.findFirstOrThrow({ where: { id } });
      expect(row).toMatchObject({
        status: 'CLAIMED',
        claimedByEmployeeId: winnerId,
      });
      const entries = await prisma.rosterEntry.findMany({
        where: { tenantId, forDate: new Date(SUN) },
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        employeeId: winnerId,
        source: 'OPEN_SHIFT',
        shiftTemplateId: shiftId.DAY,
      });
      // The Sunday now counts toward the winner's capacity.
      expect(await dayOf(hr, winnerId, SUN)).toMatchObject({
        working: true,
        source: 'OPEN_SHIFT',
      });
    });

    it('re-validates on claim: a busy day, leave, overlap and another team all refuse and leave the shift open', async () => {
      const busy = await open(MON, 'SHORT');
      const claimBusy = await call(
        ana,
        'post',
        `/work-open-shifts/${busy.body.id}/claim`,
      );
      expect(claimBusy.status).toBe(409);
      expect(claimBusy.body.code ?? claimBusy.body.errorCode).toBe(
        'ROSTER_DAY_BUSY',
      );
      // The claim was rolled back as a whole: the shift is still open to others.
      expect(
        (
          await prisma.openShift.findFirstOrThrow({
            where: { id: busy.body.id },
          })
        ).status,
      ).toBe('OPEN');

      // Dee is on a day off Thursday by an entry, but on leave too; use teamless shift.
      await call(
        hr,
        'delete',
        `/work-roster/entries?employeeId=${emp.dee}&forDate=${THU}`,
      );
      const leave = await call(hr, 'post', '/work-open-shifts', {
        forDate: THU,
        shiftTemplateId: shiftId.DAY,
      });
      const claimLeave = await call(
        dee,
        'post',
        `/work-open-shifts/${leave.body.id}/claim`,
      );
      expect(claimLeave.status).toBe(409);
      expect(claimLeave.body.code ?? claimLeave.body.errorCode).toBe(
        'ROSTER_ON_LEAVE',
      );
      expect(
        (
          await prisma.openShift.findFirstOrThrow({
            where: { id: leave.body.id },
          })
        ).status,
      ).toBe('OPEN');

      // Fox is off Sunday; a 22:00-10:00 shift Sunday spills into Monday's 09:00.
      const spill = await open(SUN, 'LONGNIGHT');
      const claimSpill = await call(
        fox,
        'post',
        `/work-open-shifts/${spill.body.id}/claim`,
      );
      expect(claimSpill.status).toBe(409);
      expect(claimSpill.body.code ?? claimSpill.body.errorCode).toBe(
        'ROSTER_SHIFT_OVERLAP',
      );
      expect(
        (
          await prisma.openShift.findFirstOrThrow({
            where: { id: spill.body.id },
          })
        ).status,
      ).toBe('OPEN');

      // Dee has no team: a team shift is not hers to claim.
      const team = await open(SAT, 'DAY');
      const claimTeam = await call(
        dee,
        'post',
        `/work-open-shifts/${team.body.id}/claim`,
      );
      expect(claimTeam.status).toBe(403);
      expect(claimTeam.body.code ?? claimTeam.body.errorCode).toBe(
        'ROSTER_OPEN_SHIFT_NOT_IN_TEAM',
      );
      // Another tenant cannot even see it.
      expect(
        (await call(foreign, 'post', `/work-open-shifts/${team.body.id}/claim`))
          .status,
      ).toBe(404);
    });

    it('lists what is open to the caller, and withdraws a shift once', async () => {
      const list = await call(
        ana,
        'get',
        `/work-open-shifts?from=${SAT}&to=${SAT}`,
      );
      expect(list.status).toBe(200);
      expect(list.body.items.length).toBeGreaterThan(0);
      // Dee, in no team, sees only teamless shifts.
      const deeList = await call(
        dee,
        'get',
        `/work-open-shifts?from=${SAT}&to=${SAT}`,
      );
      expect(
        deeList.body.items.every(
          (i: { teamId: string | null }) => i.teamId === null,
        ),
      ).toBe(true);
      const target = list.body.items[0];
      expect(
        (await call(ana, 'post', `/work-open-shifts/${target.id}/cancel`))
          .status,
      ).toBe(403);
      expect(
        (await call(mgr, 'post', `/work-open-shifts/${target.id}/cancel`))
          .status,
      ).toBe(201);
      expect(
        (await call(mgr, 'post', `/work-open-shifts/${target.id}/cancel`))
          .status,
      ).toBe(409);
      // A withdrawn shift cannot be claimed.
      const claim = await call(
        ana,
        'post',
        `/work-open-shifts/${target.id}/claim`,
      );
      expect(claim.status).toBe(409);
    });
  });

  // ------------------------------------------------------------------ swaps

  describe('swaps', () => {
    const request_ = (
      actor: HttpActor,
      counterpart: string,
      requesterDate: string,
      counterpartDate: string,
    ) =>
      call(actor, 'post', '/work-shift-swaps', {
        counterpartEmployeeId: counterpart,
        requesterDate,
        counterpartDate,
      });
    const respond = (
      actor: HttpActor,
      id: string,
      response: 'accept' | 'decline',
    ) => call(actor, 'post', `/work-shift-swaps/${id}/respond`, { response });
    const decide = (
      actor: HttpActor,
      id: string,
      decision: 'approve' | 'reject',
      note?: string,
    ) =>
      call(actor, 'post', `/work-shift-swaps/${id}/decide`, { decision, note });

    it('lists only name, code and id as candidates, never yourself', async () => {
      const res = await call(
        ana,
        'get',
        '/work-shift-swaps/candidates?search=cy',
      );
      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeGreaterThan(0);
      expect(res.body.items.length).toBeLessThanOrEqual(20);
      for (const item of res.body.items) {
        expect(Object.keys(item).sort()).toEqual([
          'employeeCode',
          'fullName',
          'id',
        ]);
      }
      const all = await call(ana, 'get', '/work-shift-swaps/candidates');
      const ids = all.body.items.map((i: { id: string }) => i.id);
      expect(ids).not.toContain(emp.ana);
      expect(ids).not.toContain(emp.gone);
      expect(ids).not.toContain(foreignEmployee);
      const shifts = await call(
        ana,
        'get',
        `/work-shift-swaps/candidates/${emp.cy}/shifts?from=${MON}&to=${WED}`,
      );
      expect(shifts.status).toBe(200);
      expect(shifts.body.items[0]).toEqual(
        expect.objectContaining({
          date: MON,
          shiftCode: `DAY-${suffix}`,
          minutes: 480,
        }),
      );
      expect(Object.keys(shifts.body.items[0]).sort()).toEqual([
        'date',
        'minutes',
        'shiftCode',
        'shiftId',
        'shiftName',
      ]);
      expect(
        (
          await call(
            ana,
            'get',
            `/work-shift-swaps/candidates/${foreignEmployee}/shifts?from=${MON}&to=${WED}`,
          )
        ).status,
      ).toBe(404);
    });

    it('rejects a swap with yourself, a stranger from another tenant, or a day with no shift', async () => {
      expect((await request_(ana, emp.ana, TUE, TUE)).status).toBe(400);
      expect((await request_(ana, foreignEmployee, TUE, TUE)).status).toBe(404);
      expect((await request_(ana, emp.cy, SAT, TUE)).status).toBe(409);
      expect((await request_(ana, emp.cy, TUE, SAT)).status).toBe(409);
      expect((await request_(ana, emp.gone, TUE, TUE)).status).toBe(409);
    });

    it('swaps two shifts end to end, and both calendars and capacities show it', async () => {
      // Tuesday: Ana works SHORT (4h, manual), Cy works the pattern DAY (8h).
      const anaBefore = await netFor(emp.ana, MON, NEXT_MON);
      const cyBefore = await netFor(emp.cy, MON, NEXT_MON);
      const made = await request_(ana, emp.cy, TUE, TUE);
      expect(made.status).toBe(201);
      expect(made.body.status).toBe('PENDING_COUNTERPART');
      const id = made.body.id as string;

      // Only the counterpart answers; nobody else can decide yet.
      expect((await respond(bo, id, 'accept')).status).toBe(403);
      expect((await respond(ana, id, 'accept')).status).toBe(403);
      expect((await decide(mgr, id, 'approve')).status).toBe(409);
      const accepted = await respond(cy, id, 'accept');
      expect(accepted.status).toBe(201);
      expect(accepted.body.status).toBe('PENDING_APPROVAL');
      expect((await respond(cy, id, 'accept')).status).toBe(409);

      // Neither party decides; an employee has no decision route at all.
      expect((await decide(ana, id, 'approve')).status).toBe(403);
      const inbox = await call(mgr, 'get', '/work-shift-swaps?view=approvals');
      expect(inbox.body.items.map((i: { id: string }) => i.id)).toContain(id);
      const none = await call(ana, 'get', '/work-shift-swaps?view=approvals');
      expect(none.body.items).toEqual([]);

      const approved = await decide(mgr, id, 'approve', 'Fine by me');
      expect(approved.status).toBe(201);
      expect(approved.body).toMatchObject({
        status: 'APPROVED',
        decisionNote: 'Fine by me',
      });
      expect(await dayOf(ana, emp.ana, TUE)).toMatchObject({
        shiftCode: `DAY-${suffix}`,
        minutes: 480,
        source: 'SWAP',
      });
      expect(await dayOf(cy, emp.cy, TUE)).toMatchObject({
        shiftCode: `SHORT-${suffix}`,
        minutes: 240,
        source: 'SWAP',
      });
      // The capacity API moves by exactly the difference between the two shifts.
      const anaAfter = await netFor(emp.ana, MON, NEXT_MON);
      const cyAfter = await netFor(emp.cy, MON, NEXT_MON);
      expect(anaAfter.netCapacityMinutes - anaBefore.netCapacityMinutes).toBe(
        240,
      );
      expect(cyAfter.netCapacityMinutes - cyBefore.netCapacityMinutes).toBe(
        -240,
      );

      // Every transition is audited, before and after.
      const audit = await prisma.auditLog.findMany({
        where: { tenantId, entityId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(audit.map((a) => a.action)).toEqual([
        'SHIFT_SWAP_REQUESTED',
        'SHIFT_SWAP_ACCEPTED',
        'SHIFT_SWAP_APPROVED',
      ]);
      expect(audit[2].beforeSnapshot).toMatchObject({
        status: 'PENDING_APPROVAL',
      });
      expect(audit[2].afterSnapshot).toMatchObject({ status: 'APPROVED' });
      // A settled swap cannot be decided or cancelled again.
      expect((await decide(mgr, id, 'approve')).status).toBe(409);
      expect(
        (await call(ana, 'post', `/work-shift-swaps/${id}/cancel`)).status,
      ).toBe(409);
    });

    it('never lets a party decide their own swap, even holding the manage key', async () => {
      // The manager asks Ana to swap Friday; HR decides, the manager cannot.
      const made = await request_(mgr, emp.ana, FRI, FRI);
      expect(made.status).toBe(201);
      await respond(ana, made.body.id, 'accept');
      const own = await decide(mgr, made.body.id, 'approve');
      expect(own.status).toBe(403);
      expect(own.body.code ?? own.body.errorCode).toBe(
        'ROSTER_SWAP_PARTY_CANNOT_DECIDE',
      );
      const rejected = await decide(
        hr,
        made.body.id,
        'reject',
        'Not this week',
      );
      expect(rejected.status).toBe(201);
      expect(rejected.body).toMatchObject({
        status: 'REJECTED',
        decisionNote: 'Not this week',
      });
    });

    it('a decline, and a cancel by the requester, end the request', async () => {
      const declined = await request_(cy, emp.bo, FRI, FRI);
      expect((await respond(bo, declined.body.id, 'decline')).body.status).toBe(
        'REJECTED',
      );
      const cancelled = await request_(cy, emp.bo, FRI, FRI);
      expect(
        (
          await call(
            bo,
            'post',
            `/work-shift-swaps/${cancelled.body.id}/cancel`,
          )
        ).status,
      ).toBe(403);
      const done = await call(
        cy,
        'post',
        `/work-shift-swaps/${cancelled.body.id}/cancel`,
      );
      expect(done.body.status).toBe('CANCELLED');
      expect((await respond(bo, cancelled.body.id, 'accept')).status).toBe(409);
    });

    it('a swap that became invalid is rejected with the reason and changes nothing', async () => {
      const made = await request_(ana, emp.cy, NEXT_MON, NEXT_MON);
      await respond(cy, made.body.id, 'accept');
      // Leave is approved for Cy after the request was accepted.
      const type = await prisma.leaveType.findFirstOrThrow({
        where: { tenantId },
      });
      await prisma.leaveRequest.create({
        data: {
          tenantId,
          employeeId: emp.cy,
          leaveTypeId: type.id,
          startDate: new Date(NEXT_MON),
          endDate: new Date(NEXT_MON),
          totalDays: '1',
          status: 'APPROVED',
        },
      });
      const res = await decide(mgr, made.body.id, 'approve');
      expect(res.status).toBe(409);
      expect(res.body.code ?? res.body.errorCode).toBe('ROSTER_ON_LEAVE');
      const row = await prisma.shiftSwapRequest.findFirstOrThrow({
        where: { id: made.body.id },
      });
      expect(row.status).toBe('REJECTED');
      expect(row.decisionNote).toContain('approved leave');
      expect(await rosterRows(emp.ana, NEXT_MON)).toHaveLength(0);
      expect(await rosterRows(emp.cy, NEXT_MON)).toHaveLength(0);
    });

    it('a counterpart who left is caught at approval time', async () => {
      const made = await request_(ana, emp.fox, NEXT_TUE, NEXT_TUE);
      await respond(fox, made.body.id, 'accept');
      await prisma.employee.update({
        where: { id: emp.fox },
        data: { employmentStatus: 'TERMINATED' },
      });
      const res = await decide(mgr, made.body.id, 'approve');
      expect(res.status).toBe(409);
      expect(res.body.code ?? res.body.errorCode).toBe(
        'ROSTER_EMPLOYEE_INACTIVE',
      );
      expect(
        (
          await prisma.shiftSwapRequest.findFirstOrThrow({
            where: { id: made.body.id },
          })
        ).status,
      ).toBe('REJECTED');
      expect(await rosterRows(emp.ana, NEXT_TUE)).toHaveLength(0);
    });

    it('two approvals at once produce one outcome and one set of entries', async () => {
      const made = await request_(bo, emp.cy, NEXT_WED, NEXT_WED);
      await respond(cy, made.body.id, 'accept');
      const [a, b] = await Promise.all([
        decide(mgr, made.body.id, 'approve'),
        decide(hr, made.body.id, 'approve'),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const entries = await prisma.rosterEntry.findMany({
        where: { tenantId, forDate: new Date(NEXT_WED), source: 'SWAP' },
      });
      expect(entries).toHaveLength(2);
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId,
            entityId: made.body.id,
            action: 'SHIFT_SWAP_APPROVED',
          },
        }),
      ).toBe(1);
    });

    it('an approval racing a cancel ends in exactly one of them', async () => {
      const made = await request_(bo, emp.hal, THU, THU);
      // Hal works weekends: no shift on Thursday, so this one is refused outright.
      expect(made.status).toBe(409);
      const real = await request_(bo, emp.cy, NEXT_THU, NEXT_THU);
      await respond(cy, real.body.id, 'accept');
      const [approve, cancel] = await Promise.all([
        decide(hr, real.body.id, 'approve'),
        call(bo, 'post', `/work-shift-swaps/${real.body.id}/cancel`),
      ]);
      const wins = [approve.status, cancel.status].filter((s) => s === 201);
      expect(wins).toHaveLength(1);
      const row = await prisma.shiftSwapRequest.findFirstOrThrow({
        where: { id: real.body.id },
      });
      const entries = await prisma.rosterEntry.findMany({
        where: { tenantId, forDate: new Date(NEXT_THU) },
      });
      if (approve.status === 201) {
        expect(row.status).toBe('APPROVED');
        expect(entries).toHaveLength(2);
      } else {
        expect(row.status).toBe('CANCELLED');
        expect(entries).toHaveLength(0);
      }
    });

    it('swaps shifts across different days, each person leaving the day they gave up', async () => {
      // Ana works Friday, Hal works Saturday: Ana takes Saturday, Hal takes Friday.
      const anaBefore = await netFor(emp.ana, LATER_FRI, '2026-11-22');
      const made = await request_(ana, emp.hal, LATER_FRI, LATER_SAT);
      expect(made.status).toBe(201);
      await respond(hal, made.body.id, 'accept');
      const res = await decide(hr, made.body.id, 'approve');
      expect(res.status).toBe(201);
      expect(await dayOf(ana, emp.ana, LATER_FRI)).toMatchObject({
        working: false,
        rosteredOff: true,
        source: 'SWAP',
      });
      expect(await dayOf(ana, emp.ana, LATER_SAT)).toMatchObject({
        working: true,
        minutes: 480,
        source: 'SWAP',
      });
      expect(await dayOf(hal, emp.hal, LATER_FRI)).toMatchObject({
        working: true,
        source: 'SWAP',
      });
      expect(await dayOf(hal, emp.hal, LATER_SAT)).toMatchObject({
        working: false,
        rosteredOff: true,
      });
      // The same minutes, moved: Ana's capacity over the span is unchanged.
      const anaAfter = await netFor(emp.ana, LATER_FRI, '2026-11-22');
      expect(anaAfter.netCapacityMinutes).toBe(anaBefore.netCapacityMinutes);
    });

    it('keeps a swap request invisible to another tenant', async () => {
      const mine = await call(ana, 'get', '/work-shift-swaps?view=mine');
      const id = mine.body.items[0].id as string;
      expect(
        (
          await call(foreign, 'post', `/work-shift-swaps/${id}/respond`, {
            response: 'accept',
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await call(foreign, 'post', `/work-shift-swaps/${id}/decide`, {
            decision: 'approve',
          })
        ).status,
      ).toBe(404);
      expect(
        (await call(foreign, 'post', `/work-shift-swaps/${id}/cancel`)).status,
      ).toBe(404);
    });
  });

  // ------------------------------------------------------ daily-update duty

  it('an off entry removes the per-shift daily-update obligation, a swap-given shift adds it', async () => {
    await call(hr, 'put', '/daily-updates/policy', {
      enabled: true,
      workingDays: [1, 2, 3, 4, 5, 6, 7],
      deadlineMinutes: 1080,
      timezone: 'UTC',
    });
    const policy = await call(hr, 'put', '/daily-updates/scope-policies', {
      businessUnitId: unit,
      cadence: 'PER_SHIFT',
      deadlineMinutes: 30,
    });
    expect(policy.status).toBeLessThan(300);
    const ids = (res: { body: { people: { employeeId: string }[] } }) =>
      res.body.people.map((p) => p.employeeId);

    // 2026-11-16 is a Monday that the roster has not touched: Ana owes by pattern.
    const plain = '2026-11-16';
    expect(
      ids(await call(hr, 'get', `/daily-updates/missing?date=${plain}`)),
    ).toContain(emp.ana);
    expect((await assign(hr, emp.ana, plain, 'OFF')).status).toBe(200);
    const off = await call(hr, 'get', `/daily-updates/missing?date=${plain}`);
    expect(ids(off)).not.toContain(emp.ana);
    // Saturday is no pattern day for Ana; a shift rostered there makes her owe.
    const weekend = '2026-11-14';
    expect(
      ids(await call(hr, 'get', `/daily-updates/missing?date=${weekend}`)),
    ).not.toContain(emp.ana);
    expect((await assign(hr, emp.ana, weekend, 'DAY')).status).toBe(200);
    expect(
      ids(await call(hr, 'get', `/daily-updates/missing?date=${weekend}`)),
    ).toContain(emp.ana);
  });
});
