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
 * DP-MASTER WP-12.S5: quizzes and assessments with attempt history. Real database, real
 * guards, real HTTP.
 *
 * Cast: mia (assigner, employees WRITE at TENANT), lim (assigner whose reach is only herself),
 * hana (manages the catalogue), ana, bo, cy, dee (employees with training.read), outsider
 * (another tenant, manages training).
 *
 * Quiz "Fire quiz", pass mark 70 %, two attempts allowed:
 *   Q1 2 points (A correct, B)      Q2 3 points (C and D correct, E)      Q3 5 points (F correct, G, H)
 *   maximum 10 points; pass needs 7 points or more (7 * 100 >= 70 * 10).
 *   ana attempt 1: B, only C, F -> 0 + 0 + 5 = 5 points, 50 %, failed (a half-right "select all" earns nothing)
 *   ana attempt 2: A, C+D, F    -> 2 + 3 + 5 = 10 points, 100 %, passed
 *   bo: A, wrong, F             -> 2 + 0 + 5 = 7 points, exactly 70 %, passed
 *   cy: two failing attempts    -> the third is refused, attempts exhausted
 */
describeWithDatabase()('Training quizzes (e2e)', () => {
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
  let ana: HttpActor;
  let bo: HttpActor;
  let cy: HttpActor;
  let dee: HttpActor;
  let hana: HttpActor;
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
    ana = await mk('ana', unit, reader, read, { employeeLevelId: levelA });
    bo = await mk('bo', unit, reader, read, {});
    cy = await mk('cy', unit, reader, read, {});
    dee = await mk('dee', unit, reader, read, {});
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
    actor: HttpActor,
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
  const finishContent = async (actor: HttpActor, id: string) => {
    expect((await act(actor, id, 'start')).status).toBe(201);
    for (const item of [item1, item2]) {
      expect(
        (await act(actor, id, 'progress', { contentItemId: item })).status,
      ).toBe(201);
    }
  };

  const QUIZ = {
    title: 'Fire quiz',
    passPercent: 70,
    maxAttempts: 2,
    questions: [
      {
        prompt: 'Which door is the fire exit?',
        points: 2,
        options: [
          { text: 'A the green door', isCorrect: true },
          { text: 'B the lift', isCorrect: false },
        ],
      },
      {
        prompt: 'Which of these put out an electrical fire?',
        points: 3,
        options: [
          { text: 'C CO2', isCorrect: true },
          { text: 'D dry powder', isCorrect: true },
          { text: 'E water', isCorrect: false },
        ],
      },
      {
        prompt: 'Where is the assembly point?',
        points: 5,
        options: [
          { text: 'F car park', isCorrect: true },
          { text: 'G roof', isCorrect: false },
          { text: 'H lobby', isCorrect: false },
        ],
      },
    ],
  };
  let quizId: string;
  const ids: Record<string, string> = {}; // 'A'..'H' -> option id, 'Q1'..'Q3' -> question id
  const answerOf = (picks: Record<string, string[]>) =>
    Object.entries(picks).map(([q, letters]) => ({
      questionId: ids[q],
      optionIds: letters.map((l) => ids[l]),
    }));
  const attempt = (
    actor: HttpActor,
    assignmentId: string,
    picks: Record<string, string[]>,
  ) =>
    call(actor, 'post', `/training/assignments/${assignmentId}/quiz/attempts`, {
      answers: answerOf(picks),
    });
  let anaA: string;
  let boA: string;
  let cyA: string;
  let deeA: string;

  describe('authoring', () => {
    it('only a catalogue manager authors; bad shapes and smuggled fields are refused; another tenant gets 404', async () => {
      const url = `/training/quizzes/by-course/${courseId}`;
      expect((await call(ana, 'put', url, QUIZ)).status).toBe(403);
      expect((await call(ana, 'get', url)).status).toBe(403);
      expect((await call(mia, 'put', url, QUIZ)).status).toBe(403);
      const noCorrect = structuredClone(QUIZ);
      noCorrect.questions[0].options.forEach((o) => (o.isCorrect = false));
      const bad1 = await call(hana, 'put', url, noCorrect);
      expect(bad1.status).toBe(400);
      expect(code(bad1.body)).toBe('TRAINING_QUIZ_INVALID');
      const allCorrect = structuredClone(QUIZ);
      allCorrect.questions[1].options.forEach((o) => (o.isCorrect = true));
      expect((await call(hana, 'put', url, allCorrect)).status).toBe(400);
      expect(
        (await call(hana, 'put', url, { ...QUIZ, tenantId: otherTenantId }))
          .status,
      ).toBe(400);
      expect(
        (await call(hana, 'put', url, { ...QUIZ, passPercent: 101 })).status,
      ).toBe(400);
      expect(
        (await call(hana, 'put', url, { ...QUIZ, questions: [] })).status,
      ).toBe(400);
      expect((await call(outsider, 'put', url, QUIZ)).status).toBe(404);
      expect(
        (
          await call(
            hana,
            'put',
            `/training/quizzes/by-course/${foreignCourseId}`,
            QUIZ,
          )
        ).status,
      ).toBe(404);
      expect((await call(hana, 'get', url)).body).toEqual({ quiz: null });

      const saved = await call(hana, 'put', url, QUIZ);
      expect(saved.status).toBe(200);
      quizId = saved.body.quiz.id;
      expect(saved.body.quiz).toMatchObject({
        passPercent: 70,
        maxAttempts: 2,
        attemptCount: 0,
      });
      const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
      saved.body.quiz.questions.forEach(
        (q: { id: string; options: Array<{ id: string }> }, i: number) => {
          ids[`Q${i + 1}`] = q.id;
        },
      );
      saved.body.quiz.questions
        .flatMap((q: { options: Array<{ id: string }> }) => q.options)
        .forEach((o: { id: string }, i: number) => (ids[letters[i]] = o.id));
      expect(saved.body.quiz.questions[1].allowMultiple).toBe(true);
      expect(saved.body.quiz.questions[0].options[0].isCorrect).toBe(true);
      // The second tenant's own course is unaffected by this tenant's quiz.
      expect(
        (
          await call(
            outsider,
            'get',
            `/training/quizzes/by-course/${foreignCourseId}`,
          )
        ).body,
      ).toEqual({ quiz: null });
      expect(
        (await call(outsider, 'get', `/training/quizzes/by-course/${courseId}`))
          .status,
      ).toBe(404);
    });
  });

  describe('taking', () => {
    beforeAll(async () => {
      const res = await assign(mia, [emp.ana, emp.bo, emp.cy]);
      expect(res.status).toBe(201);
      const by = (e: string) =>
        (
          res.body.results.find(
            (r: { employeeId: string }) => r.employeeId === e,
          ) as { assignmentId: string }
        ).assignmentId;
      anaA = by(emp.ana);
      boA = by(emp.bo);
      cyA = by(emp.cy);
    });

    it('a taker sees prompts and options but never the correct flags, and only for their own assignment', async () => {
      const got = await call(ana, 'get', `/training/assignments/${anaA}/quiz`);
      expect(got.status).toBe(200);
      expect(got.body.quiz).toMatchObject({
        title: 'Fire quiz',
        passPercent: 70,
        maxAttempts: 2,
        attemptsUsed: 0,
        passed: false,
        bestPercent: 0,
      });
      expect(got.body.quiz.questions).toHaveLength(3);
      expect(JSON.stringify(got.body)).not.toContain('isCorrect');
      expect(got.body.quiz.questions[1].allowMultiple).toBe(true);
      expect(
        (await call(bo, 'get', `/training/assignments/${anaA}/quiz`)).status,
      ).toBe(404);
      expect(
        (await call(mia, 'get', `/training/assignments/${anaA}/quiz`)).status,
      ).toBe(404);
      expect(
        (await call(outsider, 'get', `/training/assignments/${anaA}/quiz`))
          .status,
      ).toBe(404);
    });

    it('the assignment cannot be submitted until the quiz is passed', async () => {
      await finishContent(ana, anaA);
      const res = await act(ana, anaA, 'submit');
      expect(res.status).toBe(409);
      expect(code(res.body)).toBe('TRAINING_QUIZ_REQUIRED');
    });

    it('refuses answers that do not belong to the quiz, duplicates and smuggled fields', async () => {
      const url = `/training/assignments/${anaA}/quiz/attempts`;
      expect(
        (
          await call(ana, 'post', url, {
            answers: [{ questionId: randomUUID(), optionIds: [] }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(ana, 'post', url, {
            answers: [{ questionId: ids.Q1, optionIds: [ids.C] }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(ana, 'post', url, {
            answers: [
              { questionId: ids.Q1, optionIds: [ids.A] },
              { questionId: ids.Q1, optionIds: [ids.B] },
            ],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(ana, 'post', url, {
            answers: [{ questionId: ids.Q1, optionIds: [ids.A, ids.A] }],
          })
        ).status,
      ).toBe(400);
      expect(
        (await call(ana, 'post', url, { answers: [], passed: true, score: 10 }))
          .status,
      ).toBe(400);
      expect((await call(bo, 'post', url, { answers: [] })).status).toBe(404);
      expect((await call(outsider, 'post', url, { answers: [] })).status).toBe(
        404,
      );
      expect(
        await prisma.trainingQuizAttempt.count({
          where: { assignmentId: anaA },
        }),
      ).toBe(0);
    });

    it('grades exactly: a half-right multiple-choice earns nothing, and the first attempt fails at 50 %', async () => {
      const res = await attempt(ana, anaA, { Q1: ['B'], Q2: ['C'], Q3: ['F'] });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        attemptNo: 1,
        score: 5,
        maxScore: 10,
        percent: 50,
        passed: false,
        attemptsLeft: 1,
      });
      expect(res.body.results).toEqual([
        { questionId: ids.Q1, correct: false },
        { questionId: ids.Q2, correct: false },
        { questionId: ids.Q3, correct: true },
      ]);
      expect(JSON.stringify(res.body)).not.toContain('isCorrect');
      // Still blocked.
      expect((await act(ana, anaA, 'submit')).status).toBe(409);
    });

    it('a perfect second attempt passes; no further attempt is allowed; the assignment then completes', async () => {
      const res = await attempt(ana, anaA, {
        Q1: ['A'],
        Q2: ['C', 'D'],
        Q3: ['F'],
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        attemptNo: 2,
        score: 10,
        percent: 100,
        passed: true,
        attemptsLeft: 0,
      });
      const again = await attempt(ana, anaA, {
        Q1: ['A'],
        Q2: ['C', 'D'],
        Q3: ['F'],
      });
      expect(again.status).toBe(409);
      expect(code(again.body)).toBe('TRAINING_QUIZ_ALREADY_PASSED');
      const view = await call(ana, 'get', `/training/assignments/${anaA}/quiz`);
      expect(view.body.quiz).toMatchObject({
        attemptsUsed: 2,
        passed: true,
        bestPercent: 100,
      });
      const done = await act(ana, anaA, 'submit');
      expect(done.status).toBe(201);
      expect(done.body.status).toBe('COMPLETED');
      // A finished assignment takes no more attempts.
      expect((await attempt(ana, anaA, { Q1: ['A'] })).status).toBe(409);
    });

    it('exactly the pass mark passes (7 of 10 at 70 %)', async () => {
      const res = await attempt(bo, boA, { Q1: ['A'], Q2: ['E'], Q3: ['F'] });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        score: 7,
        maxScore: 10,
        percent: 70,
        passed: true,
      });
    });

    it('attempts run out after the allowed number of failures', async () => {
      expect((await attempt(cy, cyA, { Q1: ['B'] })).status).toBe(201);
      const second = await attempt(cy, cyA, { Q1: ['B'] });
      expect(second.status).toBe(201);
      expect(second.body).toMatchObject({
        attemptNo: 2,
        score: 0,
        passed: false,
        attemptsLeft: 0,
      });
      const third = await attempt(cy, cyA, {
        Q1: ['A'],
        Q2: ['C', 'D'],
        Q3: ['F'],
      });
      expect(third.status).toBe(409);
      expect(code(third.body)).toBe('TRAINING_QUIZ_ATTEMPTS_EXHAUSTED');
      expect(
        await prisma.trainingQuizAttempt.count({
          where: { assignmentId: cyA },
        }),
      ).toBe(2);
    });

    it('two simultaneous attempts on the last slot record exactly one', async () => {
      const res = await assign(mia, [emp.dee]);
      deeA = res.body.results[0].assignmentId;
      const bad = { Q1: ['B'] };
      const [x, y, z] = await Promise.all([
        attempt(dee, deeA, bad),
        attempt(dee, deeA, bad),
        attempt(dee, deeA, bad),
      ]);
      const statuses = [x.status, y.status, z.status].sort();
      const stored = await prisma.trainingQuizAttempt.count({
        where: { assignmentId: deeA },
      });
      expect(stored).toBeLessThanOrEqual(2);
      expect(statuses.filter((s) => s === 201).length).toBe(stored);
      const nos = (
        await prisma.trainingQuizAttempt.findMany({
          where: { assignmentId: deeA },
          select: { attemptNo: true },
        })
      )
        .map((a) => a.attemptNo)
        .sort();
      expect(nos).toEqual(stored === 2 ? [1, 2] : [1]);
    });
  });

  describe('history', () => {
    it('the employee and an assigner in reach read the attempts; others get 404; no answer key', async () => {
      const own = await call(
        ana,
        'get',
        `/training/assignments/${anaA}/quiz/attempts`,
      );
      expect(own.status).toBe(200);
      expect(
        own.body.items.map(
          (a: { attemptNo: number; passed: boolean; percent: number }) => [
            a.attemptNo,
            a.passed,
            a.percent,
          ],
        ),
      ).toEqual([
        [1, false, 50],
        [2, true, 100],
      ]);
      expect(JSON.stringify(own.body)).not.toContain('isCorrect');
      expect(JSON.stringify(own.body)).not.toContain('optionIds');
      expect(
        (await call(mia, 'get', `/training/assignments/${anaA}/quiz/attempts`))
          .status,
      ).toBe(200);
      expect(
        (await call(lim, 'get', `/training/assignments/${anaA}/quiz/attempts`))
          .status,
      ).toBe(404);
      expect(
        (await call(bo, 'get', `/training/assignments/${anaA}/quiz/attempts`))
          .status,
      ).toBe(404);
      expect(
        (
          await call(
            outsider,
            'get',
            `/training/assignments/${anaA}/quiz/attempts`,
          )
        ).status,
      ).toBe(404);
    });

    it('records an audit row for every attempt without the chosen answers', async () => {
      const rows = await prisma.auditLog.findMany({
        where: { tenantId, action: 'TRAINING_QUIZ_ATTEMPTED' },
        select: { afterSnapshot: true },
      });
      expect(rows.length).toBeGreaterThanOrEqual(5);
      expect(JSON.stringify(rows)).not.toContain(ids.A);
      expect(JSON.stringify(rows)).toContain('"score":5');
    });
  });

  describe('freezing, archiving and the gate', () => {
    it('an attempted quiz is frozen; archiving lifts the gate for new takers; restoring brings it back', async () => {
      const url = `/training/quizzes/by-course/${courseId}`;
      const frozen = await call(hana, 'put', url, QUIZ);
      expect(frozen.status).toBe(409);
      expect(code(frozen.body)).toBe('TRAINING_QUIZ_HAS_ATTEMPTS');
      expect(
        (await call(hana, 'get', url)).body.quiz.attemptCount,
      ).toBeGreaterThanOrEqual(5);
      expect(
        (await call(mia, 'post', `/training/quizzes/${quizId}/archive`)).status,
      ).toBe(403);
      expect(
        (await call(outsider, 'post', `/training/quizzes/${quizId}/archive`))
          .status,
      ).toBe(404);
      const arch = await call(
        hana,
        'post',
        `/training/quizzes/${quizId}/archive`,
      );
      expect(arch.status).toBe(201);
      expect(arch.body.quiz.isArchived).toBe(true);
      // Archived: nothing to take, and submit is no longer gated.
      expect(
        (await call(cy, 'get', `/training/assignments/${cyA}/quiz`)).body,
      ).toEqual({ quiz: null });
      await finishContent(cy, cyA);
      const done = await act(cy, cyA, 'submit');
      expect(done.status).toBe(201);
      expect(done.body.status).toBe('COMPLETED');
      const rest = await call(
        hana,
        'post',
        `/training/quizzes/${quizId}/restore`,
      );
      expect(rest.body.quiz.isArchived).toBe(false);
      // The history of the archived period is intact.
      expect(
        (await call(cy, 'get', `/training/assignments/${cyA}/quiz/attempts`))
          .body.items,
      ).toHaveLength(2);
    });
  });
});
