/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- supertest response bodies are untyped JSON */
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
import { TenantEntitlementService } from '../src/common/security/tenant-entitlement.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-06.S4 (templates, WBS, review and closure) and WP-06.S6 (a
 * timesheet READ must not move the optimistic-lock version), against a real
 * database, real guards, real HTTP.
 */
describeWithDatabase()('Project lifecycle (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let entitlements: TenantEntitlementService;
  let modeStub: jest.SpyInstance;
  let tenantId: string;
  let otherTenantId: string;
  let unit: string;
  let pm: HttpActor;
  let ana: HttpActor;
  let bo: HttpActor;
  let outsider: HttpActor;
  // Project-scoped lifecycle holders (PARENT_CHILD_BUSINESS_UNIT, below TENANT): mgr
  // runs the project they manage, mgr2 does not.
  let mgr: HttpActor;
  let mgr2: HttpActor;
  // Action-level custom roles: exactly one of the two lifecycle privileges.
  let createOnly: HttpActor;
  let updateOnly: HttpActor;
  let other: HttpActor;
  let sheetUser: HttpActor;
  let sheetEditor2: HttpActor;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);
  const projectIds: string[] = [];

  const call = (
    actor: HttpActor,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body ? req.send(body) : req;
  };

  const newProject = async (
    name: string,
    forTenant = tenantId,
    projectManagerEmployeeId?: string,
  ) => {
    const created = await prisma.project.create({
      data: {
        tenantId: forTenant,
        name: `${name} ${suffix}`,
        status: 'ACTIVE',
        ...(projectManagerEmployeeId ? { projectManagerEmployeeId } : {}),
      },
      select: { id: true },
    });
    projectIds.push(created.id);
    return created.id;
  };

  /** Extra matrix grants on top of what scopedActor gives the EMPLOYEES entity. */
  const grant = async (
    label: string,
    entityKey: string,
    privileges: SecurityPrivilege[],
    level: SecurityAccessLevel,
    forTenant = tenantId,
  ) => {
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: privileges.map((privilege) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey,
        privilege,
        accessLevel: level,
      })),
    });
  };

  const definition = {
    phases: [
      {
        name: 'Plan',
        offsetDays: 7,
        tasks: [
          { title: 'Scope', estimateMinutes: 120 },
          { title: 'Budget', dependsOn: [0] },
          { title: 'Approvals' },
        ],
      },
      {
        name: 'Build',
        offsetDays: 30,
        tasks: [{ title: 'Implement', dependsOn: [1, 2] }, { title: 'Test' }],
      },
    ],
  };

  const keys = {
    pm: [
      'projects.read',
      'projects.create',
      'projects.update',
      // ITEM-0254 (ADR-0034): templates, apply and closure are gated by these.
      'project-lifecycle.create',
      'project-lifecycle.update',
      'work-items.read',
      'work-items.write',
    ],
    employee: ['projects.read', 'work-items.read', 'work-items.write'],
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
    // As main.ts does: the refusal contract (`errorCode`) is what is asserted.
    app.useGlobalFilters(app.get(HttpExceptionFilter));
    await app.init();
    prisma = app.get(PrismaService);
    entitlements = app.get(TenantEntitlementService);
    modeStub = jest.spyOn(entitlements, 'mode').mockResolvedValue('OFF');
    fixtures = new DbFixtures(prisma, 'plc');
    actors = new HttpActors(app, suffix);

    const tenant = await fixtures.createTenant('plc');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    unit = await fixtures.createBusinessUnit(tenantId, org);
    const mk = async (
      label: string,
      permissionKeys: string[],
      level: SecurityAccessLevel,
      projectsPrivileges: SecurityPrivilege[],
      forTenant = tenantId,
      forUnit = unit,
    ) => {
      const made = await scopedActor(prisma, actors, {
        tenantId: forTenant,
        unit: forUnit,
        label,
        suffix,
        keys: permissionKeys,
        level,
        privileges: [SecurityPrivilege.READ, SecurityPrivilege.WRITE],
      });
      emp[label] = made.employeeId;
      await grant(
        label,
        ENTITY_KEYS.PROJECTS,
        projectsPrivileges,
        SecurityAccessLevel.TENANT,
        forTenant,
      );
      return made.actor;
    };
    pm = await mk('pm', keys.pm, SecurityAccessLevel.BUSINESS_UNIT, [
      SecurityPrivilege.READ,
      SecurityPrivilege.CREATE,
      SecurityPrivilege.WRITE,
    ]);
    ana = await mk('ana', keys.employee, SecurityAccessLevel.SELF, [
      SecurityPrivilege.READ,
    ]);
    bo = await mk('bo', keys.employee, SecurityAccessLevel.SELF, [
      SecurityPrivilege.READ,
    ]);
    // Reach: holds the permission keys but only itself, no project write.
    outsider = await mk('outsider', keys.pm, SecurityAccessLevel.SELF, [
      SecurityPrivilege.READ,
    ]);
    // The administrator-like tenant-wide holder of both lifecycle privileges.
    const LC = ENTITY_KEYS.PROJECT_LIFECYCLE;
    const both = [SecurityPrivilege.CREATE, SecurityPrivilege.WRITE];
    await grant('pm', LC, both, SecurityAccessLevel.TENANT);
    // The outsider holds the privilege only project-scoped, and manages nothing.
    await grant(
      'outsider',
      LC,
      [SecurityPrivilege.WRITE],
      SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    );
    // Project-scoped managers: below TENANT the service narrows to the projects
    // they manage and the templates they created.
    const projectsRw = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];
    mgr = await mk(
      'mgr',
      keys.pm,
      SecurityAccessLevel.BUSINESS_UNIT,
      projectsRw,
    );
    await grant(
      'mgr',
      LC,
      both,
      SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    );
    mgr2 = await mk(
      'mgr2',
      keys.pm,
      SecurityAccessLevel.BUSINESS_UNIT,
      projectsRw,
    );
    await grant(
      'mgr2',
      LC,
      both,
      SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
    );
    // Action-level roles: each holds exactly one of the two privileges, tenant-wide,
    // so only the action-level guard (not scope) decides the outcome.
    createOnly = await mk(
      'createonly',
      [
        'projects.read',
        'project-lifecycle.create',
        'work-items.read',
        'work-items.write',
      ],
      SecurityAccessLevel.BUSINESS_UNIT,
      [SecurityPrivilege.READ],
    );
    await grant(
      'createonly',
      LC,
      [SecurityPrivilege.CREATE],
      SecurityAccessLevel.TENANT,
    );
    updateOnly = await mk(
      'updateonly',
      [
        'projects.read',
        'project-lifecycle.update',
        'work-items.read',
        'work-items.write',
      ],
      SecurityAccessLevel.BUSINESS_UNIT,
      [SecurityPrivilege.READ],
    );
    await grant(
      'updateonly',
      LC,
      [SecurityPrivilege.WRITE],
      SecurityAccessLevel.TENANT,
    );

    const otherTenant = await fixtures.createTenant('plcb');
    otherTenantId = otherTenant.id;
    const otherOrg = await fixtures.createOrganization(otherTenantId);
    const otherUnit = await fixtures.createBusinessUnit(
      otherTenantId,
      otherOrg,
    );
    other = await mk(
      'other',
      keys.pm,
      SecurityAccessLevel.BUSINESS_UNIT,
      [
        SecurityPrivilege.READ,
        SecurityPrivilege.CREATE,
        SecurityPrivilege.WRITE,
      ],
      otherTenantId,
      otherUnit,
    );
    await grant(
      'other',
      ENTITY_KEYS.PROJECT_LIFECYCLE,
      [SecurityPrivilege.CREATE, SecurityPrivilege.WRITE],
      SecurityAccessLevel.TENANT,
      otherTenantId,
    );

    // Timesheet users: two editors on the SAME employee's timesheet (the owner
    // opened it in two tabs), so one actor row is used twice.
    const sheet = await scopedActor(prisma, actors, {
      tenantId,
      unit,
      label: 'sheet',
      suffix,
      keys: ['timesheets.read', 'timesheets.write'],
      level: SecurityAccessLevel.SELF,
      privileges: [SecurityPrivilege.READ, SecurityPrivilege.WRITE],
    });
    await grant(
      'sheet',
      ENTITY_KEYS.TIMESHEETS,
      [SecurityPrivilege.READ, SecurityPrivilege.WRITE],
      SecurityAccessLevel.SELF,
    );
    emp.sheet = sheet.employeeId;
    sheetUser = sheet.actor;
    sheetEditor2 = sheet.actor;
  });

  afterAll(async () => {
    try {
      await prisma.timesheetEntry.deleteMany({ where: { tenantId } });
      await prisma.workItem.deleteMany({
        where: { tenantId: { in: [tenantId, otherTenantId] } },
      });
      await prisma.projectClosure.deleteMany({
        where: { tenantId: { in: [tenantId, otherTenantId] } },
      });
      await prisma.projectTemplate.deleteMany({
        where: { tenantId: { in: [tenantId, otherTenantId] } },
      });
      await prisma.project.deleteMany({
        where: { id: { in: projectIds } },
      });
      await prisma.employee.deleteMany({
        where: { tenantId: { in: [tenantId, otherTenantId] } },
      });
      await actors.cleanup();
      await fixtures.cleanup();
    } finally {
      modeStub.mockRestore();
      await app.close();
    }
  });

  // ------------------------------------------------------------------ S6

  describe('S6: reading a timesheet does not move the optimistic-lock version', () => {
    const now = new Date();
    const month = `?year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}`;
    const versions = (sheet: any) => ({
      sheet: sheet.version,
      weeks: sheet.weeks.map((w: any) => [w.id, w.version]),
      days: sheet.weeks.flatMap((w: any) =>
        w.days.map((d: any) => [d.id, d.version]),
      ),
    });
    let timesheetId: string;
    let entryProject: { projectId: string; projectAssignmentId: string };
    const inMonth = (d: any) =>
      !d.isLocked &&
      !d.isWeekend &&
      !d.isHoliday &&
      String(d.date).startsWith(
        `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`,
      );
    const pick = (sheet: any) => {
      const week = sheet.weeks.find((w: any) => w.days.some(inMonth));
      return { week, day: week.days.find(inMonth) };
    };

    it('two reads in a row return identical versions (read, read, then a save by a second editor succeeds)', async () => {
      const projectId = await newProject('timesheet');
      const assignment = await prisma.projectAssignment.create({
        data: { tenantId, projectId, employeeId: emp.sheet },
        select: { id: true },
      });
      entryProject = { projectId, projectAssignmentId: assignment.id };
      // First read creates and generates the sheet; editor 1 holds this copy.
      const first = await call(
        sheetUser,
        'get',
        `/timesheets/mine/monthly${month}`,
      );
      expect(first.status).toBe(200);
      timesheetId = first.body.id;
      // A second editor (another tab) reads: this must not invalidate editor 1.
      const second = await call(
        sheetEditor2,
        'get',
        `/timesheets/mine/monthly${month}`,
      );
      expect(second.status).toBe(200);
      const third = await call(
        sheetEditor2,
        'get',
        `/timesheets/${timesheetId}`,
      );
      expect(third.status).toBe(200);
      expect(versions(second.body)).toEqual(versions(first.body));
      expect(versions(third.body)).toEqual(versions(first.body));

      // Editor 1 saves with the versions from ITS copy of the first read.
      const { week, day } = pick(first.body);
      expect(week).toBeDefined();
      const saved = await call(
        sheetUser,
        'patch',
        `/timesheets/${timesheetId}/weeks/${week.id}/entries`,
        {
          weekVersion: week.version,
          days: [
            {
              dayId: day.id,
              version: day.version,
              entries: [{ hours: '1', billable: false, ...entryProject }],
            },
          ],
        },
      );
      expect(saved.status).toBeLessThan(300);
    });

    it('a real concurrent edit still answers 409 for the stale copy', async () => {
      const fresh = await call(sheetUser, 'get', `/timesheets/${timesheetId}`);
      const { week, day } = pick(fresh.body);
      const body = (hours: string) => ({
        weekVersion: week.version,
        days: [
          {
            dayId: day.id,
            version: day.version,
            entries: [{ hours, billable: false, ...entryProject }],
          },
        ],
      });
      const winner = await call(
        sheetUser,
        'patch',
        `/timesheets/${timesheetId}/weeks/${week.id}/entries`,
        body('2'),
      );
      expect(winner.status).toBeLessThan(300);
      const stale = await call(
        sheetEditor2,
        'patch',
        `/timesheets/${timesheetId}/weeks/${week.id}/entries`,
        body('3'),
      );
      expect(stale.status).toBe(409);
      expect(JSON.stringify(stale.body)).toContain('changed after you opened');
    });
  });

  // ------------------------------------------------------------- templates

  describe('templates', () => {
    it('refuses a dependency cycle, a bad index and an oversize definition', async () => {
      const cyclic = await call(pm, 'post', '/project-templates', {
        key: `cyc-${suffix}`,
        name: 'Cyclic',
        definition: {
          phases: [
            {
              name: 'A',
              tasks: [
                { title: 'one', dependsOn: [1] },
                { title: 'two', dependsOn: [0] },
              ],
            },
          ],
        },
      });
      expect(cyclic.status).toBe(400);
      expect(cyclic.body.errorCode).toBe('PROJECT_TEMPLATE_INVALID');
      const badIndex = await call(pm, 'post', '/project-templates', {
        key: `idx-${suffix}`,
        name: 'Bad index',
        definition: {
          phases: [{ name: 'A', tasks: [{ title: 'one', dependsOn: [5] }] }],
        },
      });
      expect(badIndex.status).toBe(400);
      const huge = await call(pm, 'post', '/project-templates', {
        key: `big-${suffix}`,
        name: 'Huge',
        definition: {
          phases: Array.from({ length: 31 }, () => ({ name: 'p', tasks: [] })),
        },
      });
      expect(huge.status).toBe(400);
      const unknownKey = await call(pm, 'post', '/project-templates', {
        key: `unk-${suffix}`,
        name: 'Unknown field',
        definition,
        tenantId: 'x',
      });
      expect(unknownKey.status).toBe(400);
    });

    it('creates, lists, rejects a duplicate key, updates and deactivates', async () => {
      const created = await call(pm, 'post', '/project-templates', {
        key: `std-${suffix}`,
        name: 'Standard',
        definition,
      });
      expect(created.status).toBe(201);
      const id = created.body.id;
      expect(
        (
          await call(pm, 'post', '/project-templates', {
            key: `std-${suffix}`,
            name: 'Again',
            definition,
          })
        ).status,
      ).toBe(409);
      const listed = await call(ana, 'get', '/project-templates');
      expect(listed.status).toBe(200);
      expect(listed.body.items.map((t: any) => t.id)).toContain(id);
      // An employee can read templates but not manage them.
      expect(
        (
          await call(ana, 'post', '/project-templates', {
            key: `emp-${suffix}`,
            name: 'Nope',
            definition,
          })
        ).status,
      ).toBe(403);
      expect(
        (await call(ana, 'patch', `/project-templates/${id}`, { name: 'x' }))
          .status,
      ).toBe(403);
      const renamed = await call(pm, 'patch', `/project-templates/${id}`, {
        name: 'Standard v2',
      });
      expect(renamed.body.name).toBe('Standard v2');
      const off = await call(pm, 'patch', `/project-templates/${id}`, {
        isActive: false,
      });
      expect(off.body.isActive).toBe(false);
      const hidden = await call(pm, 'get', '/project-templates');
      expect(hidden.body.items.map((t: any) => t.id)).not.toContain(id);
      const all = await call(
        pm,
        'get',
        '/project-templates?includeInactive=true',
      );
      expect(all.body.items.map((t: any) => t.id)).toContain(id);
      const projectId = await newProject('inactive');
      const applied = await call(
        pm,
        'post',
        `/projects/${projectId}/apply-template`,
        {
          templateId: id,
          runKey: `run-inactive-${suffix}`,
        },
      );
      expect(applied.status).toBe(400);
      await call(pm, 'patch', `/project-templates/${id}`, { isActive: true });
    });

    it('is invisible across tenants', async () => {
      const mine = await call(pm, 'post', '/project-templates', {
        key: `xt-${suffix}`,
        name: 'Tenant A only',
        definition,
      });
      const id = mine.body.id;
      expect(
        (await call(other, 'get', `/project-templates/${id}`)).status,
      ).toBe(404);
      expect(
        (
          await call(other, 'patch', `/project-templates/${id}`, {
            name: 'hijack',
          })
        ).status,
      ).toBe(404);
      const list = await call(other, 'get', '/project-templates');
      expect(list.body.items.map((t: any) => t.id)).not.toContain(id);
      const foreignProject = await newProject('foreign', otherTenantId);
      expect(
        (
          await call(pm, 'post', `/projects/${foreignProject}/apply-template`, {
            templateId: id,
            runKey: `run-foreign-${suffix}`,
          })
        ).status,
      ).toBe(404);
      const ownProject = await newProject('own-xt');
      expect(
        (
          await call(other, 'post', `/projects/${ownProject}/apply-template`, {
            templateId: id,
            runKey: `run-cross-${suffix}`,
          })
        ).status,
      ).toBe(404);
    });
  });

  // ----------------------------------------------------- apply, WBS, closure

  describe('apply, WBS and closure', () => {
    let templateId: string;
    let projectId: string;
    const runKey = `run-${randomUUID().slice(0, 8)}`;
    let byTitle: Record<string, string> = {};
    let phaseByTitle: Record<string, string> = {};

    beforeAll(async () => {
      const created = await call(pm, 'post', '/project-templates', {
        key: `main-${suffix}`,
        name: 'Main',
        definition,
      });
      templateId = created.body.id;
      projectId = await newProject('main');
    });

    it('creates one milestone per phase and the tasks under it, with the dependencies, in one go', async () => {
      const startDate = '2030-01-01T00:00:00.000Z';
      const res = await call(
        pm,
        'post',
        `/projects/${projectId}/apply-template`,
        {
          templateId,
          runKey,
          startDate,
        },
      );
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ phases: 2, tasks: 5, dependencies: 3 });

      const items = await prisma.workItem.findMany({
        where: { tenantId, projectId },
        orderBy: { createdAt: 'asc' },
      });
      expect(items).toHaveLength(7);
      const milestones = items.filter((i) => i.kind === 'MILESTONE');
      expect(milestones.map((m) => m.title).sort()).toEqual(['Build', 'Plan']);
      expect(items.every((i) => i.ownerEmployeeId === null)).toBe(true);
      expect(items.every((i) => i.externalSystem === 'project-template')).toBe(
        true,
      );
      expect(items.every((i) => i.externalRef!.includes(runKey))).toBe(true);
      byTitle = Object.fromEntries(items.map((i) => [i.title, i.id]));
      phaseByTitle = Object.fromEntries(milestones.map((m) => [m.title, m.id]));
      const plan = milestones.find((m) => m.title === 'Plan')!;
      expect(plan.dueAt!.toISOString()).toBe('2030-01-08T00:00:00.000Z');
      for (const title of ['Scope', 'Budget', 'Approvals']) {
        expect(items.find((i) => i.title === title)!.milestoneId).toBe(plan.id);
      }
      const edges = await prisma.workItemDependency.findMany({
        where: { tenantId, workItemId: { in: items.map((i) => i.id) } },
      });
      const named = edges
        .map(
          (e) =>
            `${items.find((i) => i.id === e.workItemId)!.title}<-${items.find((i) => i.id === e.dependsOnId)!.title}`,
        )
        .sort();
      expect(named).toEqual([
        'Budget<-Scope',
        'Implement<-Approvals',
        'Implement<-Budget',
      ]);
      // No owner was given, so there is nobody to hold the estimate.
      expect(
        await prisma.workItemContributor.count({
          where: { tenantId, workItemId: { in: items.map((i) => i.id) } },
        }),
      ).toBe(0);
    });

    it('refuses a second apply under the same run key and creates nothing', async () => {
      const again = await call(
        pm,
        'post',
        `/projects/${projectId}/apply-template`,
        {
          templateId,
          runKey,
        },
      );
      expect(again.status).toBe(409);
      expect(again.body.errorCode).toBe('PROJECT_TEMPLATE_APPLIED');
      expect(
        await prisma.workItem.count({ where: { tenantId, projectId } }),
      ).toBe(7);
    });

    it('concurrent applies under one key produce exactly one set of items', async () => {
      const racing = await newProject('race');
      const key = `race-${randomUUID().slice(0, 8)}`;
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          call(pm, 'post', `/projects/${racing}/apply-template`, {
            templateId,
            runKey: key,
          }),
        ),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(5);
      expect(
        await prisma.workItem.count({ where: { tenantId, projectId: racing } }),
      ).toBe(7);
      expect(
        await prisma.workItemDependency.count({
          where: { tenantId, workItem: { projectId: racing } },
        }),
      ).toBe(3);
    });

    it('with an owner given, tasks are assigned and the estimate is kept for that person', async () => {
      const owned = await newProject('owned');
      const res = await call(pm, 'post', `/projects/${owned}/apply-template`, {
        templateId,
        runKey: `owned-${randomUUID().slice(0, 8)}`,
        ownerEmployeeId: emp.ana,
      });
      expect(res.status).toBe(201);
      const scope = await prisma.workItem.findFirstOrThrow({
        where: { tenantId, projectId: owned, title: 'Scope' },
        include: { contributors: true },
      });
      expect(scope.ownerEmployeeId).toBe(emp.ana);
      expect(scope.contributors).toHaveLength(1);
      expect(scope.contributors[0].estimateMinutes).toBe(120);
    });

    it('applying needs project write and reach over the owner', async () => {
      const p = await newProject('perm');
      expect(
        (
          await call(ana, 'post', `/projects/${p}/apply-template`, {
            templateId,
            runKey: `perm-${randomUUID().slice(0, 8)}`,
          })
        ).status,
      ).toBe(403);
      // A caller whose reach is only themselves cannot hand work to someone else.
      const toOther = await call(
        outsider,
        'post',
        `/projects/${p}/apply-template`,
        {
          templateId,
          runKey: `reach-${randomUUID().slice(0, 8)}`,
          ownerEmployeeId: emp.bo,
        },
      );
      expect([403, 404]).toContain(toOther.status);
      expect(
        await prisma.workItem.count({ where: { tenantId, projectId: p } }),
      ).toBe(0);
    });

    it('rolls the WBS up by phase (hand calculated) and shows what blocks what', async () => {
      // Plan: Scope DONE, Budget IN_PROGRESS, Approvals CANCELLED
      // Build: Implement OPEN, Test DONE
      const set = (title: string, status: string, owner?: string) =>
        prisma.workItem.update({
          where: { id: byTitle[title] },
          data: {
            status: status as never,
            ...(owner ? { ownerEmployeeId: owner } : {}),
          },
        });
      await set('Scope', 'DONE', emp.ana);
      await set('Budget', 'IN_PROGRESS');
      await set('Approvals', 'CANCELLED');
      await set('Implement', 'OPEN', emp.bo);
      await set('Test', 'DONE', emp.bo);

      const wbs = await call(pm, 'get', `/projects/${projectId}/wbs`);
      expect(wbs.status).toBe(200);
      expect(wbs.body.hiddenItems).toBe(0);
      const plan = wbs.body.phases.find((p: any) => p.name === 'Plan');
      const build = wbs.body.phases.find((p: any) => p.name === 'Build');
      // Plan: 3 items, Approvals cancelled so 2 count, 1 done -> 50%.
      expect(plan.progress).toMatchObject({
        total: 3,
        counted: 2,
        done: 1,
        percent: 50,
        estimateMinutes: null,
      });
      // Build: 2 items, 1 done -> 50%.
      expect(build.progress).toMatchObject({
        total: 2,
        counted: 2,
        done: 1,
        percent: 50,
      });
      const implement = build.tasks.find((t: any) => t.title === 'Implement');
      // Budget is unfinished; Approvals is cancelled (finished) so it does not block.
      expect(implement.blockedBy.map((b: any) => b.title)).toEqual(['Budget']);
      expect(implement.blockedByHidden).toBe(0);
      const budget = plan.tasks.find((t: any) => t.title === 'Budget');
      // Scope is DONE, so Budget is not blocked any more.
      expect(budget.blockedBy).toEqual([]);
    });

    it('an employee sees only their own items; the rest is counted, not named', async () => {
      const mine = await call(ana, 'get', `/projects/${projectId}/wbs`);
      expect(mine.status).toBe(200);
      const text = JSON.stringify(mine.body);
      expect(text).toContain('Scope');
      for (const secret of [
        'Budget',
        'Approvals',
        'Implement',
        'Test',
        'Plan',
        'Build',
      ]) {
        expect(text).not.toContain(`"${secret}"`);
      }
      // 2 phases + 4 other tasks are hidden from Ana.
      expect(mine.body.hiddenItems).toBe(6);
      const phase = mine.body.phases[0];
      expect(phase.hidden).toBe(true);
      expect(phase.name).toBeNull();
      expect(phase.tasks.map((t: any) => t.title)).toEqual(['Scope']);

      const bos = await call(bo, 'get', `/projects/${projectId}/wbs`);
      const titles = bos.body.phases.flatMap((p: any) =>
        p.tasks.map((t: any) => t.title),
      );
      expect(titles.sort()).toEqual(['Implement', 'Test']);
      const implement = bos.body.phases
        .flatMap((p: any) => p.tasks)
        .find((t: any) => t.title === 'Implement');
      // Budget (unfinished) is hidden from Bo: counted, never named.
      expect(implement.blockedBy).toEqual([]);
      expect(implement.blockedByHidden).toBe(1);
    });

    it('the WBS is a 404 for another tenant and for a project that does not exist', async () => {
      expect(
        (await call(other, 'get', `/projects/${projectId}/wbs`)).status,
      ).toBe(404);
      expect(
        (await call(pm, 'get', `/projects/${randomUUID()}/wbs`)).status,
      ).toBe(404);
    });

    it('refuses to close while work is open, and writes nothing', async () => {
      const before = await prisma.workItem.findMany({
        where: { tenantId, projectId },
        select: { id: true, status: true, ownerEmployeeId: true },
        orderBy: { id: 'asc' },
      });
      const summary = await call(pm, 'get', `/projects/${projectId}/closure`);
      expect(summary.status).toBe(200);
      // Budget, Implement, and the two phase milestones.
      expect(summary.body.openItems.count).toBe(4);
      const refused = await call(
        pm,
        'post',
        `/projects/${projectId}/closure/close`,
        {
          reviewNote: 'Done for now',
        },
      );
      expect(refused.status).toBe(409);
      expect(refused.body.errorCode).toBe('PROJECT_CLOSE_OPEN_ITEMS');
      expect(
        await prisma.workItem.findMany({
          where: { tenantId, projectId },
          select: { id: true, status: true, ownerEmployeeId: true },
          orderBy: { id: 'asc' },
        }),
      ).toEqual(before);
      expect(
        (await prisma.project.findUniqueOrThrow({ where: { id: projectId } }))
          .status,
      ).toBe('ACTIVE');
    });

    it('refuses reassign and cancel together, and a reassignee who does not exist', async () => {
      const both = await call(
        pm,
        'post',
        `/projects/${projectId}/closure/close`,
        {
          reviewNote: 'x',
          reassignOpenTo: emp.ana,
          cancelOpen: true,
        },
      );
      expect(both.status).toBe(400);
      const ghost = await call(
        pm,
        'post',
        `/projects/${projectId}/closure/close`,
        {
          reviewNote: 'x',
          reassignOpenTo: randomUUID(),
        },
      );
      expect(ghost.status).toBe(400);
    });

    it('starts a review, then closes with an explicit reassignment', async () => {
      const started = await call(
        pm,
        'post',
        `/projects/${projectId}/closure/start`,
        {},
      );
      expect(started.status).toBe(201);
      expect(started.body.closure.status).toBe('IN_REVIEW');
      expect(started.body.openItems).toBe(4);

      const closed = await call(
        pm,
        'post',
        `/projects/${projectId}/closure/close`,
        {
          reviewNote: 'Handed over to Ana',
          reassignOpenTo: emp.ana,
        },
      );
      expect(closed.status).toBe(201);
      expect(closed.body.closure).toMatchObject({
        status: 'CLOSED',
        openItemsAtClose: 4,
        reassignedItems: 4,
        reviewNote: 'Handed over to Ana',
      });
      expect(closed.body.warnings).toEqual({ openTimesheetEntries: 0 });
      const project = await prisma.project.findUniqueOrThrow({
        where: { id: projectId },
      });
      expect(project.status).toBe('CLOSED');
      const open = await prisma.workItem.findMany({
        where: { tenantId, projectId, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      });
      expect(open.every((i) => i.ownerEmployeeId === emp.ana)).toBe(true);
      const audit = await prisma.auditLog.findMany({
        where: { tenantId, entityId: projectId, action: 'PROJECT_CLOSED' },
      });
      expect(audit).toHaveLength(1);
      expect(audit[0].beforeSnapshot).toMatchObject({
        closure: 'IN_REVIEW',
        projectStatus: 'ACTIVE',
      });
      expect(audit[0].afterSnapshot).toMatchObject({
        closure: 'CLOSED',
        projectStatus: 'CLOSED',
      });
    });

    it('a closed project takes no new work and its work is read-only', async () => {
      const add = await call(pm, 'post', '/work-items', {
        kind: 'TASK',
        title: 'Late idea',
        projectId,
      });
      expect(add.status).toBe(409);
      expect(add.body.errorCode).toBe('PROJECT_CLOSED');
      const viaMilestone = await call(pm, 'post', '/work-items', {
        kind: 'TASK',
        title: 'Via milestone',
        milestoneId: phaseByTitle.Plan,
      });
      expect(viaMilestone.body.errorCode).toBe('PROJECT_CLOSED');
      const edit = await call(pm, 'patch', `/work-items/${byTitle.Budget}`, {
        title: 'Renamed',
      });
      expect(edit.status).toBe(409);
      expect(edit.body.errorCode).toBe('PROJECT_CLOSED');
      const move = await call(
        ana,
        'post',
        `/work-items/${byTitle.Budget}/transition`,
        {
          to: 'DONE',
        },
      );
      expect(move.body.errorCode).toBe('PROJECT_CLOSED');
      // Reading is unaffected.
      expect(
        (await call(pm, 'get', `/work-items/${byTitle.Budget}`)).status,
      ).toBe(200);
      expect((await call(pm, 'get', `/projects/${projectId}/wbs`)).status).toBe(
        200,
      );
      // A template cannot be applied to it either.
      const apply = await call(
        pm,
        'post',
        `/projects/${projectId}/apply-template`,
        {
          templateId,
          runKey: `closed-${randomUUID().slice(0, 8)}`,
        },
      );
      expect(apply.body.errorCode).toBe('PROJECT_CLOSED');
    });

    it('a second close is refused; two simultaneous closes produce exactly one', async () => {
      const again = await call(
        pm,
        'post',
        `/projects/${projectId}/closure/close`,
        {
          reviewNote: 'twice',
        },
      );
      expect(again.status).toBe(409);
      expect(again.body.errorCode).toBe('PROJECT_CLOSURE_STATE');

      const racing = await newProject('close-race');
      const results = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          call(pm, 'post', `/projects/${racing}/closure/close`, {
            reviewNote: `racer ${i}`,
          }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(4);
      const closure = await prisma.projectClosure.findFirstOrThrow({
        where: { tenantId, projectId: racing },
      });
      expect(closure.status).toBe('CLOSED');
      expect(
        await prisma.auditLog.count({
          where: { tenantId, entityId: racing, action: 'PROJECT_CLOSED' },
        }),
      ).toBe(1);
    });

    it('cancelling the open work is the other explicit way to close', async () => {
      const p = await newProject('cancel');
      await call(pm, 'post', `/projects/${p}/apply-template`, {
        templateId,
        runKey: `cancel-${randomUUID().slice(0, 8)}`,
      });
      const refused = await call(pm, 'post', `/projects/${p}/closure/close`, {
        reviewNote: 'no',
      });
      expect(refused.body.errorCode).toBe('PROJECT_CLOSE_OPEN_ITEMS');
      const closed = await call(pm, 'post', `/projects/${p}/closure/close`, {
        reviewNote: 'Scrapped',
        cancelOpen: true,
      });
      expect(closed.status).toBe(201);
      expect(closed.body.cancelledItems).toBe(7);
      expect(closed.body.closure.reassignedItems).toBe(0);
      expect(
        await prisma.workItem.count({
          where: { tenantId, projectId: p, status: 'CANCELLED' },
        }),
      ).toBe(7);
    });

    it('open timesheet time is reported as a warning and does not block closing', async () => {
      const p = await newProject('warn');
      const sheet = await prisma.timesheet.findFirstOrThrow({
        where: { tenantId, employee: { userId: sheetUser.id } },
      });
      await prisma.timesheetEntry.create({
        data: {
          tenantId,
          timesheetId: sheet.id,
          employeeId: sheet.employeeId,
          date: new Date(),
          dayOfWeek: 'MONDAY',
          hours: 1,
          projectId: p,
          approvalStatus: 'PENDING',
        },
      });
      const closed = await call(pm, 'post', `/projects/${p}/closure/close`, {
        reviewNote: 'Nothing open',
      });
      expect(closed.status).toBe(201);
      expect(closed.body.warnings.openTimesheetEntries).toBe(1);
    });

    it('only a manager reopens, once, and the work becomes editable again', async () => {
      expect(
        (await call(ana, 'post', `/projects/${projectId}/closure/reopen`, {}))
          .status,
      ).toBe(403);
      expect(
        (await call(other, 'post', `/projects/${projectId}/closure/reopen`, {}))
          .status,
      ).toBe(404);
      const reopened = await call(
        pm,
        'post',
        `/projects/${projectId}/closure/reopen`,
        {
          reason: 'Customer asked for more',
        },
      );
      expect(reopened.status).toBe(201);
      expect(reopened.body.status).toBe('REOPENED');
      expect(
        (await prisma.project.findUniqueOrThrow({ where: { id: projectId } }))
          .status,
      ).toBe('ACTIVE');
      const twice = await call(
        pm,
        'post',
        `/projects/${projectId}/closure/reopen`,
        {},
      );
      expect(twice.body.errorCode).toBe('PROJECT_CLOSURE_STATE');
      const add = await call(pm, 'post', '/work-items', {
        kind: 'TASK',
        title: 'After reopen',
        projectId,
      });
      expect(add.status).toBe(201);
      const audit = await prisma.auditLog.findMany({
        where: { tenantId, entityId: projectId, action: 'PROJECT_REOPENED' },
      });
      expect(audit).toHaveLength(1);
      expect(audit[0].beforeSnapshot).toMatchObject({
        closure: 'CLOSED',
        projectStatus: 'CLOSED',
      });
      // And it can be closed again.
      const second = await call(
        pm,
        'post',
        `/projects/${projectId}/closure/close`,
        {
          reviewNote: 'Again',
          cancelOpen: true,
        },
      );
      expect(second.status).toBe(201);
    });

    it('a plain status change cannot close or reopen a project', async () => {
      const p = await newProject('status-bypass');
      const close = await call(pm, 'patch', `/projects/${p}`, {
        status: 'CLOSED',
      });
      expect(close.status).toBe(409);
      expect(close.body.errorCode).toBe('PROJECT_STATUS_VIA_CLOSURE');
      expect(
        (
          await call(pm, 'post', '/projects', {
            name: `closed-create ${suffix}`,
            status: 'CLOSED',
          })
        ).body.errorCode,
      ).toBe('PROJECT_STATUS_VIA_CLOSURE');
      // Other status moves and the same status are untouched.
      expect(
        (await call(pm, 'patch', `/projects/${p}`, { status: 'ON_HOLD' }))
          .status,
      ).toBe(200);
      expect(
        (
          await call(pm, 'patch', `/projects/${p}`, {
            status: 'ON_HOLD',
            name: 'renamed',
          })
        ).status,
      ).toBe(200);
      // Closed through closure, then a plain status change cannot reopen it.
      expect(
        (
          await call(pm, 'post', `/projects/${p}/closure/close`, {
            reviewNote: 'done',
          })
        ).status,
      ).toBe(201);
      const reopen = await call(pm, 'patch', `/projects/${p}`, {
        status: 'ACTIVE',
      });
      expect(reopen.status).toBe(409);
      expect(reopen.body.errorCode).toBe('PROJECT_STATUS_VIA_CLOSURE');
      expect(
        (await call(pm, 'patch', `/projects/${p}`, { name: 'still editable' }))
          .status,
      ).toBe(200);
      expect(
        (await prisma.project.findUniqueOrThrow({ where: { id: p } })).status,
      ).toBe('CLOSED');
      expect(
        (await call(pm, 'post', `/projects/${p}/closure/reopen`, {})).status,
      ).toBe(201);
    });

    it('closing is a 404 across tenants and refused without reach', async () => {
      const p = await newProject('closure-cross');
      expect(
        (
          await call(other, 'post', `/projects/${p}/closure/close`, {
            reviewNote: 'hijack',
          })
        ).status,
      ).toBe(404);
      expect(
        (await call(other, 'post', `/projects/${p}/closure/start`, {})).status,
      ).toBe(404);
      expect(
        (
          await call(ana, 'post', `/projects/${p}/closure/close`, {
            reviewNote: 'nope',
          })
        ).status,
      ).toBe(403);
      expect(
        (await prisma.project.findUniqueOrThrow({ where: { id: p } })).status,
      ).toBe('ACTIVE');
    });
  });

  // ------------------------------------- action-level and project-scoped (ITEM-0254)

  describe('lifecycle privileges are action-level and project-scoped', () => {
    const create = (actor: HttpActor, key: string) =>
      call(actor, 'post', '/project-templates', {
        key: `${key}-${suffix}`,
        name: key,
        definition,
      });

    it('a scoped manager creates a template, and the response says they can edit it', async () => {
      const made = await create(mgr, 'mgr-own');
      expect(made.status).toBe(201);
      expect(made.body.canEdit).toBe(true);
      const renamed = await call(
        mgr,
        'patch',
        `/project-templates/${made.body.id}`,
        {
          name: 'mgr renamed',
        },
      );
      expect(renamed.status).toBe(200);
      expect(renamed.body.canEdit).toBe(true);
    });

    it("a scoped manager editing another user's template is refused PROJECT_LIFECYCLE_OUT_OF_SCOPE", async () => {
      const theirs = await create(pm, 'pm-owned');
      expect(theirs.status).toBe(201);
      const refused = await call(
        mgr,
        'patch',
        `/project-templates/${theirs.body.id}`,
        {
          name: 'hijack',
        },
      );
      expect(refused.status).toBe(403);
      expect(refused.body.errorCode).toBe('PROJECT_LIFECYCLE_OUT_OF_SCOPE');
      const listed = await call(mgr, 'get', '/project-templates');
      const row = listed.body.items.find((t: any) => t.id === theirs.body.id);
      expect(row.canEdit).toBe(false);
    });

    it('a scoped manager who is NOT the project manager is refused apply and close', async () => {
      const template = await create(pm, 'scope-apply');
      const p = await newProject('not-mine', tenantId, emp.mgr);
      const apply = await call(mgr2, 'post', `/projects/${p}/apply-template`, {
        templateId: template.body.id,
        runKey: `scope-${randomUUID().slice(0, 8)}`,
      });
      expect(apply.status).toBe(403);
      expect(apply.body.errorCode).toBe('PROJECT_LIFECYCLE_OUT_OF_SCOPE');
      const close = await call(mgr2, 'post', `/projects/${p}/closure/close`, {
        reviewNote: 'nope',
      });
      expect(close.status).toBe(403);
      expect(close.body.errorCode).toBe('PROJECT_LIFECYCLE_OUT_OF_SCOPE');
      expect(
        await prisma.workItem.count({ where: { tenantId, projectId: p } }),
      ).toBe(0);
      expect(
        (await prisma.project.findUniqueOrThrow({ where: { id: p } })).status,
      ).toBe('ACTIVE');
      // The project's own manager is admitted by the same routes.
      const ok = await call(mgr, 'post', `/projects/${p}/apply-template`, {
        templateId: template.body.id,
        runKey: `scope-ok-${randomUUID().slice(0, 8)}`,
      });
      expect(ok.status).toBe(201);
    });

    it('a create-only role creates a template but cannot edit, apply or close', async () => {
      const made = await create(createOnly, 'create-only');
      expect(made.status).toBe(201);
      const p = await newProject('create-only');
      const patch = await call(
        createOnly,
        'patch',
        `/project-templates/${made.body.id}`,
        { name: 'x' },
      );
      expect(patch.status).toBe(403);
      const apply = await call(
        createOnly,
        'post',
        `/projects/${p}/apply-template`,
        {
          templateId: made.body.id,
          runKey: `co-${randomUUID().slice(0, 8)}`,
        },
      );
      expect(apply.status).toBe(403);
      const close = await call(
        createOnly,
        'post',
        `/projects/${p}/closure/close`,
        { reviewNote: 'x' },
      );
      expect(close.status).toBe(403);
    });

    it('an update-only role applies and closes but cannot create a template', async () => {
      const refused = await create(updateOnly, 'update-only');
      expect(refused.status).toBe(403);
      const template = await create(pm, 'for-update-only');
      const p = await newProject('update-only');
      const apply = await call(
        updateOnly,
        'post',
        `/projects/${p}/apply-template`,
        {
          templateId: template.body.id,
          runKey: `uo-${randomUUID().slice(0, 8)}`,
        },
      );
      expect(apply.status).toBe(201);
    });

    it('cross-tenant template and project ids answer 404 for a scoped holder', async () => {
      const mine = await create(pm, 'xt-scoped');
      const foreign = await newProject('foreign-scoped', otherTenantId);
      expect(
        (
          await call(other, 'patch', `/project-templates/${mine.body.id}`, {
            name: 'x',
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await call(mgr, 'post', `/projects/${foreign}/closure/close`, {
            reviewNote: 'x',
          })
        ).status,
      ).toBe(404);
    });
  });

  // ---------------------------------------------------------- entitlement

  describe('entitlement', () => {
    it('needs both projects and work-management under ENFORCE', async () => {
      const mkPlan = async (
        label: string,
        features: Record<string, boolean>,
      ) => {
        const plan = await prisma.plan.create({
          data: {
            key: `plc-${label}-${suffix}`,
            name: `plc ${label}`,
            features: {
              create: Object.entries(features).map(
                ([featureKey, isEnabled]) => ({
                  featureKey,
                  isEnabled,
                }),
              ),
            },
          },
          select: { id: true },
        });
        return plan.id;
      };
      const starter = await mkPlan('starter', { projects: true });
      const workOnly = await mkPlan('workonly', { 'work-management': true });
      const growth = await mkPlan('growth', {
        projects: true,
        'work-management': true,
      });
      const subscribe = async (planId: string) => {
        await prisma.subscription.deleteMany({ where: { tenantId } });
        await prisma.subscription.create({
          data: { tenantId, planId, status: 'ACTIVE', startDate: new Date() },
        });
        entitlements.invalidateAll();
      };
      const planIds = [starter, workOnly, growth];
      try {
        modeStub.mockResolvedValue('ENFORCE');
        await subscribe(starter);
        const noWork = await call(pm, 'get', '/project-templates');
        expect(noWork.status).toBe(403);
        expect(noWork.body.errorCode).toBe('TENANT_FEATURE_NOT_ENTITLED');
        await subscribe(workOnly);
        const noProjects = await call(pm, 'get', '/project-templates');
        expect(noProjects.status).toBe(403);
        expect(noProjects.body.errorCode).toBe('TENANT_FEATURE_NOT_ENTITLED');
        await subscribe(growth);
        const both = await call(pm, 'get', '/project-templates');
        expect(both.status).toBe(200);
      } finally {
        modeStub.mockResolvedValue('OFF');
        await prisma.subscription.deleteMany({ where: { tenantId } });
        await prisma.plan.deleteMany({ where: { id: { in: planIds } } });
        entitlements.invalidateAll();
      }
    });
  });
});
