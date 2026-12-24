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
 * DP-MASTER WP-12.S8: development plans and internal opportunities with a human decision.
 * Real database, real guards, real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: development read, submit and manage at tenant
 * level), mia (manager: read and submit, sees her reports), ana (reports to mia), bo (reports
 * to nobody), cy (a peer with no line over anyone), outsider (another tenant's HR).
 */
describeWithDatabase()('Development plans and opportunities (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let hana: HttpActor;
  let mia: HttpActor;
  let ana: HttpActor;
  let bo: HttpActor;
  let cy: HttpActor;
  let outsider: HttpActor;
  const emp: Record<string, string> = {};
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
    keys: string[],
    grants: Partial<Record<SecurityPrivilege, SecurityAccessLevel>>,
    forTenant = tenantId,
    level: SecurityAccessLevel = S.SELF,
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys,
      level,
      privileges: [P.READ, P.WRITE],
      employee: {},
    });
    emp[label] = made.employeeId;
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: Object.entries(grants).map(([privilege, accessLevel]) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey: ENTITY_KEYS.DEVELOPMENT,
        privilege: privilege as SecurityPrivilege,
        accessLevel,
      })),
    });
    return made.actor;
  };

  let courseId: string;
  let typeId: string;
  let foreignType: string;

  const newPlan = async (actor: HttpActor, extra: object = {}) =>
    (
      await call(actor, 'post', '/development/plans', {
        title: `Grow ${randomUUID().slice(0, 4)}`,
        items: [{ title: 'Take the safety course', courseId }],
        ...extra,
      })
    ).body as { id: string; [key: string]: unknown };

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
    fixtures = new DbFixtures(prisma, 'wdv');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wdv');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    const own = ['development.read', 'development.submit'];
    hana = await mk(
      'hana',
      unit,
      [
        ...own,
        'development.manage',
        'certifications.read',
        'certifications.manage',
        'training.read',
        'training.manage',
      ],
      { [P.READ]: S.TENANT, [P.CREATE]: S.TENANT, [P.MANAGE]: S.TENANT },
      tenantId,
      S.TENANT,
    );
    const self = { [P.READ]: S.SELF, [P.CREATE]: S.SELF };
    mia = await mk('mia', unit, own, self);
    ana = await mk('ana', unit, own, self);
    bo = await mk('bo', unit, own, self);
    cy = await mk('cy', unit, own, self);
    const extra = (who: string, forTenant: string, entityKey: string) =>
      prisma.role
        .findFirstOrThrow({
          where: { tenantId: forTenant, key: `sa-${who}-${suffix}` },
          select: { id: true },
        })
        .then((role) =>
          prisma.rolePrivilege.createMany({
            data: [P.READ, P.CREATE, P.MANAGE].map((privilege) => ({
              tenantId: forTenant,
              roleId: role.id,
              entityKey,
              privilege,
              accessLevel: S.TENANT,
            })),
          }),
        );
    await extra('hana', tenantId, ENTITY_KEYS.TRAINING);
    await extra('hana', tenantId, ENTITY_KEYS.CERTIFICATIONS);
    await prisma.employee.update({
      where: { id: emp.ana },
      data: { managerEmployeeId: emp.mia },
    });

    const other = await fixtures.createTenant('wdvx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      [...own, 'development.manage', 'certifications.manage'],
      { [P.READ]: S.TENANT, [P.CREATE]: S.TENANT, [P.MANAGE]: S.TENANT },
      other.id,
      S.TENANT,
    );
    await extra('outsider', other.id, ENTITY_KEYS.CERTIFICATIONS);
    typeId = (
      await call(hana, 'post', '/certification-types', { name: 'First aid' })
    ).body.id;
    foreignType = (
      await call(outsider, 'post', '/certification-types', { name: 'Theirs' })
    ).body.id;
    const made = await call(hana, 'post', '/training/courses', {
      title: 'Safety course',
      content: [
        { kind: 'EXTERNAL_LINK', title: 'Guide', url: 'https://example.com/g' },
      ],
    });
    courseId = made.body.id;
    await call(
      hana,
      'post',
      `/training/courses/${made.body.id}/versions/${made.body.versionId}/publish`,
    );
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
      await attempt('applications', () =>
        prisma.opportunityApplication.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('opportunities', () =>
        prisma.internalOpportunity.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('plan items', () =>
        prisma.developmentPlanItem.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('plans', () =>
        prisma.developmentPlan.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('content', () =>
        prisma.trainingContentItem.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('courses', async () => {
        await prisma.trainingCourse.updateMany({
          where: { tenantId: tenants },
          data: { publishedVersionId: null },
        });
        await prisma.trainingCourseVersion.deleteMany({
          where: { tenantId: tenants },
        });
        await prisma.trainingCourse.deleteMany({
          where: { tenantId: tenants },
        });
      });
      await attempt('types', () =>
        prisma.certificationType.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('queues', () =>
        prisma.workQueue.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    if (failures.length) throw new Error(failures.join('\n'));
  });

  describe('plans', () => {
    it('drafts a plan with linked steps, refuses bad links and an empty submission', async () => {
      const plan = await newPlan(ana, {
        items: [
          { title: 'Course', courseId, targetDate: '2027-03-01' },
          { title: 'Cert', certificationTypeId: typeId },
        ],
      });
      expect(plan.status).toBe('DRAFT');
      expect(plan.items.map((i: { title: string }) => i.title)).toEqual([
        'Course',
        'Cert',
      ]);
      expect(plan.items[0].courseTitle).toBe('Safety course');
      expect(plan.canEdit).toBe(true);

      const bad = (items: object[]) =>
        call(ana, 'post', '/development/plans', { title: 'Bad plan', items });
      expect(
        (await bad([{ title: 'Both', courseId, certificationTypeId: typeId }]))
          .status,
      ).toBe(400);
      const foreign = await bad([
        { title: 'Theirs', certificationTypeId: foreignType },
      ]);
      expect(foreign.status).toBe(400);
      expect(code(foreign.body)).toBe('DEVELOPMENT_LINK_NOT_FOUND');
      expect(
        (await bad([{ title: 'Date', targetDate: '2027-02-30' }])).status,
      ).toBe(400);
      expect(
        (
          await call(ana, 'post', '/development/plans', {
            title: 'Mass',
            tenantId: otherTenantId,
          })
        ).status,
      ).toBe(400);

      const notYours = await call(mia, 'put', `/development/plans/${plan.id}`, {
        title: 'Not mine',
      });
      expect(notYours.status).toBe(403);
      expect(code(notYours.body)).toBe('DEVELOPMENT_NOT_YOURS');
      expect(
        (await call(mia, 'post', `/development/plans/${plan.id}/submit`))
          .status,
      ).toBe(403);

      const empty = await newPlan(ana, { items: [] });
      const refused = await call(
        ana,
        'post',
        `/development/plans/${empty.id}/submit`,
      );
      expect(refused.status).toBe(400);
      expect(code(refused.body)).toBe('DEVELOPMENT_PLAN_EMPTY');
    });

    it('is visible to the owner, their manager and HR, and to nobody else', async () => {
      const plan = await newPlan(ana);
      const url = `/development/plans/${plan.id}`;
      for (const who of [ana, mia, hana]) {
        expect((await call(who, 'get', url)).status).toBe(200);
      }
      for (const who of [cy, bo, outsider]) {
        expect((await call(who, 'get', url)).status).toBe(404);
      }
      const mine = await call(ana, 'get', '/development/plans?mine=true');
      expect(mine.body.items.length).toBeGreaterThan(0);
      const cyList = await call(cy, 'get', '/development/plans');
      expect(
        cyList.body.items.every(
          (p: { employeeId: string }) => p.employeeId === emp.cy,
        ),
      ).toBe(true);
      expect((await call(null, 'get', url)).status).toBe(401);
    });

    it('is decided by the manager: no self-review, no peers, a reason on rejection, then editable again', async () => {
      const plan = await newPlan(ana);
      const id = plan.id;
      const review = (who: HttpActor, body: object) =>
        call(who, 'post', `/development/plans/${id}/review`, body);

      expect((await review(mia, { decision: 'APPROVE' })).status).toBe(409);
      expect(
        (await call(ana, 'post', `/development/plans/${id}/submit`)).status,
      ).toBe(201);
      expect(
        (await call(ana, 'put', `/development/plans/${id}`, { title: 'Sneak' }))
          .status,
      ).toBe(409);

      const self = await review(ana, { decision: 'APPROVE' });
      expect(self.status).toBe(403);
      expect(code(self.body)).toBe('DEVELOPMENT_SELF_REVIEW');
      expect((await review(cy, { decision: 'APPROVE' })).status).toBe(404);
      expect((await review(mia, { decision: 'REJECT' })).status).toBe(400);
      const sent = await review(mia, {
        decision: 'REJECT',
        note: 'Add a target date',
      });
      expect(sent.status).toBe(201);
      expect(sent.body.status).toBe('REJECTED');
      expect(sent.body.reviewNote).toBe('Add a target date');

      const edited = await call(ana, 'put', `/development/plans/${id}`, {
        title: 'Better plan',
        items: [{ title: 'Course', courseId, targetDate: '2027-04-01' }],
      });
      expect(edited.status).toBe(200);
      await call(ana, 'post', `/development/plans/${id}/submit`);
      const ok = await review(mia, { decision: 'APPROVE' });
      expect(ok.body.status).toBe('APPROVED');
      expect(
        (await review(mia, { decision: 'REJECT', note: 'x' })).status,
      ).toBe(409);
      expect(
        (await call(ana, 'put', `/development/plans/${id}`, { title: 'Late' }))
          .status,
      ).toBe(409);
    });

    it('lets HR override when there is no manager, but never decide their own', async () => {
      const plan = await newPlan(bo);
      await call(bo, 'post', `/development/plans/${plan.id}/submit`);
      const own = await newPlan(hana);
      await call(hana, 'post', `/development/plans/${own.id}/submit`);
      const mineByHr = await call(
        hana,
        'post',
        `/development/plans/${own.id}/review`,
        { decision: 'APPROVE' },
      );
      expect(mineByHr.status).toBe(403);
      expect(code(mineByHr.body)).toBe('DEVELOPMENT_SELF_REVIEW');
      const done = await call(
        hana,
        'post',
        `/development/plans/${plan.id}/review`,
        { decision: 'APPROVE' },
      );
      expect(done.status).toBe(201);
      expect(done.body.status).toBe('APPROVED');
      expect(
        (
          await call(mia, 'post', `/development/plans/${own.id}/review`, {
            decision: 'APPROVE',
          })
        ).status,
      ).toBe(404);
    });

    it('archives: the owner or HR, hidden from the default list, never for a stranger', async () => {
      const plan = await newPlan(ana);
      const url = `/development/plans/${plan.id}/archive`;
      expect((await call(cy, 'post', url)).status).toBe(404);
      expect((await call(mia, 'post', url)).status).toBe(403);
      expect((await call(ana, 'post', url)).body.status).toBe('ARCHIVED');
      expect((await call(ana, 'post', url)).status).toBe(409);
      const list = await call(ana, 'get', '/development/plans?mine=true');
      expect(
        list.body.items.some((p: { id: string }) => p.id === plan.id),
      ).toBe(false);
      const archived = await call(
        ana,
        'get',
        '/development/plans?mine=true&status=ARCHIVED',
      );
      expect(
        archived.body.items.some((p: { id: string }) => p.id === plan.id),
      ).toBe(true);
    });
  });

  describe('opportunities', () => {
    let oppId: string;

    it('only HR publishes; employees see open ones; dates and queues are checked', async () => {
      const body = { title: 'Team lead trainee', description: 'Shift lead' };
      expect(
        (await call(ana, 'post', '/development/opportunities', body)).status,
      ).toBe(403);
      expect(
        (
          await call(hana, 'post', '/development/opportunities', {
            ...body,
            closesOn: '2027-13-01',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(hana, 'post', '/development/opportunities', {
            ...body,
            queueId: randomUUID(),
          })
        ).status,
      ).toBe(404);
      const theirs = await prisma.workQueue.create({
        data: {
          tenantId: otherTenantId,
          key: `theirs-${suffix}`,
          name: 'Theirs',
        },
        select: { id: true },
      });
      expect(
        (
          await call(hana, 'post', '/development/opportunities', {
            ...body,
            queueId: theirs.id,
          })
        ).status,
      ).toBe(404);
      const made = await call(hana, 'post', '/development/opportunities', body);
      expect(made.status).toBe(201);
      oppId = made.body.id;
      const seen = await call(ana, 'get', '/development/opportunities');
      expect(seen.body.items.some((o: { id: string }) => o.id === oppId)).toBe(
        true,
      );
      expect(
        (await call(outsider, 'get', '/development/opportunities')).body.items,
      ).toEqual([]);
    });

    it('applies once, withdraws and re-applies; the manager decides with a reason; no self-decision', async () => {
      const url = `/development/opportunities/${oppId}/apply`;
      const first = await call(ana, 'post', url, { note: 'Keen' });
      expect(first.status).toBe(201);
      expect(first.body.status).toBe('APPLIED');
      const again = await call(ana, 'post', url, {});
      expect(again.status).toBe(409);
      expect(code(again.body)).toBe('DEVELOPMENT_ALREADY_APPLIED');
      const appId = first.body.id;
      expect(
        (await call(cy, 'post', `/development/applications/${appId}/withdraw`))
          .status,
      ).toBe(404);
      expect(
        (await call(ana, 'post', `/development/applications/${appId}/withdraw`))
          .body.status,
      ).toBe('WITHDRAWN');
      const second = await call(ana, 'post', url, {});
      expect(second.status).toBe(201);
      expect(second.body.id).toBe(appId);

      const review = (who: HttpActor, body: object) =>
        call(who, 'post', `/development/applications/${appId}/review`, body);
      const self = await review(ana, { decision: 'APPROVE' });
      expect(self.status).toBe(403);
      expect(code(self.body)).toBe('DEVELOPMENT_SELF_REVIEW');
      expect((await review(cy, { decision: 'APPROVE' })).status).toBe(404);
      expect((await review(mia, { decision: 'REJECT' })).status).toBe(400);
      const declined = await review(mia, {
        decision: 'REJECT',
        note: 'Not this round',
      });
      expect(declined.body.status).toBe('DECLINED');
      expect((await review(mia, { decision: 'APPROVE' })).status).toBe(409);
      const mineList = await call(
        ana,
        'get',
        '/development/applications?mine=true',
      );
      expect(mineList.body.items[0].reviewNote).toBe('Not this round');
    });

    it('HR may override for an applicant with no manager; the manager sees only their reports', async () => {
      const applied = await call(
        bo,
        'post',
        `/development/opportunities/${oppId}/apply`,
        {},
      );
      const boApp = applied.body.id;
      expect(
        (
          await call(mia, 'post', `/development/applications/${boApp}/review`, {
            decision: 'APPROVE',
          })
        ).status,
      ).toBe(404);
      const done = await call(
        hana,
        'post',
        `/development/applications/${boApp}/review`,
        { decision: 'APPROVE' },
      );
      expect(done.body.status).toBe('APPROVED');
      const miaList = await call(mia, 'get', '/development/applications');
      expect(
        miaList.body.items.every(
          (a: { employeeId: string }) => a.employeeId !== emp.bo,
        ),
      ).toBe(true);
    });

    it('a closed or past opportunity takes no applications; close and reopen are HR only', async () => {
      const close = `/development/opportunities/${oppId}/close`;
      expect((await call(ana, 'post', close)).status).toBe(403);
      expect((await call(hana, 'post', close)).body.status).toBe('CLOSED');
      expect((await call(hana, 'post', close)).status).toBe(409);
      const blocked = await call(
        cy,
        'post',
        `/development/opportunities/${oppId}/apply`,
        {},
      );
      expect(blocked.status).toBe(409);
      expect(code(blocked.body)).toBe('DEVELOPMENT_OPPORTUNITY_CLOSED');
      expect(
        (await call(ana, 'get', '/development/opportunities')).body.items.some(
          (o: { id: string }) => o.id === oppId,
        ),
      ).toBe(false);
      expect(
        (await call(hana, 'post', `/development/opportunities/${oppId}/reopen`))
          .body.status,
      ).toBe('OPEN');

      const past = await call(hana, 'post', '/development/opportunities', {
        title: 'Past',
        closesOn: '2020-01-01',
      });
      expect(
        (
          await call(
            cy,
            'post',
            `/development/opportunities/${past.body.id}/apply`,
            {},
          )
        ).status,
      ).toBe(409);
    });

    it('never crosses tenants', async () => {
      expect(
        (
          await call(
            outsider,
            'post',
            `/development/opportunities/${oppId}/apply`,
            {},
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await call(
            outsider,
            'post',
            `/development/opportunities/${oppId}/close`,
          )
        ).status,
      ).toBe(404);
    });
  });
});
