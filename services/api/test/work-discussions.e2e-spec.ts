/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- supertest response bodies are untyped JSON */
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
 * DP-MASTER WP-28.S4: threads and child questions on decisions and meetings,
 * against a real database, real guard, real HTTP. What is proved: a thread is
 * exactly as visible as the record it hangs on (404 otherwise, on every route),
 * replies keep their integrity and depth bound, an answer only follows a
 * question, a message is corrected by its author alone with the old text kept in
 * the audit trail and never deleted, a question is resolved exactly once under
 * contention, and a superseded decision keeps a readable thread.
 */
describeWithDatabase()('Decision and meeting discussions (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let ana: HttpActor; // SELF, unit A: owns the decision
  let bo: HttpActor; // SELF, unit A: attends the meeting
  let cy: HttpActor; // SELF, unit B: outside everything
  let maya: HttpActor; // BUSINESS_UNIT, unit A: manager of ana and bo
  let outsider: HttpActor; // another tenant
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);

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
  const keys = ['work-items.read', 'work-items.write'];
  const rw = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];
  const future = () => new Date(Date.now() + 86_400_000).toISOString();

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
    fixtures = new DbFixtures(prisma, 'wdis');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wdis');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unitA = await fixtures.createBusinessUnit(tenantId, org);
    const unitB = await fixtures.createBusinessUnit(tenantId, org, 'other');
    const mk = async (
      label: string,
      unit: string,
      level: SecurityAccessLevel,
    ) => {
      const made = await scopedActor(prisma, actors, {
        tenantId,
        unit,
        label,
        suffix,
        keys,
        level,
        privileges: rw,
      });
      emp[label] = made.employeeId;
      return made.actor;
    };
    ana = await mk('ana', unitA, SecurityAccessLevel.SELF);
    bo = await mk('bo', unitA, SecurityAccessLevel.SELF);
    cy = await mk('cy', unitB, SecurityAccessLevel.SELF);
    maya = await mk('maya', unitA, SecurityAccessLevel.BUSINESS_UNIT);
    const other = await fixtures.createTenant('wdisx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    const made = await scopedActor(prisma, actors, {
      tenantId: other.id,
      unit: unitX,
      label: 'outsider',
      suffix,
      keys,
      level: SecurityAccessLevel.TENANT,
      privileges: rw,
    });
    outsider = made.actor;
  });

  afterAll(async () => {
    try {
      for (const id of [tenantId, otherTenantId]) {
        // Replies point at their parent with Restrict: children go first.
        let left = await prisma.workDiscussionMessage.count({
          where: { tenantId: id },
        });
        while (left > 0) {
          const leaves = await prisma.workDiscussionMessage.findMany({
            where: { tenantId: id, replies: { none: {} } },
            select: { id: true },
          });
          if (!leaves.length) break;
          await prisma.workDiscussionMessage.deleteMany({
            where: { id: { in: leaves.map((l) => l.id) } },
          });
          left = await prisma.workDiscussionMessage.count({
            where: { tenantId: id },
          });
        }
        await prisma.decisionAction.deleteMany({ where: { tenantId: id } });
        await prisma.workDecision.deleteMany({ where: { tenantId: id } });
        await prisma.meetingRecord.deleteMany({ where: { tenantId: id } });
        await prisma.workItem.deleteMany({ where: { tenantId: id } });
      }
      await prisma.employee.deleteMany({
        where: { tenantId: { in: [tenantId, otherTenantId] } },
      });
      await actors.cleanup();
      await fixtures.cleanup();
    } finally {
      await app.close();
    }
  });

  const meeting = async (
    by: HttpActor,
    body: Record<string, unknown> = {},
  ): Promise<string> => {
    const made = await call(by, 'post', '/work-meetings', {
      title: 'Discussion sync',
      agenda: 'Roadmap',
      scheduledAt: future(),
      ...body,
    });
    expect(made.status).toBe(201);
    return made.body.id as string;
  };
  const decision = async (
    by: HttpActor,
    body: Record<string, unknown> = {},
  ): Promise<string> => {
    const made = await call(by, 'post', '/work-decisions', {
      title: 'Pick vendor',
      decision: 'Use vendor A',
      ...body,
    });
    expect(made.status).toBe(201);
    return made.body.id as string;
  };
  const say = (
    by: HttpActor,
    subject: Record<string, string>,
    kind: 'COMMENT' | 'QUESTION' | 'ANSWER',
    body: string,
    parentId?: unknown,
  ) =>
    call(by, 'post', '/work-discussions', {
      ...subject,
      kind,
      body,
      ...(parentId ? { parentId } : {}),
    });
  const thread = (by: HttpActor, subject: string) =>
    call(by, 'get', `/work-discussions?${subject}&take=200`);

  it('one thread per decision: ordering, display names, edited flag and the decision summary', async () => {
    const d = await decision(ana);
    const on = { decisionId: d };
    const q = await say(maya, on, 'QUESTION', '  Who pays for it?  ');
    expect(q.status).toBe(201);
    expect(q.body).toMatchObject({
      kind: 'QUESTION',
      body: 'Who pays for it?',
      depth: 1,
      resolved: false,
      edited: false,
    });
    expect(typeof q.body.authorName).toBe('string');
    expect(q.body.authorName.length).toBeGreaterThan(0);
    const a = await say(ana, on, 'ANSWER', 'Finance.', q.body.id);
    expect(a.status).toBe(201);
    expect(a.body.depth).toBe(2);
    const c = await say(ana, on, 'COMMENT', 'Noting the budget line.');
    expect(c.status).toBe(201);

    const read = await thread(ana, `decisionId=${d}`);
    expect(read.status).toBe(200);
    expect(read.body.items.map((m: { id: string }) => m.id)).toEqual([
      q.body.id,
      a.body.id,
      c.body.id,
    ]);
    expect(read.body.total).toBe(3);
    expect(read.body.openQuestions).toBe(1);

    const detail = await call(ana, 'get', `/work-decisions/${d}`);
    expect(detail.body.discussion).toMatchObject({
      messageCount: 3,
      openQuestions: 1,
    });
    const list = await call(ana, 'get', '/work-decisions?take=100');
    const row = list.body.items.find((i: { id: string }) => i.id === d);
    expect(row.openQuestions).toBe(1);

    const resolved = await call(
      ana,
      'post',
      `/work-discussions/${q.body.id}/resolve`,
    );
    expect(resolved.status).toBe(201);
    expect(resolved.body.resolved).toBe(true);
    const after = await call(ana, 'get', '/work-decisions?take=100');
    expect(
      after.body.items.find((i: { id: string }) => i.id === d).openQuestions,
    ).toBe(0);
    // Resolved questions stay visible.
    expect((await thread(ana, `decisionId=${d}`)).body.items).toHaveLength(3);
  });

  it('someone who cannot see the decision gets 404 on every route, in this tenant and across tenants', async () => {
    const d = await decision(ana);
    const q = await say(ana, { decisionId: d }, 'QUESTION', 'Hidden?');
    const id = q.body.id as string;
    for (const stranger of [bo, cy, outsider]) {
      const probes = [
        await thread(stranger, `decisionId=${d}`),
        await say(stranger, { decisionId: d }, 'COMMENT', 'let me in'),
        await call(stranger, 'patch', `/work-discussions/${id}`, {
          body: 'rewritten',
        }),
        await call(stranger, 'post', `/work-discussions/${id}/resolve`),
        await call(stranger, 'post', `/work-discussions/${id}/reopen`),
      ];
      expect(probes.map((p) => p.status)).toEqual([404, 404, 404, 404, 404]);
      expect(JSON.stringify(probes[0].body)).not.toContain('Hidden?');
    }
    const stored = await prisma.workDiscussionMessage.findUniqueOrThrow({
      where: { id },
    });
    expect(stored.body).toBe('Hidden?');
    expect(stored.resolvedAt).toBeNull();
    // An unknown id and a malformed one are not 5xx.
    expect(
      (await call(ana, 'post', `/work-discussions/${randomUUID()}/resolve`))
        .status,
    ).toBe(404);
    expect(
      (await call(ana, 'patch', '/work-discussions/not-a-uuid', { body: 'x' }))
        .status,
    ).toBe(400);
  });

  it('a meeting thread is as visible as the meeting and leaks none of its notes', async () => {
    const m = await meeting(maya, { attendeeEmployeeIds: [emp.ana] });
    await call(maya, 'patch', `/work-meetings/${m}`, {
      notes: 'PRIVATE-NOTES-' + suffix,
    });
    const posted = await say(ana, { meetingId: m }, 'QUESTION', 'Agenda ok?');
    expect(posted.status).toBe(201);
    const seen = await thread(maya, `meetingId=${m}`);
    expect(seen.status).toBe(200);
    expect(seen.body.items).toHaveLength(1);
    expect(JSON.stringify(seen.body)).not.toContain('PRIVATE-NOTES');
    // bo is in unit A but neither attends nor reaches the meeting.
    for (const stranger of [bo, cy, outsider]) {
      const res = await thread(stranger, `meetingId=${m}`);
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain('PRIVATE-NOTES');
      expect(
        (await say(stranger, { meetingId: m }, 'COMMENT', 'hello')).status,
      ).toBe(404);
    }
    // A meeting manager (maya) resolves ana's question.
    const done = await call(
      maya,
      'post',
      `/work-discussions/${posted.body.id}/resolve`,
    );
    expect(done.status).toBe(201);
  });

  it('validates the subject, the body and the parent', async () => {
    const d1 = await decision(ana);
    const d2 = await decision(ana);
    const m = await meeting(ana);
    const root = await say(ana, { decisionId: d1 }, 'COMMENT', 'root');
    const bad = async (body: Record<string, unknown>, status = 400) =>
      expect((await call(ana, 'post', '/work-discussions', body)).status).toBe(
        status,
      );
    await bad({ kind: 'COMMENT', body: 'no subject' });
    await bad({ decisionId: d1, meetingId: m, kind: 'COMMENT', body: 'both' });
    await bad({ decisionId: d1, kind: 'COMMENT', body: '   ' });
    await bad({ decisionId: d1, kind: 'COMMENT', body: 'x'.repeat(4001) });
    await bad({ decisionId: d1, kind: 'SHOUT', body: 'x' });
    await bad({ decisionId: d1, kind: 'COMMENT', body: 'x', tenantId: 'abc' });
    // A reply's parent must be in the same decision, and must exist.
    const cross = await say(
      ana,
      { decisionId: d2 },
      'COMMENT',
      'x',
      root.body.id,
    );
    expect(cross.status).toBe(400);
    expect(cross.body.code).toBe('WORK_DISCUSSION_PARENT_INVALID');
    expect(
      (await say(ana, { decisionId: d1 }, 'COMMENT', 'x', randomUUID())).status,
    ).toBe(400);
    expect(
      (await say(ana, { meetingId: m }, 'COMMENT', 'x', root.body.id)).status,
    ).toBe(400);
    // The longest body is accepted.
    expect(
      (await say(ana, { decisionId: d1 }, 'COMMENT', 'y'.repeat(4000))).status,
    ).toBe(201);
  });

  it('an answer follows a question only, and nesting is bounded', async () => {
    const d = await decision(ana);
    const on = { decisionId: d };
    const comment = await say(ana, on, 'COMMENT', 'plain');
    const orphanAnswer = await say(ana, on, 'ANSWER', 'to nothing');
    expect(orphanAnswer.status).toBe(400);
    expect(orphanAnswer.body.code).toBe(
      'WORK_DISCUSSION_ANSWER_NEEDS_QUESTION',
    );
    const underComment = await say(ana, on, 'ANSWER', 'x', comment.body.id);
    expect(underComment.status).toBe(400);
    expect(underComment.body.code).toBe(
      'WORK_DISCUSSION_ANSWER_NEEDS_QUESTION',
    );
    const q = await say(ana, on, 'QUESTION', 'q');
    expect((await say(ana, on, 'ANSWER', 'ok', q.body.id)).status).toBe(201);

    // Depth 1..6 is allowed, the seventh level is refused.
    let parent = (await say(ana, on, 'COMMENT', 'level 1')).body.id as string;
    for (let level = 2; level <= 6; level += 1) {
      const next = await say(ana, on, 'COMMENT', `level ${level}`, parent);
      expect(next.status).toBe(201);
      expect(next.body.depth).toBe(level);
      parent = next.body.id;
    }
    const tooDeep = await say(ana, on, 'COMMENT', 'level 7', parent);
    expect(tooDeep.status).toBe(400);
    expect(tooDeep.body.code).toBe('WORK_DISCUSSION_TOO_DEEP');
  });

  it('a message is corrected by its author alone, keeps the old text in the audit and cannot be deleted', async () => {
    const d = await decision(ana);
    const m = await say(ana, { decisionId: d }, 'COMMENT', 'first wording');
    const id = m.body.id as string;
    // maya sees the thread and manages the decision, but it is not hers to rewrite.
    const refused = await call(maya, 'patch', `/work-discussions/${id}`, {
      body: 'forged',
    });
    expect(refused.status).toBe(403);
    expect(
      (await prisma.workDiscussionMessage.findUniqueOrThrow({ where: { id } }))
        .body,
    ).toBe('first wording');
    for (const bad of [{}, { body: '  ' }, { body: 'x', kind: 'QUESTION' }]) {
      expect(
        (await call(ana, 'patch', `/work-discussions/${id}`, bad)).status,
      ).toBe(400);
    }

    const edited = await call(ana, 'patch', `/work-discussions/${id}`, {
      body: 'second wording',
    });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({
      body: 'second wording',
      edited: true,
      kind: 'COMMENT',
    });
    // The last of two concurrent edits by the author wins, both are audited.
    await Promise.all([
      call(ana, 'patch', `/work-discussions/${id}`, { body: 'race one' }),
      call(ana, 'patch', `/work-discussions/${id}`, { body: 'race two' }),
    ]);
    const final = (
      await prisma.workDiscussionMessage.findUniqueOrThrow({ where: { id } })
    ).body;
    expect(['race one', 'race two']).toContain(final);
    const audits = await prisma.auditLog.findMany({
      where: {
        tenantId,
        entityId: id,
        action: 'WORK_DISCUSSION_MESSAGE_EDITED',
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits).toHaveLength(3);
    expect(audits[0].beforeSnapshot).toEqual({ body: 'first wording' });
    expect(audits[0].afterSnapshot).toMatchObject({ body: 'second wording' });

    for (const route of [`/work-discussions/${id}`, '/work-discussions']) {
      const res = await call(ana, 'delete', route);
      expect([404, 405]).toContain(res.status);
    }
    expect(await prisma.workDiscussionMessage.count({ where: { id } })).toBe(1);
  });

  it('resolve and reopen: who may, and exactly one winner under contention', async () => {
    // bo attends the meeting the decision was taken in, so bo can see it but does
    // not own it and has no reach over its owner.
    const m = await meeting(maya, {
      attendeeEmployeeIds: [emp.ana, emp.bo],
    });
    const d = await decision(maya, { meetingId: m, ownerEmployeeId: emp.ana });
    const on = { decisionId: d };
    const seesIt = await thread(bo, `decisionId=${d}`);
    expect(seesIt.status).toBe(200);

    const q = await say(maya, on, 'QUESTION', 'Is the date firm?');
    const id = q.body.id as string;
    // bo is neither the asker nor the owner nor a manager.
    const nope = await call(bo, 'post', `/work-discussions/${id}/resolve`);
    expect(nope.status).toBe(403);
    expect(nope.body.code).toBe('WORK_DISCUSSION_FORBIDDEN');
    // A comment is not a question.
    const comment = await say(maya, on, 'COMMENT', 'fyi');
    expect(
      (await call(maya, 'post', `/work-discussions/${comment.body.id}/resolve`))
        .status,
    ).toBe(400);
    // bo answers; the answer can close the question it answers.
    const answer = await say(bo, on, 'ANSWER', 'Yes, firm.', id);
    expect(answer.status).toBe(201);
    const byAnswer = await call(
      bo,
      'post',
      `/work-discussions/${answer.body.id}/resolve`,
    );
    expect(byAnswer.status).toBe(201);
    expect(byAnswer.body).toMatchObject({ id, resolved: true });
    expect(byAnswer.body.resolvedById).toBeTruthy();
    // Resolved again: a conflict, not a second resolution.
    const again = await call(maya, 'post', `/work-discussions/${id}/resolve`);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('WORK_DISCUSSION_ALREADY_RESOLVED');

    // Reopen by the asker; reopening what is open is a conflict.
    expect(
      (await call(bo, 'post', `/work-discussions/${id}/reopen`)).status,
    ).toBe(403);
    expect(
      (await call(maya, 'post', `/work-discussions/${id}/reopen`)).status,
    ).toBe(201);
    const open = await call(maya, 'post', `/work-discussions/${id}/reopen`);
    expect(open.status).toBe(409);
    expect(open.body.code).toBe('WORK_DISCUSSION_NOT_RESOLVED');

    // Five people close one question at once: one winner.
    const race = await Promise.all(
      [ana, maya, ana, maya, ana].map((who) =>
        call(who, 'post', `/work-discussions/${id}/resolve`),
      ),
    );
    const codes = race.map((r) => r.status).sort();
    expect(codes).toEqual([201, 409, 409, 409, 409]);
    const audits = await prisma.auditLog.count({
      where: {
        tenantId,
        entityId: id,
        action: 'WORK_DISCUSSION_QUESTION_RESOLVED',
      },
    });
    // once by the answer, once for the race winner
    expect(audits).toBe(2);
  });

  it('a superseded or reversed decision keeps its thread readable', async () => {
    const d = await decision(ana);
    const q = await say(ana, { decisionId: d }, 'QUESTION', 'Still valid?');
    const sup = await call(ana, 'post', `/work-decisions/${d}/supersede`, {
      decision: 'Use vendor B',
    });
    expect(sup.status).toBe(201);
    expect(sup.body.openQuestions).toBe(0);
    const read = await thread(ana, `decisionId=${d}`);
    expect(read.status).toBe(200);
    expect(read.body.items.map((i: { id: string }) => i.id)).toEqual([
      q.body.id,
    ]);
    const detail = await call(ana, 'get', `/work-decisions/${d}`);
    expect(detail.body.status).toBe('SUPERSEDED');
    expect(detail.body.discussion.messageCount).toBe(1);
    // The question can still be resolved afterwards.
    expect(
      (await call(ana, 'post', `/work-discussions/${q.body.id}/resolve`))
        .status,
    ).toBe(201);
    // The successor starts its own thread but is traceable through the chain.
    expect(detail.body.next.map((s: { id: string }) => s.id)).toEqual([
      sup.body.id,
    ]);
  });

  it('paginates a thread without losing the order', async () => {
    const d = await decision(ana);
    const first = await say(ana, { decisionId: d }, 'COMMENT', 'one');
    await say(ana, { decisionId: d }, 'COMMENT', 'two', first.body.id);
    await say(ana, { decisionId: d }, 'COMMENT', 'three');
    const page1 = await call(
      ana,
      'get',
      `/work-discussions?decisionId=${d}&take=2&skip=0`,
    );
    const page2 = await call(
      ana,
      'get',
      `/work-discussions?decisionId=${d}&take=2&skip=2`,
    );
    expect(
      [...page1.body.items, ...page2.body.items].map(
        (i: { body: string }) => i.body,
      ),
    ).toEqual(['one', 'two', 'three']);
    expect(page1.body.total).toBe(3);
  });
});
