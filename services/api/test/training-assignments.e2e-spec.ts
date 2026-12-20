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
import { TrainingSweepService } from '../src/modules/work-intelligence/training-sweep.service';
import { WorkZoneService } from '../src/modules/work-intelligence/work-zone.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-12.S4: training assignment, progress, approval, work-time recognition, rules
 * and reminders. Real database, real guards, real HTTP.
 *
 * Cast (one tenant unless stated): mia (manager, training.assign, employees WRITE at TENANT),
 * lim (training.assign but employees WRITE only SELF), ana, bo, cy, dee (employees with
 * training.read), sam (training.assign + own employee, for the self-approval case), hana (HR,
 * manages the catalogue), outsider (another tenant).
 *
 * Hand-calculated figures:
 *   work-time claim 90 minutes: the recorded interval is exactly 90 * 60_000 ms
 *   sweep clock 2026-12-10T12:00:00Z (noon UTC, the 10th in every zone from -11 to +11):
 *     due 2026-12-14 (4 days) -> none      due 2026-12-13 (3 days) -> DUE_SOON
 *     due 2026-12-10 (today)  -> DUE_TODAY  due 2026-12-09 (-1)     -> OVERDUE
 *   a day later (2026-12-11) the 12-14 assignment is 3 days out -> DUE_SOON, and the 12-13
 *   one is already DUE_SOON (sent) -> nothing; the 12-10 one is OVERDUE (new stage).
 *   so the second pass sends exactly 2.
 *   rule dueInDays 7 applied on the 12-10 clock -> due 2026-12-17
 */
describeWithDatabase()('Training assignments (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let levelA: string;
  let mia: HttpActor;
  let lim: HttpActor;
  let sam: HttpActor;
  let ana: HttpActor;
  let bo: HttpActor;
  let cy: HttpActor;
  let hana: HttpActor;
  let outsider: HttpActor;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;
  const NOW = new Date('2026-12-10T12:00:00Z');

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
    training: Partial<Record<SecurityPrivilege, SecurityAccessLevel>>,
    employee: Record<string, unknown>,
    forTenant = tenantId,
    level: SecurityAccessLevel = S.SELF,
    privileges: SecurityPrivilege[] = [P.READ],
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys,
      level,
      privileges,
      employee,
    });
    emp[label] = made.employeeId;
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: Object.entries(training).map(([privilege, accessLevel]) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey: ENTITY_KEYS.TRAINING,
        privilege: privilege as SecurityPrivilege,
        accessLevel,
      })),
    });
    return made.actor;
  };

  let courseId: string;
  let v1: string;
  let item1: string;
  let item2: string;
  let foreignCourseId: string;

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
    fixtures = new DbFixtures(prisma, 'wta');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wta');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    levelA = (
      await prisma.employeeLevel.create({
        data: { tenantId, code: `L1-${suffix}`, name: `L1 ${suffix}`, rank: 1 },
        select: { id: true },
      })
    ).id;

    const reader = ['training.read'];
    const read = { [P.READ]: S.SELF };
    const assigner = ['training.read', 'training.assign'];
    const wide = { [P.READ]: S.TENANT, [P.ASSIGN]: S.TENANT };
    mia = await mk('mia', unit, assigner, wide, {}, tenantId, S.TENANT, [
      P.READ,
      P.WRITE,
    ]);
    lim = await mk(
      'lim',
      unit,
      assigner,
      { [P.READ]: S.SELF, [P.ASSIGN]: S.SELF },
      {},
      tenantId,
      S.SELF,
      [P.READ, P.WRITE],
    );
    sam = await mk('sam', unit, assigner, wide, {}, tenantId, S.TENANT, [
      P.READ,
      P.WRITE,
    ]);
    ana = await mk('ana', unit, reader, read, { employeeLevelId: levelA });
    bo = await mk('bo', unit, reader, read, {});
    cy = await mk('cy', unit, reader, read, {});
    await mk('dee', unit, reader, read, {});
    hana = await mk(
      'hana',
      unit,
      ['training.read', 'training.manage'],
      { [P.READ]: S.TENANT, [P.MANAGE]: S.TENANT },
      {},
      tenantId,
      S.TENANT,
    );

    const other = await fixtures.createTenant('wtax');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      ['training.read', 'training.manage', 'training.assign'],
      { [P.READ]: S.TENANT, [P.MANAGE]: S.TENANT, [P.ASSIGN]: S.TENANT },
      {},
      other.id,
      S.TENANT,
      [P.READ, P.WRITE],
    );

    const made = await call(hana, 'post', '/training/courses', {
      title: 'Fire safety',
      content: [
        { kind: 'VIDEO_LINK', title: 'Intro', url: 'https://example.com/v/1' },
        { kind: 'EXTERNAL_LINK', title: 'Guide', url: 'https://example.com/g' },
      ],
    });
    expect(made.status).toBe(201);
    courseId = made.body.id;
    v1 = made.body.versionId;
    const pub = await call(
      hana,
      'post',
      `/training/courses/${courseId}/versions/${v1}/publish`,
    );
    expect(pub.status).toBe(201);
    const items = await prisma.trainingContentItem.findMany({
      where: { versionId: v1 },
      orderBy: { position: 'asc' },
      select: { id: true },
    });
    item1 = items[0].id;
    item2 = items[1].id;

    const foreign = await call(outsider, 'post', '/training/courses', {
      title: 'Theirs',
      content: [
        { kind: 'VIDEO_LINK', title: 'x', url: 'https://example.com/x' },
      ],
    });
    foreignCourseId = foreign.body.id;
    await call(
      outsider,
      'post',
      `/training/courses/${foreignCourseId}/versions/${foreign.body.versionId}/publish`,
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
      await attempt('reminders', () =>
        prisma.trainingReminder.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('progress', () =>
        prisma.trainingProgress.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('assignments', () =>
        prisma.trainingAssignment.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('rules', () =>
        prisma.trainingAssignmentRule.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('contributions', () =>
        prisma.contributionEntry.deleteMany({ where: { tenantId: tenants } }),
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
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('levels', () =>
        prisma.employeeLevel.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    if (failures.length) throw new Error(failures.join('\n'));
  });

  const assign = (
    actor: HttpActor | null,
    employeeIds: string[],
    extra: object = {},
  ) =>
    call(actor, 'post', '/training/assignments', {
      courseId,
      employeeIds,
      ...extra,
    });
  const act = (actor: HttpActor, id: string, verb: string, body?: object) =>
    call(actor, 'post', `/training/assignments/${id}/${verb}`, body ?? {});

  let anaAssignment: string;

  describe('assigning', () => {
    it('a manager assigns a course, pinned to the published version, with a due date', async () => {
      const res = await assign(mia, [emp.ana], {
        dueOn: '2026-12-14',
        isMandatory: true,
      });
      expect(res.status).toBe(201);
      expect(res.body.results[0].skipped).toBeUndefined();
      anaAssignment = res.body.results[0].assignmentId;
      const got = await call(
        ana,
        'get',
        `/training/assignments/${anaAssignment}`,
      );
      expect(got.status).toBe(200);
      expect(got.body).toMatchObject({
        status: 'ASSIGNED',
        versionId: v1,
        versionNumber: 1,
        dueOn: '2026-12-14',
        isMandatory: true,
        countsAsWorkTime: false,
        requiresApproval: false,
        source: 'MANUAL',
      });
    });

    it('a second assignment of the same course to the same person is skipped, not duplicated', async () => {
      const res = await assign(mia, [emp.ana]);
      expect(res.status).toBe(201);
      expect(res.body.results[0]).toMatchObject({
        assignmentId: anaAssignment,
        skipped: 'ALREADY_ASSIGNED',
      });
      expect(
        await prisma.trainingAssignment.count({
          where: { tenantId, employeeId: emp.ana, courseId },
        }),
      ).toBe(1);
    });

    it('a newer published version does not change an existing assignment', async () => {
      const draft = await call(
        hana,
        'post',
        `/training/courses/${courseId}/versions`,
      );
      expect(draft.status).toBe(201);
      const v2 = draft.body.versionId ?? draft.body.id;
      const pub = await call(
        hana,
        'post',
        `/training/courses/${courseId}/versions/${v2}/publish`,
      );
      expect(pub.status).toBe(201);
      const got = await call(
        ana,
        'get',
        `/training/assignments/${anaAssignment}`,
      );
      expect(got.body.versionNumber).toBe(1);
      expect(got.body.versionId).toBe(v1);
    });

    it('rejects a body that smuggles tenantId or status, a bad date and an empty list', async () => {
      expect(
        (await assign(mia, [emp.bo], { tenantId: otherTenantId })).status,
      ).toBe(400);
      expect(
        (await assign(mia, [emp.bo], { status: 'COMPLETED' })).status,
      ).toBe(400);
      expect(
        (await assign(mia, [emp.bo], { dueOn: '12/14/2026' })).status,
      ).toBe(400);
      const noDay = await assign(mia, [emp.bo], { dueOn: '2026-02-30' });
      expect(noDay.status).toBe(400);
      expect(code(noDay.body)).toBe('TRAINING_INVALID_DATE');
      expect((await assign(mia, [])).status).toBe(400);
    });

    it('a user without training.assign is denied everywhere', async () => {
      expect((await assign(ana, [emp.bo])).status).toBe(403);
      expect((await call(ana, 'get', '/training/assignments')).status).toBe(
        403,
      );
      expect((await act(ana, anaAssignment, 'approve')).status).toBe(403);
      expect((await call(ana, 'get', '/training/rules')).status).toBe(403);
    });

    it('reach: a manager whose employee scope is only themselves cannot assign to others', async () => {
      expect((await assign(lim, [emp.bo])).status).toBe(404);
      expect(
        await prisma.trainingAssignment.count({
          where: { tenantId, employeeId: emp.bo },
        }),
      ).toBe(0);
    });

    it("tenant isolation: no assigning to another tenant's people or from its catalogue", async () => {
      expect((await assign(outsider, [emp.bo])).status).toBe(404);
      // The outsider's own course on this tenant's person: the employee must be missing too.
      const crossed = await call(outsider, 'post', '/training/assignments', {
        courseId: foreignCourseId,
        employeeIds: [emp.bo],
      });
      expect(crossed.status).toBe(404);
      expect(
        await prisma.trainingAssignment.count({
          where: { tenantId: otherTenantId },
        }),
      ).toBe(0);
      const foreign = await call(mia, 'post', '/training/assignments', {
        courseId: foreignCourseId,
        employeeIds: [emp.bo],
      });
      expect(foreign.status).toBe(404);
      expect(
        (await call(outsider, 'get', `/training/assignments/${anaAssignment}`))
          .status,
      ).toBe(404);
    });

    it('an unpublished course cannot be assigned', async () => {
      const draft = await call(hana, 'post', '/training/courses', {
        title: 'Draft only',
        content: [
          { kind: 'VIDEO_LINK', title: 'x', url: 'https://example.com/x' },
        ],
      });
      const res = await call(mia, 'post', '/training/assignments', {
        courseId: draft.body.id,
        employeeIds: [emp.bo],
      });
      expect(res.status).toBe(400);
      expect(code(res.body)).toBe('TRAINING_NOT_PUBLISHED');
    });
  });

  describe('employee progress and completion', () => {
    it("another employee cannot see or act on someone else's assignment", async () => {
      expect(
        (await call(bo, 'get', `/training/assignments/${anaAssignment}`))
          .status,
      ).toBe(404);
      expect((await act(bo, anaAssignment, 'start')).status).toBe(404);
      const mine = await call(bo, 'get', '/training/assignments/mine');
      expect(mine.body.items).toHaveLength(0);
    });

    it('starting, marking items and submitting completes an assignment that needs no approval', async () => {
      const bad = await act(ana, anaAssignment, 'submit');
      expect(bad.status).toBe(400);
      expect(code(bad.body)).toBe('TRAINING_EVIDENCE_REQUIRED');

      expect((await act(ana, anaAssignment, 'start')).status).toBe(201);
      const wrong = await act(ana, anaAssignment, 'progress', {
        contentItemId: randomUUID(),
      });
      expect(wrong.status).toBe(400);
      for (const item of [item1, item2]) {
        const res = await act(ana, anaAssignment, 'progress', {
          contentItemId: item,
        });
        expect(res.status).toBe(201);
      }
      const done = await act(ana, anaAssignment, 'submit');
      expect(done.status).toBe(201);
      expect(done.body.status).toBe('COMPLETED');
      expect(done.body.completedAt).toBeTruthy();
      expect(done.body.content.every((c: { done: boolean }) => c.done)).toBe(
        true,
      );
      // No work time was claimed, so nothing reaches the contribution ledger.
      expect(
        await prisma.contributionEntry.count({
          where: { tenantId, employeeId: emp.ana, category: 'TRAINING' },
        }),
      ).toBe(0);
    });

    it('a completed assignment cannot be submitted or started again', async () => {
      expect(
        (await act(ana, anaAssignment, 'submit', { evidenceNote: 'again' }))
          .status,
      ).toBe(409);
      expect((await act(ana, anaAssignment, 'start')).status).toBe(409);
    });

    it("evidence must be one of the employee's own documents; a cancelled assignment is closed", async () => {
      const res = await assign(mia, [emp.bo]);
      const id = res.body.results[0].assignmentId;
      const foreign = await act(bo, id, 'submit', {
        evidenceDocumentId: randomUUID(),
      });
      expect(foreign.status).toBe(400);
      expect(code(foreign.body)).toBe('TRAINING_EVIDENCE_NOT_FOUND');
      expect((await act(mia, id, 'cancel')).status).toBe(201);
      expect((await act(bo, id, 'start')).status).toBe(409);
    });
  });

  describe('work time recognition and approval', () => {
    let id: string;

    it('work-time training always needs approval and the minutes claimed', async () => {
      const res = await assign(mia, [emp.cy], {
        countsAsWorkTime: true,
        requiresApproval: false,
      });
      id = res.body.results[0].assignmentId;
      const got = await call(cy, 'get', `/training/assignments/${id}`);
      expect(got.body.requiresApproval).toBe(true);
      const noMinutes = await act(cy, id, 'submit', {
        evidenceNote: 'attended',
      });
      expect(noMinutes.status).toBe(400);
      expect(code(noMinutes.body)).toBe('TRAINING_MINUTES_REQUIRED');
      const sub = await act(cy, id, 'submit', {
        evidenceNote: 'attended',
        claimedMinutes: 90,
      });
      expect(sub.status).toBe(201);
      expect(sub.body.status).toBe('SUBMITTED');
      expect(
        await prisma.contributionEntry.count({
          where: { tenantId, employeeId: emp.cy },
        }),
      ).toBe(0);
    });

    it('the employee cannot approve their own training, nor can someone without reach', async () => {
      expect((await act(cy, id, 'approve')).status).toBe(403);
      expect((await act(lim, id, 'approve')).status).toBe(404);
      expect((await act(outsider, id, 'approve')).status).toBe(404);
    });

    it('a reviewer sends it back with a reason, the employee resubmits, and approval records 90 minutes once', async () => {
      expect((await act(mia, id, 'reject')).status).toBe(400);
      const rej = await act(mia, id, 'reject', {
        reason: 'Attach the certificate',
      });
      expect(rej.status).toBe(201);
      expect(rej.body.status).toBe('IN_PROGRESS');
      expect(rej.body.rejectionReason).toBe('Attach the certificate');
      const re = await act(cy, id, 'submit', {
        evidenceNote: 'certificate number 1234',
        claimedMinutes: 90,
      });
      expect(re.body.status).toBe('SUBMITTED');
      expect(re.body.rejectionReason).toBeNull();

      const ok = await act(mia, id, 'approve');
      expect(ok.status).toBe(201);
      expect(ok.body.status).toBe('COMPLETED');
      expect(ok.body.contributionEntryId).toBeTruthy();
      const entry = await prisma.contributionEntry.findFirstOrThrow({
        where: { tenantId, employeeId: emp.cy, category: 'TRAINING' },
      });
      expect(entry.id).toBe(ok.body.contributionEntryId);
      expect(entry.measure).toBe('INTERVAL');
      expect(entry.verification).toBe('VERIFIED');
      expect(entry.source).toBe('SUPERVISOR');
      expect(entry.sourceRef).toBe(id);
      expect(entry.dedupeKey).toBe(`training-assignment:${id}`);
      expect(entry.reviewedById).toBe(mia.id);
      expect(entry.endsAt!.getTime() - entry.startsAt!.getTime()).toBe(
        90 * 60_000,
      );
      // A second approval is a conflict and does not create a second entry.
      expect((await act(mia, id, 'approve')).status).toBe(409);
      expect(
        await prisma.contributionEntry.count({
          where: { tenantId, employeeId: emp.cy, category: 'TRAINING' },
        }),
      ).toBe(1);
    });

    it('a manager who is also the employee cannot approve or reject their own submission', async () => {
      const res = await assign(mia, [emp.sam], { countsAsWorkTime: true });
      const sid = res.body.results[0].assignmentId;
      await act(sam, sid, 'submit', {
        evidenceNote: 'done',
        claimedMinutes: 30,
      });
      const self = await act(sam, sid, 'approve');
      expect(self.status).toBe(403);
      expect(code(self.body)).toBe('TRAINING_SELF_APPROVAL');
      expect(
        (await act(sam, sid, 'reject', { reason: 'no thanks' })).status,
      ).toBe(403);
      expect(
        await prisma.contributionEntry.count({
          where: { tenantId, employeeId: emp.sam },
        }),
      ).toBe(0);
    });

    it('two simultaneous approvals produce one approval and one recorded entry', async () => {
      const res = await assign(mia, [emp.bo], { countsAsWorkTime: true });
      const rid = res.body.results[0].assignmentId;
      await act(bo, rid, 'submit', {
        evidenceNote: 'done',
        claimedMinutes: 45,
      });
      const both = await Promise.all([
        act(mia, rid, 'approve'),
        act(mia, rid, 'approve'),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(
        await prisma.contributionEntry.count({
          where: { tenantId, employeeId: emp.bo, category: 'TRAINING' },
        }),
      ).toBe(1);
    });

    it('audit rows carry the assignment, submission, rejection and approval', async () => {
      const actions = (
        await prisma.auditLog.findMany({
          where: { tenantId, entityType: 'TrainingAssignment' },
          select: { action: true },
        })
      ).map((a) => a.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'TRAINING_ASSIGNED',
          'TRAINING_SUBMITTED',
          'TRAINING_REJECTED',
          'TRAINING_APPROVED',
        ]),
      );
    });
  });

  describe('rules', () => {
    let ruleId: string;

    it('a rule needs an audience, and the course must exist in the tenant', async () => {
      const none = await call(mia, 'post', '/training/rules', {
        courseId,
        name: 'Everyone',
      });
      expect(none.status).toBe(400);
      expect(code(none.body)).toBe('TRAINING_RULE_NEEDS_AUDIENCE');
      const foreign = await call(mia, 'post', '/training/rules', {
        courseId: foreignCourseId,
        name: 'Foreign rule',
        roleKeys: ['hr'],
      });
      expect(foreign.status).toBe(404);
    });

    it('applying a role rule assigns the matching person once, with due = clock + 7 days', async () => {
      const made = await call(mia, 'post', '/training/rules', {
        courseId,
        name: 'Dee onboarding',
        roleKeys: [`sa-dee-${suffix}`],
        dueInDays: 7,
        isMandatory: true,
      });
      expect(made.status).toBe(201);
      ruleId = made.body.id;
      const sweep = app.get(TrainingSweepService);
      expect(await sweep.applyRules(tenantId, NOW, ruleId)).toBe(1);
      const row = await prisma.trainingAssignment.findFirstOrThrow({
        where: { tenantId, employeeId: emp.dee, ruleId },
      });
      expect(row.source).toBe('RULE');
      expect(row.isMandatory).toBe(true);
      expect(row.dueOn!.toISOString().slice(0, 10)).toBe('2026-12-17');
      // Exactly once: a second pass, even after completion, adds nothing.
      expect(await sweep.applyRules(tenantId, NOW, ruleId)).toBe(0);
      await prisma.trainingAssignment.update({
        where: { id: row.id },
        data: { status: 'COMPLETED' },
      });
      expect(await sweep.applyRules(tenantId, NOW, ruleId)).toBe(0);
      expect(
        await prisma.trainingAssignment.count({ where: { tenantId, ruleId } }),
      ).toBe(1);
    });

    it('the joiner window selects only people hired on or after the date', async () => {
      await prisma.employee.updateMany({
        where: { id: emp.ana },
        data: { hireDate: new Date('2026-12-01T00:00:00Z') },
      });
      const late = await call(mia, 'post', '/training/rules', {
        courseId,
        name: 'Level joiners after 12-05',
        levelIds: [levelA],
        onlyJoinersFrom: '2026-12-05',
      });
      expect(late.status).toBe(201);
      const sweep = app.get(TrainingSweepService);
      // ana is level A but hired 12-01, before the window: nobody qualifies.
      expect(await sweep.applyRules(tenantId, NOW, late.body.id)).toBe(0);
      await prisma.employee.updateMany({
        where: { id: emp.ana },
        data: { hireDate: new Date('2026-12-06T00:00:00Z') },
      });
      // Ana's earlier course is complete, so the rule may assign it again.
      expect(await sweep.applyRules(tenantId, NOW, late.body.id)).toBe(1);
    });

    it('an archived rule assigns nobody and is hidden by default; another tenant cannot touch it', async () => {
      expect(
        (await call(mia, 'post', `/training/rules/${ruleId}/archive`)).status,
      ).toBe(201);
      const list = await call(mia, 'get', '/training/rules');
      expect(list.body.items.map((r: { id: string }) => r.id)).not.toContain(
        ruleId,
      );
      const all = await call(
        mia,
        'get',
        '/training/rules?includeInactive=true',
      );
      expect(all.body.items.map((r: { id: string }) => r.id)).toContain(ruleId);
      expect(
        (await call(outsider, 'post', `/training/rules/${ruleId}/restore`))
          .status,
      ).toBe(404);
    });
  });

  describe('reminders', () => {
    it('sends each reminder once, by days left in the tenant zone', async () => {
      const zone = await app.get(WorkZoneService).tenantZone(tenantId);
      expect(zone).toBeTruthy();
      await prisma.trainingAssignment.deleteMany({ where: { tenantId } });
      const dues: Record<string, string> = {
        ana: '2026-12-14',
        bo: '2026-12-13',
        cy: '2026-12-10',
        dee: '2026-12-09',
      };
      const created: Record<string, string> = {};
      for (const [who, dueOn] of Object.entries(dues)) {
        const res = await assign(mia, [emp[who]], { dueOn });
        created[who] = res.body.results[0].assignmentId;
      }
      const sweep = app.get(TrainingSweepService);
      expect(await sweep.sendReminders(tenantId, NOW)).toBe(3);
      const kinds = Object.fromEntries(
        (
          await prisma.trainingReminder.findMany({
            where: { tenantId },
            select: { assignmentId: true, kind: true },
          })
        ).map((r) => [r.assignmentId, r.kind]),
      );
      expect(kinds[created.ana]).toBeUndefined();
      expect(kinds[created.bo]).toBe('DUE_SOON');
      expect(kinds[created.cy]).toBe('DUE_TODAY');
      expect(kinds[created.dee]).toBe('OVERDUE');
      // Idempotent: a second pass sends nothing.
      expect(await sweep.sendReminders(tenantId, NOW)).toBe(0);
      // A day later: ana is 3 days out (DUE_SOON) and cy is past due (OVERDUE).
      expect(
        await sweep.sendReminders(tenantId, new Date('2026-12-11T12:00:00Z')),
      ).toBe(2);
    });

    it('the overdue filter lists open assignments past their due day, inside the caller reach', async () => {
      const res = await call(mia, 'get', '/training/assignments?overdue=true');
      expect(res.status).toBe(200);
      const ids = res.body.items.map(
        (i: { employeeId: string }) => i.employeeId,
      );
      expect(ids).toEqual(expect.arrayContaining([emp.dee]));
      expect(res.body.items.every((i: { overdue: boolean }) => i.overdue)).toBe(
        true,
      );
      const scoped = await call(
        lim,
        'get',
        '/training/assignments?overdue=true',
      );
      expect(scoped.status).toBe(200);
      expect(
        scoped.body.items.map((i: { employeeId: string }) => i.employeeId),
      ).not.toContain(emp.dee);
    });

    it('a completed assignment gets no reminder', async () => {
      await prisma.trainingReminder.deleteMany({ where: { tenantId } });
      await prisma.trainingAssignment.updateMany({
        where: { tenantId },
        data: { status: 'COMPLETED' },
      });
      expect(
        await app.get(TrainingSweepService).sendReminders(tenantId, NOW),
      ).toBe(0);
    });
  });
});
