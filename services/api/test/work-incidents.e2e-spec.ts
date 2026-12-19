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
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-37.S2: operational incidents, access-scoped investigation, corrective
 * and preventive actions, service feedback. Real database, real guards, real HTTP.
 *
 * Cast (all one tenant unless stated): ana, bo (employees, unit A), cy (employee,
 * unit B), maya (unit A manager: read + investigate, NOT manage), ria (unit A reader
 * only), hana and ivan (tenant-wide managers), outsider (another tenant).
 *
 * Hand-calculated figures: ratings 5, 2 and an anonymous 4 give 11/3 across the
 * tenant (hana) and (5 + 2) / 2 = 3.5 for maya, who cannot reach cy's anonymous one.
 */
describeWithDatabase()('Incidents, CAPA and service feedback (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let assetId: string;
  let otherAssetId: string;
  let ana: HttpActor;
  let bo: HttpActor;
  let cy: HttpActor;
  let maya: HttpActor;
  let ria: HttpActor;
  let hana: HttpActor;
  let ivan: HttpActor;
  let outsider: HttpActor;
  const emp: Record<string, string> = {};
  const uid: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;

  const call = (
    actor: HttpActor,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body ? req.send(body) : req;
  };
  const code = (body: Record<string, unknown>) =>
    (body.code ?? body.errorCode) as string | undefined;
  const hoursAgo = (h: number) =>
    new Date(Date.now() - h * 3_600_000).toISOString();
  const daysFromNow = (d: number) =>
    new Date(Date.now() + d * 86_400_000).toISOString();

  const mk = async (
    label: string,
    unit: string,
    level: SecurityAccessLevel,
    keys: string[],
    incident: Partial<Record<SecurityPrivilege, SecurityAccessLevel>>,
    forTenant = tenantId,
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys,
      level,
      privileges: [P.READ],
      employee: {},
    });
    emp[label] = made.employeeId;
    uid[label] = made.actor.id;
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: Object.entries(incident).map(([privilege, accessLevel]) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey: ENTITY_KEYS.WORK_INCIDENTS,
        privilege: privilege as SecurityPrivilege,
        accessLevel,
      })),
    });
    return made.actor;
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
    fixtures = new DbFixtures(prisma, 'winc');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('winc');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unitA = await fixtures.createBusinessUnit(tenantId, org);
    const unitB = await fixtures.createBusinessUnit(tenantId, org, 'other');
    assetId = (
      await prisma.workAsset.create({
        data: { tenantId, key: `PRESS-${suffix}`, name: 'Press 7' },
        select: { id: true },
      })
    ).id;

    const report = ['work-incidents.report'];
    const read = ['work-incidents.read'];
    const investigate = ['work-incidents.investigate'];
    const manage = ['work-incidents.manage'];
    ana = await mk('ana', unitA, S.SELF, report, { [P.CREATE]: S.SELF });
    bo = await mk('bo', unitA, S.SELF, report, { [P.CREATE]: S.SELF });
    cy = await mk('cy', unitB, S.SELF, report, { [P.CREATE]: S.SELF });
    maya = await mk(
      'maya',
      unitA,
      S.BUSINESS_UNIT,
      [...report, ...read, ...investigate],
      {
        [P.CREATE]: S.SELF,
        [P.READ]: S.BUSINESS_UNIT,
        [P.WRITE]: S.BUSINESS_UNIT,
      },
    );
    ria = await mk('ria', unitA, S.BUSINESS_UNIT, read, {
      [P.READ]: S.BUSINESS_UNIT,
    });
    const all = [...report, ...read, ...investigate, ...manage];
    const allPrivs = {
      [P.CREATE]: S.SELF,
      [P.READ]: S.TENANT,
      [P.WRITE]: S.TENANT,
      [P.MANAGE]: S.TENANT,
    };
    hana = await mk('hana', unitA, S.TENANT, all, allPrivs);
    ivan = await mk('ivan', unitA, S.TENANT, all, allPrivs);

    const other = await fixtures.createTenant('wincx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    otherAssetId = (
      await prisma.workAsset.create({
        data: {
          tenantId: other.id,
          key: `FX-${suffix}`,
          name: 'Foreign press',
        },
        select: { id: true },
      })
    ).id;
    outsider = await mk('outsider', unitX, S.TENANT, all, allPrivs, other.id);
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
      await attempt('feedback', () =>
        prisma.workServiceFeedback.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actions', () =>
        prisma.workIncidentAction.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('incidents', () =>
        prisma.workIncident.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('assets', () =>
        prisma.workAsset.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    // A cleanup failure is reported, never swallowed.
    if (failures.length) throw new Error(failures.join('\n'));
  });

  const reportBody = (over: object = {}) => ({
    kind: 'INCIDENT',
    severity: 'HIGH',
    title: 'Guard missing on press 7',
    description: 'The light curtain was bypassed during a changeover.',
    occurredAt: hoursAgo(3),
    ...over,
  });
  const file = async (by: HttpActor, over: object = {}) => {
    const made = await call(by, 'post', '/work-incidents', reportBody(over));
    expect(made.status).toBe(201);
    return made.body;
  };

  let high: any; // ana, HIGH, linked to the press
  let low: any; // ana, LOW
  let anon: any; // cy, CRITICAL hazard, anonymous

  describe('reporting', () => {
    it('lets any employee report, links the asset, and names only the reporter to themself', async () => {
      high = await file(ana, { assetId });
      low = await file(ana, { severity: 'LOW', title: 'Wet floor by dock' });
      anon = await file(cy, {
        kind: 'HAZARD',
        severity: 'CRITICAL',
        title: 'Loose ladder rung',
        anonymous: true,
      });
      expect(high).toMatchObject({
        status: 'REPORTED',
        assetId,
        isOwnReport: true,
        anonymous: false,
        reporter: { employeeId: emp.ana },
      });
      const mine = await call(ana, 'get', '/work-incidents/mine');
      expect(mine.body.meta.total).toBe(2);
      expect(JSON.stringify(mine.body)).not.toContain(emp.cy);
      const own = await call(cy, 'get', `/work-incidents/mine/${anon.id}`);
      expect(own.status).toBe(200);
      expect(
        (await call(ana, 'get', `/work-incidents/mine/${anon.id}`)).status,
      ).toBe(404);
    });

    it('rejects an unknown field, a future time and a foreign asset', async () => {
      expect(
        (await call(ana, 'post', '/work-incidents', reportBody({ tenantId })))
          .status,
      ).toBe(400);
      const future = await call(
        ana,
        'post',
        '/work-incidents',
        reportBody({ occurredAt: daysFromNow(2) }),
      );
      expect(future.status).toBe(400);
      expect(code(future.body)).toBe('WORK_INCIDENT_TIME_INVALID');
      const foreign = await call(
        ana,
        'post',
        '/work-incidents',
        reportBody({ assetId: otherAssetId }),
      );
      expect(foreign.status).toBe(400);
      expect(code(foreign.body)).toBe('WORK_INCIDENT_LINK_INVALID');
    });

    it('has no delete route at all', async () => {
      expect(
        (await call(hana, 'delete', `/work-incidents/${low.id}`)).status,
      ).toBe(404);
      expect(
        (await call(ana, 'delete', `/work-incidents/mine/${low.id}`)).status,
      ).toBe(404);
    });
  });

  describe('who sees what', () => {
    it('shows a reader their reach without the reporter, findings or the anonymous report', async () => {
      const list = await call(ria, 'get', '/work-incidents');
      expect(list.status).toBe(200);
      // ria reaches unit A: ana's two reports. cy is unit B and anonymous besides.
      expect(list.body.meta.total).toBe(2);
      const text = JSON.stringify(list.body);
      expect(text).not.toContain(emp.ana);
      expect(text).not.toContain(emp.cy);
      expect(list.body.items.every((i: any) => i.reporterHidden === true)).toBe(
        true,
      );
      expect(
        list.body.items.every((i: any) => i.investigationRestricted === true),
      ).toBe(true);
      expect(
        (await call(ria, 'get', `/work-incidents/${anon.id}`)).status,
      ).toBe(404);
    });

    it('shows a manager their reporting line but never the anonymous report of another unit', async () => {
      const list = await call(maya, 'get', '/work-incidents');
      expect(list.body.meta.total).toBe(2);
      expect(
        (await call(maya, 'get', `/work-incidents/${anon.id}`)).status,
      ).toBe(404);
    });

    it('shows the tenant-wide manager everything, naming the reporter only when not anonymous', async () => {
      const list = await call(hana, 'get', '/work-incidents');
      expect(list.body.meta.total).toBe(3);
      const byId = Object.fromEntries(
        list.body.items.map((i: any) => [i.id, i]),
      );
      expect(byId[high.id].reporter).toMatchObject({
        employeeId: emp.ana,
        name: 'ana Test',
      });
      expect(byId[anon.id].reporter).toBeNull();
      expect(byId[anon.id].reporterHidden).toBe(true);
      const text = JSON.stringify(list.body);
      expect(text).not.toContain(emp.cy);
      expect(text).not.toContain(uid.cy);
    });

    it('is invisible across tenants: 404 on read and write, an empty list, no leak', async () => {
      for (const path of [
        `/work-incidents/${high.id}`,
        `/work-incidents/mine/${high.id}`,
      ]) {
        expect((await call(outsider, 'get', path)).status).toBe(404);
      }
      expect(
        (
          await call(
            outsider,
            'post',
            `/work-incidents/${high.id}/investigator`,
            {
              employeeId: emp.outsider,
            },
          )
        ).status,
      ).toBe(404);
      const list = await call(outsider, 'get', '/work-incidents');
      expect(list.body.meta.total).toBe(0);
    });

    it('keeps the audit trail of an anonymous report free of its reporter', async () => {
      const rows = await prisma.auditLog.findMany({
        where: { tenantId, entityType: 'WorkIncident', entityId: anon.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].actorUserId).toBeNull();
      expect(JSON.stringify(rows[0].afterSnapshot)).not.toContain(emp.cy);
    });
  });

  describe('suppression is not possible', () => {
    it('refuses a plain reader, and a manager voiding a HIGH report', async () => {
      const reader = await call(
        ria,
        'post',
        `/work-incidents/${high.id}/void`,
        {
          reason: 'not a real problem',
        },
      );
      expect(reader.status).toBe(403);
      const manager = await call(
        hana,
        'post',
        `/work-incidents/${high.id}/void`,
        {
          reason: 'not a real problem',
        },
      );
      expect(manager.status).toBe(403);
      expect(code(manager.body)).toBe('WORK_INCIDENT_VOID_NOT_ALLOWED');
      expect(
        (await call(hana, 'get', `/work-incidents/${high.id}`)).body.status,
      ).toBe('REPORTED');
    });

    it('needs a reason, then voids a LOW report with the reason kept and shown to the reporter', async () => {
      const blank = await call(
        hana,
        'post',
        `/work-incidents/${low.id}/void`,
        {},
      );
      expect(blank.status).toBe(400);
      const voided = await call(
        hana,
        'post',
        `/work-incidents/${low.id}/void`,
        {
          reason: 'Duplicate of the dock report filed earlier',
        },
      );
      expect(voided.status).toBe(201);
      expect(voided.body).toMatchObject({
        status: 'VOIDED',
        voidedByReporter: false,
      });
      const seen = await call(ana, 'get', `/work-incidents/mine/${low.id}`);
      expect(seen.body.voidReason).toBe(
        'Duplicate of the dock report filed earlier',
      );
      const audit = await prisma.auditLog.findMany({
        where: { tenantId, entityId: low.id, action: 'WORK_INCIDENT_VOIDED' },
      });
      expect(audit).toHaveLength(1);
      expect((audit[0].beforeSnapshot as any).status).toBe('REPORTED');
      expect((audit[0].afterSnapshot as any).status).toBe('VOIDED');
    });

    it('lets the reporter withdraw their own report but not once it is under investigation', async () => {
      const fresh = await file(bo, {
        severity: 'MEDIUM',
        title: 'Frayed cable',
      });
      const other = await call(
        ana,
        'post',
        `/work-incidents/mine/${fresh.id}/withdraw`,
        {
          reason: 'not mine to withdraw',
        },
      );
      expect(other.status).toBe(404);
      const own = await call(
        bo,
        'post',
        `/work-incidents/mine/${fresh.id}/withdraw`,
        {
          reason: 'Fixed before anyone saw it',
        },
      );
      expect(own.status).toBe(201);
      expect(own.body).toMatchObject({
        status: 'VOIDED',
        voidedByReporter: true,
      });
      const second = await call(
        bo,
        'post',
        `/work-incidents/mine/${fresh.id}/withdraw`,
        {
          reason: 'again please',
        },
      );
      expect(second.status).toBe(409);
    });
  });

  describe('investigation', () => {
    it('lets only a manager assign, never the reporter, and moves the report to INVESTIGATING', async () => {
      const byReader = await call(
        maya,
        'post',
        `/work-incidents/${high.id}/investigator`,
        {
          employeeId: emp.maya,
        },
      );
      expect(byReader.status).toBe(403);
      const self = await call(
        hana,
        'post',
        `/work-incidents/${high.id}/investigator`,
        {
          employeeId: emp.ana,
        },
      );
      expect(self.status).toBe(409);
      expect(code(self.body)).toBe('WORK_INCIDENT_INVESTIGATOR_IS_REPORTER');
      const ok = await call(
        hana,
        'post',
        `/work-incidents/${high.id}/investigator`,
        {
          employeeId: emp.maya,
        },
      );
      expect(ok.status).toBe(201);
      expect(ok.body.status).toBe('INVESTIGATING');
      const anonAssigned = await call(
        hana,
        'post',
        `/work-incidents/${anon.id}/investigator`,
        {
          employeeId: emp.maya,
        },
      );
      expect(anonAssigned.status).toBe(201);
    });

    it('shows the investigator the non-anonymous reporter, and never the anonymous one', async () => {
      const seen = await call(maya, 'get', `/work-incidents/${high.id}`);
      expect(seen.body.reporter).toMatchObject({ employeeId: emp.ana });
      expect(seen.body.investigator).toMatchObject({ employeeId: emp.maya });
      const hidden = await call(maya, 'get', `/work-incidents/${anon.id}`);
      expect(hidden.status).toBe(200);
      expect(hidden.body.reporter).toBeNull();
      expect(JSON.stringify(hidden.body)).not.toContain(emp.cy);
    });

    it('lets only the assigned investigator write findings', async () => {
      const stranger = await call(
        ivan,
        'patch',
        `/work-incidents/${high.id}/investigation`,
        {
          findings: 'ivan is a manager, not the investigator',
        },
      );
      expect(stranger.status).toBe(404);
      const reader = await call(
        ria,
        'patch',
        `/work-incidents/${high.id}/investigation`,
        {
          findings: 'x',
        },
      );
      expect(reader.status).toBe(403);
      const ok = await call(
        maya,
        'patch',
        `/work-incidents/${high.id}/investigation`,
        {
          findings: 'Interlock jumpered for a quicker changeover.',
          rootCause:
            'Changeover procedure takes 40 minutes without the bypass.',
          rootCauseClass: 'MANAGEMENT',
        },
      );
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ rootCauseClass: 'MANAGEMENT' });
      // A plain reader of the same record still sees no findings.
      const redacted = await call(ria, 'get', `/work-incidents/${high.id}`);
      expect(redacted.body.findings).toBeNull();
      expect(redacted.body.rootCause).toBeNull();
    });

    it('rejects a stale version with 409', async () => {
      const stale = await call(
        maya,
        'patch',
        `/work-incidents/${high.id}/investigation`,
        {
          findings: 'late edit',
          version: 0,
        },
      );
      expect(stale.status).toBe(409);
      expect(code(stale.body)).toBe('WORK_INCIDENT_CHANGED');
    });
  });

  describe('corrective and preventive actions', () => {
    let a1: any; // owner bo
    let a2: any; // owner hana (a manager who owns work)

    it('raises actions with an owner and a due date, never in the past', async () => {
      const past = await call(
        maya,
        'post',
        `/work-incidents/${high.id}/actions`,
        {
          kind: 'CORRECTIVE',
          title: 'Restore the interlock',
          ownerEmployeeId: emp.bo,
          dueDate: daysFromNow(-2),
        },
      );
      expect(past.status).toBe(400);
      const made = await call(
        maya,
        'post',
        `/work-incidents/${high.id}/actions`,
        {
          kind: 'CORRECTIVE',
          title: 'Restore the interlock',
          ownerEmployeeId: emp.bo,
          dueDate: daysFromNow(3),
        },
      );
      expect(made.status).toBe(201);
      a1 = made.body;
      const second = await call(
        maya,
        'post',
        `/work-incidents/${high.id}/actions`,
        {
          kind: 'PREVENTIVE',
          title: 'Shorten the changeover',
          ownerEmployeeId: emp.hana,
          dueDate: daysFromNow(10),
        },
      );
      a2 = second.body;
      expect(second.status).toBe(201);
      const reader = await call(
        ria,
        'post',
        `/work-incidents/${high.id}/actions`,
        {
          kind: 'CORRECTIVE',
          title: 'x y z',
          ownerEmployeeId: emp.bo,
          dueDate: daysFromNow(3),
        },
      );
      expect(reader.status).toBe(403);
    });

    it('counts an open action as overdue only once its whole due day has passed', async () => {
      const day = 86_400_000;
      const startOfToday = new Date(Math.floor(Date.now() / day) * day);
      // Due yesterday: overdue. Due today: not overdue, however late in the day it is.
      await prisma.workIncidentAction.update({
        where: { id: a1.id },
        data: { dueDate: new Date(startOfToday.getTime() - day) },
      });
      const overdue = await call(
        hana,
        'get',
        '/work-incidents/actions?overdue=true',
      );
      expect(overdue.body.meta.total).toBe(1);
      expect(overdue.body.items[0]).toMatchObject({ id: a1.id, overdue: true });
      await prisma.workIncidentAction.update({
        where: { id: a1.id },
        data: { dueDate: startOfToday },
      });
      const today = await call(
        hana,
        'get',
        '/work-incidents/actions?overdue=true',
      );
      expect(today.body.meta.total).toBe(0);
      // The flag on the row itself agrees with the filter, not only the filter.
      const unfiltered = await call(hana, 'get', '/work-incidents/actions');
      expect(
        unfiltered.body.items.find((i: any) => i.id === a1.id),
      ).toMatchObject({
        status: 'OPEN',
        overdue: false,
      });
      const summary = await call(hana, 'get', '/work-incidents/summary');
      expect(summary.body.overdueActions).toBe(0);
    });

    it('lets the owner, and only the owner, complete it; a stranger gets a 404', async () => {
      const mine = await call(bo, 'get', '/work-incidents/actions/mine');
      expect(mine.body.meta.total).toBe(1);
      expect(
        (
          await call(ana, 'post', `/work-incidents/actions/${a1.id}/complete`, {
            note: 'I did it',
          })
        ).status,
      ).toBe(404);
      const done = await call(
        bo,
        'post',
        `/work-incidents/actions/${a1.id}/complete`,
        {
          note: 'Interlock refitted and tested on three cycles.',
        },
      );
      expect(done.status).toBe(201);
      expect(done.body).toMatchObject({
        status: 'COMPLETED',
        awaitingVerification: true,
      });
      expect(done.body.overdue).toBe(false);
    });

    it('refuses to skip a step and refuses a verifier without the manage key', async () => {
      const skip = await call(
        ivan,
        'post',
        `/work-incidents/${high.id}/actions/${a2.id}/verify`,
        {
          note: 'verified without being done',
        },
      );
      expect(skip.status).toBe(409);
      expect(code(skip.body)).toBe('WORK_INCIDENT_ACTION_TRANSITION');
      const notManager = await call(
        maya,
        'post',
        `/work-incidents/${high.id}/actions/${a1.id}/verify`,
        {
          note: 'looks fine to me',
        },
      );
      expect(notManager.status).toBe(403);
    });

    it('refuses self-verification, then accepts a different verifier', async () => {
      const completed = await call(
        hana,
        'post',
        `/work-incidents/actions/${a2.id}/complete`,
        {
          note: 'New changeover sheet issued.',
        },
      );
      expect(completed.status).toBe(201);
      const self = await call(
        hana,
        'post',
        `/work-incidents/${high.id}/actions/${a2.id}/verify`,
        {
          note: 'I checked my own work',
        },
      );
      expect(self.status).toBe(403);
      expect(code(self.body)).toBe('WORK_INCIDENT_SELF_VERIFICATION');
      const other = await call(
        ivan,
        'post',
        `/work-incidents/${high.id}/actions/${a2.id}/verify`,
        {
          note: 'Sheet in use on all three shifts.',
        },
      );
      expect(other.status).toBe(201);
      expect(other.body.status).toBe('VERIFIED');
    });

    it('cannot close the incident while an action is unfinished, and names why', async () => {
      const early = await call(
        hana,
        'post',
        `/work-incidents/${high.id}/close`,
        {
          closureNote: 'closing early',
        },
      );
      expect(early.status).toBe(409);
      expect(code(early.body)).toBe('WORK_INCIDENT_NOT_CLOSABLE');
      expect(early.body.message ?? early.body.description).toContain(
        'ACTIONS_NOT_CLOSED',
      );
    });

    it('closes each action with an evidence note, then the incident, then locks them', async () => {
      const v1 = await call(
        ivan,
        'post',
        `/work-incidents/${high.id}/actions/${a1.id}/verify`,
        {
          note: 'Tested the interlock on site.',
        },
      );
      expect(v1.status).toBe(201);
      for (const a of [a1, a2]) {
        const noNote = await call(
          ivan,
          'post',
          `/work-incidents/${high.id}/actions/${a.id}/close`,
          {},
        );
        expect(noNote.status).toBe(400);
        const closed = await call(
          ivan,
          'post',
          `/work-incidents/${high.id}/actions/${a.id}/close`,
          {
            note: 'Evidence: inspection record IR-114.',
          },
        );
        expect(closed.status).toBe(201);
        expect(closed.body.status).toBe('CLOSED');
      }
      const closed = await call(
        hana,
        'post',
        `/work-incidents/${high.id}/close`,
        {
          closureNote: 'Both actions verified and closed.',
        },
      );
      expect(closed.status).toBe(201);
      expect(closed.body.status).toBe('CLOSED');
      // Immutable after closure.
      const edit = await call(
        maya,
        'patch',
        `/work-incidents/${high.id}/investigation`,
        {
          findings: 'rewriting history',
        },
      );
      expect(edit.status).toBe(409);
      const add = await call(
        maya,
        'post',
        `/work-incidents/${high.id}/actions`,
        {
          kind: 'CORRECTIVE',
          title: 'Sneak in',
          ownerEmployeeId: emp.bo,
          dueDate: daysFromNow(3),
        },
      );
      expect(add.status).toBe(409);
      const reopenAction = await call(
        ivan,
        'post',
        `/work-incidents/${high.id}/actions/${a1.id}/reopen`,
        {
          reason: 'closed incident, locked',
        },
      );
      expect(reopenAction.status).toBe(409);
    });

    it('reopens an incident only with a reason, and audits it', async () => {
      const bare = await call(
        hana,
        'post',
        `/work-incidents/${high.id}/reopen`,
        {},
      );
      expect(bare.status).toBe(400);
      const reopened = await call(
        hana,
        'post',
        `/work-incidents/${high.id}/reopen`,
        {
          reason: 'Recurrence on the night shift',
        },
      );
      expect(reopened.status).toBe(201);
      expect(reopened.body).toMatchObject({
        status: 'INVESTIGATING',
        reopenCount: 1,
      });
      const audit = await prisma.auditLog.findMany({
        where: {
          tenantId,
          entityId: high.id,
          action: 'WORK_INCIDENT_REOPENED',
        },
      });
      expect(audit).toHaveLength(1);
      expect((audit[0].afterSnapshot as any).reopenReason).toBe(
        'Recurrence on the night shift',
      );
      // The action can now be reopened too, which sends it back to its owner.
      const back = await call(
        ivan,
        'post',
        `/work-incidents/${high.id}/actions/${a1.id}/reopen`,
        {
          reason: 'Interlock failed again',
        },
      );
      expect(back.status).toBe(201);
      expect(back.body).toMatchObject({ status: 'OPEN', reopenCount: 1 });
    });

    it('can close with no action only when a justification is given', async () => {
      const lone = await file(ana, {
        severity: 'MEDIUM',
        title: 'Spill in aisle 4',
      });
      await call(hana, 'post', `/work-incidents/${lone.id}/investigator`, {
        employeeId: emp.maya,
      });
      await call(maya, 'patch', `/work-incidents/${lone.id}/investigation`, {
        findings: 'Coolant bottle left uncapped.',
        rootCause: 'One-off handling error.',
        rootCauseClass: 'WORKER_CONTROLLABLE',
      });
      const without = await call(
        hana,
        'post',
        `/work-incidents/${lone.id}/close`,
        {
          closureNote: 'Cleaned up.',
        },
      );
      expect(without.status).toBe(409);
      const justified = await call(
        hana,
        'post',
        `/work-incidents/${lone.id}/close`,
        {
          closureNote: 'Cleaned up.',
          noActionJustification: 'Isolated, no systemic cause.',
        },
      );
      expect(justified.status).toBe(201);
    });
  });

  describe('service feedback', () => {
    let fb: any;
    it('records feedback, validates the rating and hides an anonymous recorder', async () => {
      expect(
        (
          await call(ana, 'post', '/work-incidents/feedback', {
            rating: 6,
            comment: 'great',
          })
        ).status,
      ).toBe(400);
      fb = (
        await call(ana, 'post', '/work-incidents/feedback', {
          rating: 5,
          comment: 'Fast repair visit',
        })
      ).body;
      await call(ana, 'post', '/work-incidents/feedback', {
        rating: 2,
        comment: 'Waited two hours',
      });
      const anonFb = await call(cy, 'post', '/work-incidents/feedback', {
        rating: 4,
        comment: 'Polite but slow',
        anonymous: true,
      });
      expect(anonFb.status).toBe(201);
      expect(fb.recordedBy).toMatchObject({ employeeId: emp.ana });
    });

    it('averages what is visible: 11/3 across the tenant, 3.5 for a unit-A manager', async () => {
      const all = await call(hana, 'get', '/work-incidents/feedback');
      expect(all.body.meta.total).toBe(3);
      expect(all.body.meta.averageRating).toBeCloseTo(11 / 3, 5);
      expect(
        all.body.items.filter((i: any) => i.recordedBy === null),
      ).toHaveLength(1);
      expect(JSON.stringify(all.body)).not.toContain(emp.cy);
      const unitA = await call(maya, 'get', '/work-incidents/feedback');
      expect(unitA.body.meta.total).toBe(2);
      expect(unitA.body.meta.averageRating).toBeCloseTo(3.5, 5);
      expect(JSON.stringify(unitA.body)).not.toContain(emp.ana);
    });

    it('reports an average of nothing as unavailable, not zero', async () => {
      const none = await call(outsider, 'get', '/work-incidents/feedback');
      expect(none.body.meta).toMatchObject({ total: 0, averageRating: null });
    });

    it('acknowledges once, and only for a manager', async () => {
      expect(
        (
          await call(
            maya,
            'post',
            `/work-incidents/feedback/${fb.id}/acknowledge`,
            { note: 'seen it' },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await call(
            hana,
            'post',
            `/work-incidents/feedback/${fb.id}/acknowledge`,
            { note: 'Thanks, shared with the crew.' },
          )
        ).status,
      ).toBe(201);
      expect(
        (
          await call(
            hana,
            'post',
            `/work-incidents/feedback/${fb.id}/acknowledge`,
            { note: 'again please' },
          )
        ).status,
      ).toBe(409);
      expect(
        (
          await call(
            outsider,
            'post',
            `/work-incidents/feedback/${fb.id}/acknowledge`,
            { note: 'foreign' },
          )
        ).status,
      ).toBe(404);
    });
  });

  describe('no leakage', () => {
    it('never returns tenant ids, secrets or internal actor ids on any read', async () => {
      const paths = [
        '/work-incidents',
        `/work-incidents/${high.id}`,
        '/work-incidents/actions',
        '/work-incidents/feedback',
        '/work-incidents/summary',
      ];
      for (const actor of [ria, maya, hana]) {
        for (const path of paths) {
          const res = await call(actor, 'get', path);
          const text = JSON.stringify(res.body);
          for (const forbidden of [
            'passwordHash',
            'tenantId',
            otherTenantId,
            'refreshToken',
            'investigatorAssignedById',
            'closedById',
            'voidedById',
            'verifiedById',
            'completedById',
            'createdById',
          ]) {
            expect({ path, forbidden, hit: text.includes(forbidden) }).toEqual({
              path,
              forbidden,
              hit: false,
            });
          }
        }
      }
    });
  });
});
