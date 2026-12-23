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
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-13.S8: surveys and pulse checks with anonymity thresholds. Real database, real guards,
 * real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: read, respond, manage, results), mgr (a manager: read and
 * respond only), e1..e3 (Support), e4..e6 (Finance), e7 (Ops), outsider (another tenant's HR). The
 * tenant minimum is set to its floor of 3 so a handful of people exercise every threshold rule.
 */
describeWithDatabase()('Surveys (e2e)', () => {
  jest.setTimeout(900_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let notifications: NotificationsService;
  let tenantId: string;
  let otherTenantId: string;
  let hana: HttpActor;
  let mgr: HttpActor;
  let outsider: HttpActor;
  const people: HttpActor[] = [];
  let supportId: string;
  let financeId: string;
  let opsId: string;
  let otherDeptId: string;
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
    forTenant: string,
    keys: string[],
    grants: Partial<Record<SecurityPrivilege, SecurityAccessLevel>>,
    employee: object = {},
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys,
      level: S.SELF,
      privileges: [P.READ],
      employee,
    });
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: Object.entries(grants).map(([privilege, accessLevel]) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey: ENTITY_KEYS.SURVEYS,
        privilege: privilege as SecurityPrivilege,
        accessLevel,
      })),
    });
    return made.actor;
  };

  type Sv = {
    id: string;
    status: string;
    questions: any[];
    [key: string]: any;
  };
  const QUESTIONS = [
    { prompt: 'How satisfied are you?', type: 'SCALE', required: true },
    {
      prompt: 'Which benefit matters most?',
      type: 'CHOICE',
      options: ['Pay', 'Time off'],
    },
    { prompt: 'Anything to add?', type: 'TEXT' },
  ];
  const fields = (extra: object = {}) => ({
    title: `Survey ${randomUUID().slice(0, 6)}`,
    kind: 'SURVEY',
    anonymity: 'ANONYMOUS',
    audiences: [{ type: 'ALL' }],
    questions: QUESTIONS,
    ...extra,
  });
  const draft = async (extra: object = {}) =>
    (await call(hana, 'post', '/surveys', fields(extra))).body as Sv;
  const opened = async (extra: object = {}) => {
    const s = await draft(extra);
    const res = await call(hana, 'post', `/surveys/${s.id}/open`, {});
    expect(res.status).toBe(201);
    return res.body as Sv;
  };
  const answer = (
    s: Sv,
    scale: number,
    extra: Record<string, unknown> = {},
  ) => ({
    answers: [
      { questionId: s.questions[0].id, value: scale },
      ...Object.entries(extra).map(([i, value]) => ({
        questionId: s.questions[Number(i)].id,
        value,
      })),
    ],
  });
  const respond = (actor: HttpActor, s: Sv, body: object) =>
    call(actor, 'post', `/surveys/${s.id}/respond`, body);
  const setMinimum = async (n: number) => {
    const res = await call(hana, 'put', '/surveys/settings', {
      minRespondents: n,
    });
    expect(res.status).toBe(200);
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
    notifications = app.get(NotificationsService);
    fixtures = new DbFixtures(prisma, 'sv');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('sv');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    const dept = async (name: string) =>
      (
        await prisma.department.create({
          data: { tenantId, name: `${name} ${suffix}` },
          select: { id: true },
        })
      ).id;
    supportId = await dept('Support');
    financeId = await dept('Finance');
    opsId = await dept('Ops');
    hana = await mk(
      'hana',
      unit,
      tenantId,
      ['surveys.read', 'surveys.respond', 'surveys.manage', 'surveys.results'],
      {
        [P.READ]: S.ORGANIZATION,
        [P.CREATE]: S.ORGANIZATION,
        [P.MANAGE]: S.ORGANIZATION,
        [P.EXPORT]: S.ORGANIZATION,
      },
    );
    mgr = await mk('mgr', unit, tenantId, ['surveys.read', 'surveys.respond'], {
      [P.READ]: S.SELF,
      [P.CREATE]: S.SELF,
    });
    const homes = [
      supportId,
      supportId,
      supportId,
      financeId,
      financeId,
      financeId,
      opsId,
    ];
    for (const [i, departmentId] of homes.entries()) {
      people.push(
        await mk(
          `p${i + 1}`,
          unit,
          tenantId,
          ['surveys.read', 'surveys.respond'],
          { [P.READ]: S.SELF, [P.CREATE]: S.SELF },
          { departmentId },
        ),
      );
    }
    const other = await fixtures.createTenant('svx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    otherDeptId = (
      await prisma.department.create({
        data: { tenantId: other.id, name: `Theirs ${suffix}` },
        select: { id: true },
      })
    ).id;
    outsider = await mk(
      'outsider',
      unitX,
      other.id,
      ['surveys.read', 'surveys.respond', 'surveys.manage', 'surveys.results'],
      {
        [P.READ]: S.ORGANIZATION,
        [P.CREATE]: S.ORGANIZATION,
        [P.MANAGE]: S.ORGANIZATION,
        [P.EXPORT]: S.ORGANIZATION,
      },
    );
    await setMinimum(3);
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
      await attempt('responses', () =>
        prisma.surveyResponse.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('participations', () =>
        prisma.surveyParticipation.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('surveys', () =>
        prisma.survey.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('settings', () =>
        prisma.surveySettings.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('departments', () =>
        prisma.department.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    if (failures.length) {
      throw new Error(`Cleanup failed:\n${failures.join('\n')}`);
    }
  });

  it('1. drafts a survey for HR only, and refuses employees and managers', async () => {
    const res = await call(hana, 'post', '/surveys', fields());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'DRAFT',
      anonymity: 'ANONYMOUS',
    });
    expect(res.body.questions).toHaveLength(3);
    for (const actor of [people[0], mgr]) {
      expect((await call(actor, 'post', '/surveys', fields())).status).toBe(
        403,
      );
      expect((await call(actor, 'get', '/surveys/manage')).status).toBe(403);
      expect((await call(actor, 'get', '/surveys/settings')).status).toBe(403);
    }
    expect((await call(null, 'get', '/surveys/mine')).status).toBe(401);
  });

  it('2. makes the author choose anonymity and validates questions, audience and the body', async () => {
    const { anonymity: _omit, ...withoutMode } = fields();
    expect((await call(hana, 'post', '/surveys', withoutMode)).status).toBe(
      400,
    );
    expect(
      (await call(hana, 'post', '/surveys', fields({ tenantId }))).status,
    ).toBe(400);
    const six = Array.from({ length: 6 }, () => QUESTIONS[2]);
    const pulse = await call(
      hana,
      'post',
      '/surveys',
      fields({ kind: 'PULSE', questions: six }),
    );
    expect(code(pulse.body)).toBe('SURVEY_QUESTIONS_INVALID');
    const oneOption = await call(
      hana,
      'post',
      '/surveys',
      fields({
        questions: [{ prompt: 'Pick', type: 'CHOICE', options: ['a'] }],
      }),
    );
    expect(code(oneOption.body)).toBe('SURVEY_QUESTIONS_INVALID');
    const foreign = await call(
      hana,
      'post',
      '/surveys',
      fields({ audiences: [{ type: 'DEPARTMENT', targetId: otherDeptId }] }),
    );
    expect(code(foreign.body)).toBe('SURVEY_AUDIENCE_TARGET_INVALID');
    expect(
      (await call(hana, 'post', '/surveys', fields({ questions: [] }))).status,
    ).toBe(400);
  });

  it('3. keeps a draft invisible and refuses answers to it', async () => {
    const s = await draft();
    const mine = await call(people[0], 'get', '/surveys/mine');
    expect((mine.body.items as Sv[]).map((i) => i.id)).not.toContain(s.id);
    expect((await call(people[0], 'get', `/surveys/${s.id}`)).status).toBe(404);
    const res = await respond(people[0], s, answer(s, 3));
    expect(res.status).toBe(404);
    expect(code(res.body)).toBe('SURVEY_NOT_FOUND');
  });

  it('4. opening freezes it, notifies the audience once, and cannot be done twice', async () => {
    const emit = jest.spyOn(notifications, 'emit');
    const s = await draft({
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    const edit = await call(hana, 'patch', `/surveys/${s.id}`, {
      title: 'Edited while draft',
    });
    expect(edit.status).toBe(200);
    const [one, two] = await Promise.all([
      call(hana, 'post', `/surveys/${s.id}/open`, {}),
      call(hana, 'post', `/surveys/${s.id}/open`, {}),
    ]);
    expect([one.status, two.status].sort()).toEqual([201, 409]);
    const calls = emit.mock.calls.filter((c) => c[0].relatedEntityId === s.id);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toMatchObject({ eventKey: 'survey.opened', tenantId });
    expect(
      [...(calls[0][0].metadata?.recipientUserIds as string[])].sort(),
    ).toEqual([people[0].id, people[1].id, people[2].id].sort());
    emit.mockRestore();
    const frozen = await call(hana, 'patch', `/surveys/${s.id}`, {
      title: 'No',
    });
    expect(frozen.status).toBe(409);
    expect(code(frozen.body)).toBe('SURVEY_STATE_CONFLICT');
  });

  it('5. only the invited can see and answer it, once, with answers checked against its questions', async () => {
    const s = await opened({
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    expect((await call(people[3], 'get', `/surveys/${s.id}`)).status).toBe(404);
    expect((await respond(people[3], s, answer(s, 3))).status).toBe(404);
    expect((await call(outsider, 'get', `/surveys/${s.id}`)).status).toBe(404);
    for (const bad of [0, 6, 2.5, '3']) {
      const res = await respond(people[0], s, answer(s, bad as number));
      expect(code(res.body)).toBe('SURVEY_ANSWERS_INVALID');
    }
    const missing = await respond(people[0], s, {
      answers: [{ questionId: s.questions[2].id, value: 'only text' }],
    });
    expect(code(missing.body)).toBe('SURVEY_ANSWERS_INVALID');
    const notAChoice = await respond(people[0], s, answer(s, 3, { 1: 'Cake' }));
    expect(code(notAChoice.body)).toBe('SURVEY_ANSWERS_INVALID');
    const unknown = await respond(people[0], s, {
      answers: [{ questionId: randomUUID(), value: 3 }],
    });
    expect(code(unknown.body)).toBe('SURVEY_ANSWERS_INVALID');
    const smuggled = await respond(people[0], s, {
      ...answer(s, 3),
      userId: people[1].id,
    });
    expect(smuggled.status).toBe(400);
    expect(
      await prisma.surveyParticipation.count({ where: { surveyId: s.id } }),
    ).toBe(0);
    const ok = await respond(people[0], s, answer(s, 4, { 1: 'Pay' }));
    expect(ok.status).toBe(201);
    const again = await respond(people[0], s, answer(s, 5));
    expect(again.status).toBe(409);
    expect(code(again.body)).toBe('SURVEY_ALREADY_RESPONDED');
    const races = await Promise.all([
      respond(people[1], s, answer(s, 2)),
      respond(people[1], s, answer(s, 2)),
    ]);
    expect(races.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(
      await prisma.surveyResponse.count({ where: { surveyId: s.id } }),
    ).toBe(2);
  });

  it('6. an anonymous answer set holds no identity and nothing that links it to the participation', async () => {
    const s = await opened();
    await respond(people[0], s, answer(s, 4, { 2: 'Great place' }));
    const rows = await prisma.surveyResponse.findMany({
      where: { surveyId: s.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].respondentUserId).toBeNull();
    const columns = (
      await prisma.$queryRaw<
        Array<{ table_name: string; column_name: string }>
      >`
        select table_name, column_name from information_schema.columns
        where table_name in ('SurveyResponse', 'SurveyParticipation')`
    ).map((c) => `${c.table_name}.${c.column_name}`);
    expect(columns.sort()).toEqual(
      [
        'SurveyResponse.id',
        'SurveyResponse.tenantId',
        'SurveyResponse.surveyId',
        'SurveyResponse.respondentUserId',
        'SurveyResponse.departmentId',
        'SurveyResponse.answers',
        'SurveyParticipation.id',
        'SurveyParticipation.tenantId',
        'SurveyParticipation.surveyId',
        'SurveyParticipation.userId',
        'SurveyParticipation.participatedOn',
      ].sort(),
    );
    const audit = await prisma.auditLog.findMany({
      where: { entityId: s.id, action: 'SURVEY_RESPONDED' },
    });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0])).not.toContain('Great place');
    expect(JSON.stringify(audit[0])).not.toContain(rows[0].id);
    expect((await call(hana, 'get', `/surveys/${s.id}/responses`)).status).toBe(
      404,
    );
    const view = await call(people[0], 'get', `/surveys/${s.id}`);
    expect(view.body.responded).toBe(true);
    expect(view.body.myAnswers).toBeNull();
    expect(view.body.statement).toMatch(/^Anonymous\./);
  });

  it('7. a confidential survey keeps the answers with their owner, who alone reads them back', async () => {
    const s = await opened({ anonymity: 'CONFIDENTIAL' });
    await respond(people[0], s, answer(s, 5, { 2: 'Mine' }));
    const row = await prisma.surveyResponse.findFirstOrThrow({
      where: { surveyId: s.id },
    });
    expect(row.respondentUserId).toBe(people[0].id);
    const mine = await call(people[0], 'get', `/surveys/${s.id}`);
    expect(mine.body.myAnswers).toMatchObject({ [s.questions[0].id]: 5 });
    expect(mine.body.statement).toMatch(/^Confidential, not anonymous/);
    const other = await call(people[1], 'get', `/surveys/${s.id}`);
    expect(other.body.myAnswers).toBeNull();
    expect(
      JSON.stringify((await call(hana, 'get', `/surveys/manage/${s.id}`)).body),
    ).not.toContain('Mine');
  });

  it('8. results are released only after closing, and never to someone without the results right', async () => {
    const s = await opened();
    for (const [i, p] of people.slice(0, 3).entries()) {
      await respond(p, s, answer(s, 3 + (i % 2)));
    }
    const early = await call(hana, 'get', `/surveys/${s.id}/results`);
    expect(early.status).toBe(409);
    expect(code(early.body)).toBe('SURVEY_STATE_CONFLICT');
    for (const actor of [mgr, people[0]]) {
      expect(
        (await call(actor, 'get', `/surveys/${s.id}/results`)).status,
      ).toBe(403);
    }
    expect(
      (await call(outsider, 'get', `/surveys/${s.id}/results`)).status,
    ).toBe(404);
    const closed = await call(hana, 'post', `/surveys/${s.id}/close`, {});
    expect(closed.body.status).toBe('CLOSED');
    const results = await call(hana, 'get', `/surveys/${s.id}/results`);
    expect(results.status).toBe(200);
    expect(results.body).toMatchObject({
      released: true,
      respondents: 3,
      threshold: 3,
    });
    const reopen = await call(hana, 'post', `/surveys/${s.id}/open`, {});
    expect(reopen.status).toBe(409);
    expect((await respond(people[5], s, answer(s, 3))).status).toBe(404);
    expect(
      (await call(hana, 'post', `/surveys/${s.id}/close`, {})).status,
    ).toBe(409);
  });

  it('9. below the minimum nothing is shown: no answers, no number of respondents', async () => {
    await setMinimum(5);
    const s = await opened();
    for (const p of people.slice(0, 4))
      await respond(p, s, answer(s, 5, { 2: 'secret' }));
    await call(hana, 'post', `/surveys/${s.id}/close`, {});
    const results = await call(hana, 'get', `/surveys/${s.id}/results`);
    expect(results.body).toMatchObject({
      released: false,
      respondents: null,
      questions: [],
      threshold: 5,
    });
    expect(JSON.stringify(results.body)).not.toContain('secret');
    const detail = await call(hana, 'get', `/surveys/manage/${s.id}`);
    expect(detail.body).toMatchObject({
      participated: null,
      belowThreshold: true,
    });
    await setMinimum(3);
  });

  it('10. a question answered by too few is suppressed and free text carries no identity', async () => {
    const s = await opened();
    for (const [i, p] of people.slice(0, 4).entries()) {
      await respond(
        p,
        s,
        answer(s, 4, {
          ...(i < 2 ? { 1: 'Pay' } : {}),
          2: `comment ${i}`,
        }),
      );
    }
    await call(hana, 'post', `/surveys/${s.id}/close`, {});
    const { body } = await call(hana, 'get', `/surveys/${s.id}/results`);
    const [scale, choice, text] = body.questions;
    expect(scale).toMatchObject({ suppressed: false, n: 4 });
    expect(scale.stats).toMatchObject({ n: 4, mean: 4 });
    expect(choice).toMatchObject({ suppressed: true, n: null });
    expect(choice.stats).toBeUndefined();
    expect(text.texts.sort()).toEqual([
      'comment 0',
      'comment 1',
      'comment 2',
      'comment 3',
    ]);
    const raw = JSON.stringify(body);
    for (const p of people) expect(raw).not.toContain(p.id);
  });

  it('11. a department cut hides small groups and the group a subtraction would reveal', async () => {
    const s = await opened({ collectDepartment: true });
    // Support 3, Finance 3, Ops 1: Ops alone is below 3, and with Ops hidden the remainder is 1, so a
    // shown group is folded into it as well.
    for (const [i, p] of people.entries())
      await respond(p, s, answer(s, i < 3 ? 5 : 1));
    await call(hana, 'post', `/surveys/${s.id}/close`, {});
    const { body } = await call(hana, 'get', `/surveys/${s.id}/results`);
    const scale = body.questions[0];
    expect(scale.n).toBe(7);
    expect(scale.groups).toHaveLength(1);
    expect(scale.otherGroups.n).toBe(4);
    expect(scale.groups[0].stats.n + scale.otherGroups.n).toBe(7);
    expect(scale.groupsSuppressed).toBe(true);
    expect(JSON.stringify(scale)).not.toContain('Ops');
    const stored = await prisma.surveyResponse.findMany({
      where: { surveyId: s.id },
      select: { departmentId: true },
    });
    expect(stored.map((r) => r.departmentId).sort()).toEqual(
      [
        supportId,
        supportId,
        supportId,
        financeId,
        financeId,
        financeId,
        opsId,
      ].sort(),
    );
  });

  it('12. no department is stored or cut unless the survey asks for it', async () => {
    const s = await opened();
    for (const p of people.slice(0, 3)) await respond(p, s, answer(s, 2));
    const stored = await prisma.surveyResponse.findMany({
      where: { surveyId: s.id },
      select: { departmentId: true },
    });
    expect(stored.every((r) => r.departmentId === null)).toBe(true);
    await call(hana, 'post', `/surveys/${s.id}/close`, {});
    const { body } = await call(hana, 'get', `/surveys/${s.id}/results`);
    expect(body.questions[0].groups).toBeUndefined();
  });

  it('13. the minimum is the tenant setting, can never be lowered below 3, and never lowers an open survey', async () => {
    expect(
      (await call(hana, 'put', '/surveys/settings', { minRespondents: 2 }))
        .status,
    ).toBe(400);
    expect(
      (await call(hana, 'put', '/surveys/settings', { minRespondents: 51 }))
        .status,
    ).toBe(400);
    expect(
      (await call(people[0], 'put', '/surveys/settings', { minRespondents: 3 }))
        .status,
    ).toBe(403);
    await setMinimum(6);
    const s = await opened();
    await setMinimum(3);
    const detail = await call(hana, 'get', `/surveys/manage/${s.id}`);
    expect(detail.body.threshold).toBe(6);
    await setMinimum(8);
    expect(
      (await call(hana, 'get', `/surveys/manage/${s.id}`)).body.threshold,
    ).toBe(8);
    await setMinimum(3);
    const audit = await prisma.auditLog.count({
      where: {
        entityType: 'SurveySettings',
        entityId: tenantId,
        action: 'SURVEY_SETTINGS_CHANGED',
      },
    });
    expect(audit).toBeGreaterThanOrEqual(5);
  });

  it('14. reminds only the people who have not taken part, at most once a day, and tells HR a count', async () => {
    const emit = jest.spyOn(notifications, 'emit');
    const s = await opened({
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    await respond(people[0], s, answer(s, 3));
    const first = await call(hana, 'post', `/surveys/${s.id}/remind`, {});
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ id: s.id, reminded: 2 });
    const reminders = emit.mock.calls.filter(
      (c) =>
        c[0].relatedEntityId === s.id && c[0].eventKey === 'survey.reminder',
    );
    expect(reminders).toHaveLength(1);
    expect(
      [...(reminders[0][0].metadata?.recipientUserIds as string[])].sort(),
    ).toEqual([people[1].id, people[2].id].sort());
    const second = await call(hana, 'post', `/surveys/${s.id}/remind`, {});
    expect(second.status).toBe(429);
    expect(code(second.body)).toBe('SURVEY_REMINDER_TOO_SOON');
    await prisma.survey.update({
      where: { id: s.id },
      data: { lastRemindedAt: new Date(Date.now() - 25 * 3600 * 1000) },
    });
    expect(
      (await call(hana, 'post', `/surveys/${s.id}/remind`, {})).status,
    ).toBe(201);
    expect(
      (await call(people[0], 'post', `/surveys/${s.id}/remind`, {})).status,
    ).toBe(403);
    await call(hana, 'post', `/surveys/${s.id}/close`, {});
    expect(
      (await call(hana, 'post', `/surveys/${s.id}/remind`, {})).status,
    ).toBe(409);
    emit.mockRestore();
  });

  it('15. another tenant sees and changes nothing', async () => {
    const s = await opened();
    await respond(people[0], s, answer(s, 3));
    expect(
      (await call(outsider, 'get', `/surveys/manage/${s.id}`)).status,
    ).toBe(404);
    expect(
      (await call(outsider, 'patch', `/surveys/${s.id}`, { title: 'Hijack' }))
        .status,
    ).toBe(404);
    expect(
      (await call(outsider, 'post', `/surveys/${s.id}/close`, {})).status,
    ).toBe(404);
    expect(
      (await call(outsider, 'post', `/surveys/${s.id}/remind`, {})).status,
    ).toBe(404);
    expect(
      (await call(outsider, 'get', `/surveys/${s.id}/results`)).status,
    ).toBe(404);
    expect((await respond(outsider, s, answer(s, 3))).status).toBe(404);
    const list = await call(outsider, 'get', '/surveys/manage');
    expect((list.body.items as Sv[]).map((i) => i.id)).not.toContain(s.id);
  });

  it('16. audits every write without recording anyone\u2019s answers', async () => {
    const s = await opened();
    await respond(people[0], s, answer(s, 3, { 2: 'private words' }));
    await call(hana, 'post', `/surveys/${s.id}/remind`, {});
    await call(hana, 'post', `/surveys/${s.id}/close`, {});
    const logs = await prisma.auditLog.findMany({
      where: { entityId: s.id },
      select: { action: true, afterSnapshot: true, beforeSnapshot: true },
    });
    expect(logs.map((l) => l.action).sort()).toEqual(
      [
        'SURVEY_CLOSED',
        'SURVEY_CREATED',
        'SURVEY_OPENED',
        'SURVEY_REMINDED',
        'SURVEY_RESPONDED',
      ].sort(),
    );
    expect(JSON.stringify(logs)).not.toContain('private words');
  });
});
