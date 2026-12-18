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
 * DP-MASTER WP-37.S1: quality contracts. Real database, real guards, real HTTP.
 *
 * Fixture, hand-calculated. In the week of 2026-03-02 five finished items are owned by
 * ana (unit A) and four by cy (unit B); a 100% plan samples all nine.
 *
 * Unit A (what maya reaches): sampled 5; reviewed 5 = 3 accepted + 1 rework + 1 defect.
 *   accepted 3/5 = 60.0, defect 1/5 = 20.0.
 * Tenant (what hana reaches), after hana waives one of cy's and samples one ad hoc:
 *   sampled 5 + 4 + 1 = 10; reviewed 5; waived 1; pending 10 - 5 - 1 = 4.
 *   accepted 3/5 = 60.0 (the denominator is REVIEWED, not 10);
 *   coverage 5 / (10 - 1) = 55.6.
 */
describeWithDatabase()('Quality contracts (e2e)', () => {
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
  let ana: HttpActor; // SELF, unit A: owns finished work, no quality keys
  let mia: HttpActor; // unit A reviewer who also owns an item
  let maya: HttpActor; // unit A reviewer
  let hana: HttpActor; // TENANT: reads, reviews and manages
  let outsider: HttpActor; // another tenant, full quality keys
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
  const reviewerKeys = [
    ...workKeys,
    'work-quality.read',
    'work-quality.review',
  ];
  const qualityKeys = [
    'work-quality.read',
    'work-quality.review',
    'work-quality.manage',
  ];
  const day = (n: number) => `2026-03-0${n}T10:00:00.000Z`;
  const PERIOD = {
    from: '2026-03-02T00:00:00.000Z',
    to: '2026-03-09T00:00:00.000Z',
  };
  const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();

  const grantQuality = async (
    forTenant: string,
    label: string,
    level: SecurityAccessLevel,
    privileges: SecurityPrivilege[],
  ) => {
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: privileges.map((privilege) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey: ENTITY_KEYS.WORK_QUALITY,
        privilege,
        accessLevel: level,
      })),
    });
  };

  const doneItem = (ownerEmployeeId: string, title: string, n: number) =>
    prisma.workItem.create({
      data: {
        tenantId,
        kind: 'TASK',
        title,
        status: 'DONE',
        ownerEmployeeId,
        completedAt: new Date(day(n)),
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
    await app.init();
    prisma = app.get(PrismaService);
    fixtures = new DbFixtures(prisma, 'wq');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wq');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    unitA = await fixtures.createBusinessUnit(tenantId, org);
    unitB = await fixtures.createBusinessUnit(tenantId, org, 'other');

    const mk = async (
      label: string,
      unit: string,
      level: SecurityAccessLevel,
      keys: string[],
    ) => {
      const made = await scopedActor(prisma, actors, {
        tenantId,
        unit,
        label,
        suffix,
        keys,
        level,
        privileges: [SecurityPrivilege.READ, SecurityPrivilege.WRITE],
      });
      emp[label] = made.employeeId;
      return made.actor;
    };
    ana = await mk('ana', unitA, SecurityAccessLevel.SELF, workKeys);
    // cy only owns work in the other unit; no one in this suite acts as cy.
    await mk('cy', unitB, SecurityAccessLevel.SELF, workKeys);
    mia = await mk(
      'mia',
      unitA,
      SecurityAccessLevel.BUSINESS_UNIT,
      reviewerKeys,
    );
    await grantQuality(tenantId, 'mia', SecurityAccessLevel.BUSINESS_UNIT, [
      SecurityPrivilege.READ,
      SecurityPrivilege.APPROVE,
    ]);
    maya = await mk(
      'maya',
      unitA,
      SecurityAccessLevel.BUSINESS_UNIT,
      reviewerKeys,
    );
    await grantQuality(tenantId, 'maya', SecurityAccessLevel.BUSINESS_UNIT, [
      SecurityPrivilege.READ,
      SecurityPrivilege.APPROVE,
    ]);
    hana = await mk('hana', unitA, SecurityAccessLevel.TENANT, [
      ...workKeys,
      ...qualityKeys,
    ]);
    await grantQuality(tenantId, 'hana', SecurityAccessLevel.TENANT, [
      SecurityPrivilege.READ,
      SecurityPrivilege.APPROVE,
      SecurityPrivilege.MANAGE,
    ]);

    const other = await fixtures.createTenant('wqx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = (
      await scopedActor(prisma, actors, {
        tenantId: other.id,
        unit: unitX,
        label: 'outsider',
        suffix,
        keys: [...workKeys, ...qualityKeys],
        level: SecurityAccessLevel.TENANT,
        privileges: [SecurityPrivilege.READ, SecurityPrivilege.WRITE],
      })
    ).actor;
    await grantQuality(other.id, 'outsider', SecurityAccessLevel.TENANT, [
      SecurityPrivilege.READ,
      SecurityPrivilege.APPROVE,
      SecurityPrivilege.MANAGE,
    ]);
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
      await attempt('reviews', () =>
        prisma.workQualityReview.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('plans', () =>
        prisma.workQualitySamplingPlan.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('versions', () =>
        prisma.workQualityRubricVersion.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('rubrics', () =>
        prisma.workQualityRubric.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('categories', () =>
        prisma.workQualityDefectCategory.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('work items', () =>
        prisma.workItem.deleteMany({ where: { tenantId: tenants } }),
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

  const definition = {
    criteria: [
      { key: 'greeting', label: 'Greeting', required: true },
      { key: 'accuracy', label: 'Accuracy', required: true },
      { key: 'tone', label: 'Tone', required: false },
    ],
  };
  const pass = [
    { key: 'greeting', result: 'PASS' },
    { key: 'accuracy', result: 'PASS' },
  ];
  let rubricId: string;
  let v1: string;
  let planId: string;
  let emptyPlanId: string;
  let reviewsA: Array<{ id: string; version: number; workItemId: string }> = [];
  const itemsA: string[] = [];
  const itemsB: string[] = [];
  let miaItemId: string;

  /* -------------------------------------------------------------- rubrics */

  describe('rubrics: immutable published versions', () => {
    it('refuses a bad definition, an unknown field and a client-supplied tenant', async () => {
      const bad = await call(hana, 'post', '/work-quality/rubrics', {
        key: `call-qa-${suffix}`,
        name: 'Call QA',
        definition: { criteria: [] },
      });
      expect(bad.status).toBe(400);
      const extra = await call(hana, 'post', '/work-quality/rubrics', {
        key: `call-qa-${suffix}`,
        name: 'Call QA',
        tenantId: otherTenantId,
      });
      expect(extra.status).toBe(400);
    });

    it('creates a rubric with a draft, then publishes it', async () => {
      const made = await call(hana, 'post', '/work-quality/rubrics', {
        key: `call-qa-${suffix}`,
        name: 'Call QA',
        definition,
      });
      expect(made.status).toBe(201);
      rubricId = made.body.id;
      expect(made.body.versions).toHaveLength(1);
      expect(made.body.versions[0].status).toBe('DRAFT');
      v1 = made.body.versions[0].id;

      const dup = await call(hana, 'post', '/work-quality/rubrics', {
        key: `call-qa-${suffix}`,
        name: 'Again',
      });
      expect(dup.status).toBe(409);

      const pub = await call(
        hana,
        'post',
        `/work-quality/rubrics/${rubricId}/versions/${v1}/publish`,
      );
      expect(pub.status).toBe(201);
      expect(pub.body.versions[0].status).toBe('PUBLISHED');
      expect(pub.body.versions[0].checksum).toMatch(/^[0-9a-f]{64}$/);
    });

    it('never edits a published version; a new draft is a copy; one draft at a time', async () => {
      const edit = await call(
        hana,
        'patch',
        `/work-quality/rubrics/${rubricId}/versions/${v1}`,
        { definition },
      );
      expect(edit.status).toBe(409);
      const draft = await call(
        hana,
        'post',
        `/work-quality/rubrics/${rubricId}/versions`,
      );
      expect(draft.status).toBe(201);
      expect(draft.body.versions[0].version).toBe(2);
      expect(draft.body.versions[0].definition).toEqual(definition);
      const again = await call(
        hana,
        'post',
        `/work-quality/rubrics/${rubricId}/versions`,
      );
      expect(again.status).toBe(409);
      // The v2 draft stays for the pinning test below.
    });
  });

  /* ------------------------------------------------------------- authority */

  describe('who may do what', () => {
    it('a reviewer cannot define rubrics or plans; an employee reaches nothing', async () => {
      expect(
        (
          await call(maya, 'post', '/work-quality/rubrics', {
            key: `nope-${suffix}`,
            name: 'Nope',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call(
            maya,
            'post',
            `/work-quality/plans/${randomUUID()}/draw`,
            PERIOD,
          )
        ).status,
      ).toBe(403);
      expect((await call(ana, 'get', '/work-quality/rubrics')).status).toBe(
        403,
      );
      expect(
        (await call(ana, 'get', `/work-quality/metrics?${qs(PERIOD)}`)).status,
      ).toBe(403);
    });

    it('is invisible across tenants', async () => {
      expect(
        (await call(outsider, 'get', `/work-quality/rubrics/${rubricId}`))
          .status,
      ).toBe(404);
      const list = await call(outsider, 'get', '/work-quality/rubrics');
      expect(list.status).toBe(200);
      expect(list.body).toEqual([]);
      expect(
        (
          await call(
            outsider,
            'post',
            `/work-quality/plans/${randomUUID()}/draw`,
            PERIOD,
          )
        ).status,
      ).toBe(404);
    });
  });

  /* -------------------------------------------------------------- sampling */

  describe('sampling plans', () => {
    beforeAll(async () => {
      for (let n = 2; n <= 6; n++) {
        itemsA.push((await doneItem(emp.ana, `A item ${n}`, n)).id);
      }
      for (let n = 2; n <= 5; n++) {
        itemsB.push((await doneItem(emp.cy, `B item ${n}`, n)).id);
      }
      // Mia's item is still open: it is not finished work, so it is never drawn.
      miaItemId = (
        await prisma.workItem.create({
          data: {
            tenantId,
            kind: 'TASK',
            title: 'Mia open',
            status: 'IN_PROGRESS',
            ownerEmployeeId: emp.mia,
          },
          select: { id: true },
        })
      ).id;
      // Finished, but outside the week: not eligible.
      await prisma.workItem.create({
        data: {
          tenantId,
          kind: 'TASK',
          title: 'Too late',
          status: 'DONE',
          ownerEmployeeId: emp.ana,
          completedAt: new Date('2026-03-20T10:00:00.000Z'),
        },
      });
    });

    it('validates the rate and the rubric', async () => {
      const plan = await call(hana, 'post', '/work-quality/plans', {
        key: `p100-${suffix}`,
        name: 'All calls',
        rubricId,
        ratePercent: 100,
      });
      expect(plan.status).toBe(201);
      planId = plan.body.id;
      expect(
        (
          await call(hana, 'post', '/work-quality/plans', {
            key: `p0-${suffix}`,
            name: 'Zero',
            rubricId,
            ratePercent: 0,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(hana, 'post', '/work-quality/plans', {
            key: `px-${suffix}`,
            name: 'Foreign rubric',
            rubricId: randomUUID(),
            ratePercent: 10,
          })
        ).status,
      ).toBe(400);
    });

    it('draws exactly the finished work in the period, once', async () => {
      const first = await call(
        hana,
        'post',
        `/work-quality/plans/${planId}/draw`,
        PERIOD,
      );
      expect(first.status).toBe(201);
      // 5 + 4 finished in the week; the open item and the late one are out.
      expect(first.body).toEqual({
        eligible: 9,
        sampled: 9,
        created: 9,
        alreadySampled: 0,
      });
      const redraw = await call(
        hana,
        'post',
        `/work-quality/plans/${planId}/draw`,
        PERIOD,
      );
      expect(redraw.body).toEqual({
        eligible: 9,
        sampled: 9,
        created: 0,
        alreadySampled: 9,
      });
    });

    it('a plan whose filter matches nothing draws nothing', async () => {
      const plan = await call(hana, 'post', '/work-quality/plans', {
        key: `pnone-${suffix}`,
        name: 'No such type',
        rubricId,
        workTypeKey: 'no-such-type',
        ratePercent: 50,
      });
      emptyPlanId = plan.body.id;
      const draw = await call(
        hana,
        'post',
        `/work-quality/plans/${emptyPlanId}/draw`,
        PERIOD,
      );
      expect(draw.body).toEqual({
        eligible: 0,
        sampled: 0,
        created: 0,
        alreadySampled: 0,
      });
    });

    it('edits a plan with compare-and-set', async () => {
      const ok = await call(
        hana,
        'patch',
        `/work-quality/plans/${emptyPlanId}`,
        { expectedVersion: 0, ratePercent: 40 },
      );
      expect(ok.status).toBe(200);
      expect(ok.body.version).toBe(1);
      const stale = await call(
        hana,
        'patch',
        `/work-quality/plans/${emptyPlanId}`,
        { expectedVersion: 0, ratePercent: 30 },
      );
      expect(stale.status).toBe(409);
    });
  });

  /* ------------------------------------------------------------ visibility */

  describe('who sees a review', () => {
    it('a unit-A reviewer sees only unit-A reviews; the other unit is a 404', async () => {
      const list = await call(
        maya,
        'get',
        '/work-quality/reviews?pageSize=100',
      );
      expect(list.status).toBe(200);
      expect(list.body.total).toBe(5);
      reviewsA = list.body.items.map((r: any) => ({
        id: r.id,
        version: r.version,
        workItemId: r.workItemId,
      }));
      expect(reviewsA.map((r) => r.workItemId).sort()).toEqual(
        [...itemsA].sort(),
      );
      const all = await call(hana, 'get', '/work-quality/reviews?pageSize=100');
      expect(all.body.total).toBe(9);
      const hidden = all.body.items.find((r: any) =>
        itemsB.includes(r.workItemId),
      );
      expect(
        (await call(maya, 'get', `/work-quality/reviews/${hidden.id}`)).status,
      ).toBe(404);
      expect(
        (await call(outsider, 'get', `/work-quality/reviews/${hidden.id}`))
          .status,
      ).toBe(404);
    });

    it('leaks nothing of the other unit and no internals', async () => {
      const body = JSON.stringify(
        (await call(maya, 'get', '/work-quality/reviews?pageSize=100')).body,
      );
      expect(body).not.toContain(emp.cy);
      for (const id of itemsB) expect(body).not.toContain(id);
      expect(body).not.toMatch(/passwordHash|refreshToken|"tenantId"/);
    });
  });

  /* --------------------------------------------------------------- reviews */

  describe('submitting a review', () => {
    const submit = (
      by: HttpActor,
      r: { id: string; version: number },
      body: Record<string, unknown>,
    ) =>
      call(by, 'post', `/work-quality/reviews/${r.id}/submit`, {
        expectedVersion: r.version,
        ...body,
      });

    it('refuses an unanswered required criterion, a failed one on ACCEPTED, and a DEFECT without a valid category', async () => {
      const r = reviewsA[0];
      expect(
        (await submit(maya, r, { outcome: 'ACCEPTED', results: [pass[0]] }))
          .status,
      ).toBe(400);
      expect(
        (
          await submit(maya, r, {
            outcome: 'ACCEPTED',
            results: [{ key: 'greeting', result: 'FAIL' }, pass[1]],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await submit(maya, r, {
            outcome: 'DEFECT',
            results: [{ key: 'accuracy', result: 'FAIL' }, pass[0]],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await submit(maya, r, {
            outcome: 'DEFECT',
            results: [{ key: 'accuracy', result: 'FAIL' }, pass[0]],
            defectCategoryKey: 'does-not-exist',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await submit(maya, r, {
            outcome: 'ACCEPTED',
            results: pass,
            reviewerUserId: 'someone-else',
          })
        ).status,
      ).toBe(400);
    });

    it('records 3 accepted, 1 rework and 1 defect', async () => {
      const cat = await call(hana, 'post', '/work-quality/defect-categories', {
        key: 'data-entry',
        name: 'Data entry',
      });
      expect(cat.status).toBe(201);
      for (const r of reviewsA.slice(0, 3)) {
        const ok = await submit(maya, r, {
          outcome: 'ACCEPTED',
          results: pass,
        });
        expect(ok.status).toBe(201);
        expect(ok.body.status).toBe('REVIEWED');
      }
      const rework = await submit(maya, reviewsA[3], {
        outcome: 'REWORK',
        results: [{ key: 'tone', result: 'FAIL' }, ...pass],
        note: 'Redo the closing',
      });
      expect(rework.status).toBe(201);
      const defect = await submit(maya, reviewsA[4], {
        outcome: 'DEFECT',
        results: [{ key: 'accuracy', result: 'FAIL' }, pass[0]],
        defectCategoryKey: 'data-entry',
      });
      expect(defect.status).toBe(201);
    });

    it('a submitted review is immutable', async () => {
      const again = await submit(maya, reviewsA[0], {
        outcome: 'REWORK',
        results: pass,
        note: 'changed my mind',
      });
      expect(again.status).toBe(409);
    });

    it('audits the submission', async () => {
      const rows = await prisma.auditLog.count({
        where: {
          tenantId,
          action: 'WORK_QUALITY_REVIEW_SUBMITTED',
          entityId: reviewsA[0].id,
        },
      });
      expect(rows).toBe(1);
    });

    it('only one of two simultaneous submissions wins', async () => {
      const item = await doneItem(emp.ana, 'Race', 3);
      const adhoc = await call(hana, 'post', '/work-quality/reviews', {
        workItemId: item.id,
        rubricId,
      });
      expect(adhoc.status).toBe(201);
      const r = { id: adhoc.body.id, version: adhoc.body.version };
      const [a, b] = await Promise.all([
        submit(maya, r, { outcome: 'ACCEPTED', results: pass }),
        submit(hana, r, { outcome: 'ACCEPTED', results: pass }),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      // Take it out of the fixture so the hand-calculated figures hold.
      await prisma.workQualityReview.delete({ where: { id: r.id } });
      await prisma.workItem.delete({ where: { id: item.id } });
    });
  });

  /* ------------------------------------------------------- self-review rule */

  describe('a reviewer never reviews their own work', () => {
    it('refuses the owner of the work, however they got there', async () => {
      const adhoc = await call(hana, 'post', '/work-quality/reviews', {
        workItemId: miaItemId,
        rubricId,
      });
      expect(adhoc.status).toBe(201);
      const refused = await call(
        mia,
        'post',
        `/work-quality/reviews/${adhoc.body.id}/submit`,
        { expectedVersion: 0, outcome: 'ACCEPTED', results: pass },
      );
      expect(refused.status).toBe(403);
      const waive = await call(
        mia,
        'post',
        `/work-quality/reviews/${adhoc.body.id}/waive`,
        { expectedVersion: 0, reason: 'skip my own' },
      );
      expect(waive.status).toBe(403);
      // Someone else may review it.
      const ok = await call(
        maya,
        'post',
        `/work-quality/reviews/${adhoc.body.id}/submit`,
        { expectedVersion: 0, outcome: 'ACCEPTED', results: pass },
      );
      expect(ok.status).toBe(201);
      // Take it out of the fixture so the hand-calculated figures hold.
      await prisma.workQualityReview.delete({ where: { id: adhoc.body.id } });
    });
  });

  /* --------------------------------------------------------------- metrics */

  describe('metrics: the denominator is reviewed samples', () => {
    const m = (by: HttpActor, extra: Record<string, string> = {}) =>
      call(by, 'get', `/work-quality/metrics?${qs({ ...PERIOD, ...extra })}`);

    it('reports unit A: every sample reviewed', async () => {
      const res = await m(maya);
      expect(res.status).toBe(200);
      expect(res.body.basis).toBe('REVIEWED_SAMPLES');
      expect(res.body.overall).toMatchObject({
        sampled: 5,
        reviewed: 5,
        pending: 0,
        waived: 0,
        accepted: 3,
        rework: 1,
        defect: 1,
      });
      expect(res.body.overall.acceptedRate).toEqual({
        available: true,
        percent: 60,
        numerator: 3,
        denominator: 5,
      });
      expect(res.body.overall.defectRate.percent).toBe(20);
      expect(res.body.defectCategories).toEqual([
        expect.objectContaining({
          key: 'data-entry',
          name: 'Data entry',
          count: 1,
        }),
        // The rework named no category; it is counted, not hidden.
        expect.objectContaining({ key: 'uncategorised', count: 1 }),
      ]);
      expect(Object.keys(res.body.overall)).not.toContain('score');
    });

    it('counts unreviewed and waived samples as neither failure nor denominator', async () => {
      const all = await call(hana, 'get', '/work-quality/reviews?pageSize=100');
      const bReviews = all.body.items.filter((r: any) =>
        itemsB.includes(r.workItemId),
      );
      expect(bReviews).toHaveLength(4);
      const waived = await call(
        hana,
        'post',
        `/work-quality/reviews/${bReviews[0].id}/waive`,
        { expectedVersion: bReviews[0].version, reason: 'Recording missing' },
      );
      expect(waived.status).toBe(201);
      const adhoc = await call(hana, 'post', '/work-quality/reviews', {
        workItemId: itemsB[0],
        rubricId,
      });
      expect(adhoc.status).toBe(201);
      // The same work cannot be sampled ad hoc twice while the first waits.
      const twice = await call(hana, 'post', '/work-quality/reviews', {
        workItemId: itemsB[0],
        rubricId,
      });
      expect(twice.status).toBe(409);

      const res = await m(hana);
      expect(res.body.overall).toMatchObject({
        sampled: 10,
        reviewed: 5,
        waived: 1,
        pending: 4,
        accepted: 3,
      });
      expect(res.body.overall.acceptedRate.percent).toBe(60);
      expect(res.body.overall.acceptedRate.denominator).toBe(5);
      expect(res.body.overall.reviewCoverage).toEqual({
        available: true,
        percent: 55.6,
        numerator: 5,
        denominator: 9,
      });
    });

    it('a group with no reviewed sample is Unavailable with a reason, not a failure', async () => {
      const res = await m(hana, { groupBy: 'plan' });
      const adhocGroup = res.body.groups.find((g: any) => g.key === 'adhoc');
      expect(adhocGroup.sampled).toBe(1);
      expect(adhocGroup.acceptedRate).toEqual({
        available: false,
        reason: 'NO_REVIEWED_SAMPLES',
      });
      expect(adhocGroup.defectRate.available).toBe(false);
      const planGroup = res.body.groups.find((g: any) => g.key === planId);
      expect(planGroup.sampled).toBe(9);
    });

    it('a plan with no samples is Unavailable (zero denominator), never 0%', async () => {
      const res = await m(hana, { planId: emptyPlanId });
      expect(res.body.overall.sampled).toBe(0);
      expect(res.body.overall.acceptedRate).toEqual({
        available: false,
        reason: 'NO_SAMPLES',
      });
      expect(res.body.overall.reviewCoverage).toEqual({
        available: false,
        reason: 'NO_SAMPLES',
      });
    });

    it('an empty period is Unavailable, and another tenant sees nothing', async () => {
      const none = await call(
        maya,
        'get',
        `/work-quality/metrics?${qs({ from: '2025-01-01T00:00:00.000Z', to: '2025-02-01T00:00:00.000Z' })}`,
      );
      expect(none.body.overall.acceptedRate.available).toBe(false);
      const out = await m(outsider);
      expect(out.body.overall.sampled).toBe(0);
    });

    it('rejects a reversed or oversized period', async () => {
      expect(
        (
          await call(
            hana,
            'get',
            `/work-quality/metrics?${qs({ from: PERIOD.to, to: PERIOD.from })}`,
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await call(
            hana,
            'get',
            `/work-quality/metrics?${qs({ from: '2024-01-01T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z' })}`,
          )
        ).status,
      ).toBe(400);
    });
  });

  /* ---------------------------------------------------- version pinning */

  describe('a review keeps the version it was scored against', () => {
    it('publishing v2 does not move a v1 review', async () => {
      const rubric = await call(
        hana,
        'get',
        `/work-quality/rubrics/${rubricId}`,
      );
      const draft = rubric.body.versions.find((v: any) => v.status === 'DRAFT');
      const edited = await call(
        hana,
        'patch',
        `/work-quality/rubrics/${rubricId}/versions/${draft.id}`,
        {
          definition: {
            criteria: [
              ...definition.criteria,
              { key: 'empathy', label: 'Empathy', required: true },
            ],
          },
        },
      );
      expect(edited.status).toBe(200);
      const pub = await call(
        hana,
        'post',
        `/work-quality/rubrics/${rubricId}/versions/${draft.id}/publish`,
      );
      expect(pub.status).toBe(201);
      const old = await call(
        hana,
        'get',
        `/work-quality/reviews/${reviewsA[0].id}`,
      );
      expect(old.body.rubric.version).toBe(1);
      expect(old.body.rubric.criteria).toHaveLength(3);
      // A new ad hoc sample pins v2.
      const item = await doneItem(emp.cy, 'After v2', 4);
      const fresh = await call(hana, 'post', '/work-quality/reviews', {
        workItemId: item.id,
        rubricId,
      });
      expect(fresh.body.rubric.version).toBe(2);
    });
  });
});
