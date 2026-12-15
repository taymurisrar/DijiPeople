/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped JSON */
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
 * DP-MASTER WP-38.S2: a blocker is resolved through the decision and the actions that
 * came out of it, and accountability trends are reported without assigning blame.
 * Real database, real guards, real HTTP. The trend fixtures are rows with fixed
 * timestamps in March 2026, so every figure below is hand-calculated.
 */
describeWithDatabase()('Blocker links and accountability trends (e2e)', () => {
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
  let ana: HttpActor; // SELF, unit A
  let bo: HttpActor; // SELF, unit A
  let cy: HttpActor; // SELF, unit B: a blocker waits on cy
  let maya: HttpActor; // BUSINESS_UNIT of unit A
  let hana: HttpActor; // TENANT
  let outsider: HttpActor; // another tenant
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
    fixtures = new DbFixtures(prisma, 'wblt');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wblt');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    unitA = await fixtures.createBusinessUnit(tenantId, org);
    unitB = await fixtures.createBusinessUnit(tenantId, org, 'other');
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
    hana = await mk('hana', unitA, SecurityAccessLevel.TENANT);
    const other = await fixtures.createTenant('wbltx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = (
      await scopedActor(prisma, actors, {
        tenantId: other.id,
        unit: unitX,
        label: 'outsider',
        suffix,
        keys,
        level: SecurityAccessLevel.TENANT,
        privileges: rw,
      })
    ).actor;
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
      await attempt('decision actions', () =>
        prisma.decisionAction.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('decisions', () =>
        prisma.workDecision.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('contributions', () =>
        prisma.contributionEntry.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('blockers', () =>
        prisma.workItemBlocker.deleteMany({ where: { tenantId: tenants } }),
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

  const task = async (owner: HttpActor, title: string) => {
    const made = await call(owner, 'post', '/work-items', {
      kind: 'TASK',
      title,
    });
    const id = made.body.id as string;
    await call(owner, 'post', `/work-items/${id}/transition`, {
      to: 'IN_PROGRESS',
    });
    return id;
  };
  const raise = async (
    owner: HttpActor,
    workItemId: string,
    over: Record<string, unknown> = {},
  ) => {
    const made = await call(
      owner,
      'post',
      `/work-items/${workItemId}/blockers`,
      {
        category: 'WAITING_ON_APPROVAL',
        reason: 'Needs sign-off',
        ...over,
      },
    );
    expect(made.status).toBe(201);
    return made.body.id as string;
  };
  const decide = async (by: HttpActor, body: Record<string, unknown>) => {
    const made = await call(by, 'post', '/work-decisions', {
      title: 'Corrective action',
      decision: 'Approve a standing delegate',
      ...body,
    });
    expect(made.status).toBe(201);
    return made.body.id as string;
  };
  const addAction = async (
    by: HttpActor,
    decisionId: string,
    owner: string,
    title: string,
  ) => {
    const made = await call(
      by,
      'post',
      `/work-decisions/${decisionId}/actions`,
      {
        title,
        ownerEmployeeId: owner,
        dueAt: future(),
      },
    );
    expect(made.status).toBe(201);
    return made.body.workItemId as string;
  };
  const finish = async (owner: HttpActor, workItemId: string) => {
    await call(owner, 'post', `/work-items/${workItemId}/transition`, {
      to: 'IN_PROGRESS',
    });
    const done = await call(
      owner,
      'post',
      `/work-items/${workItemId}/transition`,
      {
        to: 'DONE',
      },
    );
    expect(done.status).toBe(201);
  };

  /* ------------------------------------------------------------------ links */

  describe('linked decisions and actions', () => {
    let itemId: string;
    let blockerId: string;
    let decisionId: string;
    let hiddenDecisionId: string;
    let actionAna: string;
    let actionBo: string;

    beforeAll(async () => {
      itemId = await task(ana, 'Waiting on legal');
      blockerId = await raise(ana, itemId, {
        category: 'WAITING_ON_PERSON',
        ownerEmployeeId: emp.cy,
      });
      // Maya records a private decision and a decision with two actions.
      hiddenDecisionId = await decide(maya, {
        title: 'Maya private note',
        blockerId,
      });
      decisionId = await decide(maya, { blockerId });
      actionAna = await addAction(
        maya,
        decisionId,
        emp.ana,
        'Ana drafts delegate',
      );
      actionBo = await addAction(
        maya,
        decisionId,
        emp.bo,
        'Bo updates the runbook',
      );
    });

    it('shows each caller what the decisions read path shows them, and counts the rest', async () => {
      const m = await call(maya, 'get', `/work-blockers/${blockerId}/links`);
      expect(m.status).toBe(200);
      expect(m.body.decisions.map((d: { id: string }) => d.id).sort()).toEqual(
        [decisionId, hiddenDecisionId].sort(),
      );
      expect(m.body.hiddenDecisions).toBe(0);
      expect(m.body.hiddenActions).toBe(0);
      const full = m.body.decisions.find(
        (d: { id: string }) => d.id === decisionId,
      );
      expect(full.status).toBe('DECIDED');
      expect(full.openActionCount).toBe(2);
      expect(full.actions).toHaveLength(2);
      expect(full.actions[0]).toMatchObject({
        title: 'Ana drafts delegate',
        ownerName: expect.any(String),
        open: true,
      });
      expect(full.actions[0].dueAt).toBeTruthy();

      // Ana owns one action, so she reads that decision - and not Maya's note.
      const a = await call(ana, 'get', `/work-blockers/${blockerId}/links`);
      expect(a.status).toBe(200);
      expect(a.body.decisions.map((d: { id: string }) => d.id)).toEqual([
        decisionId,
      ]);
      expect(a.body.hiddenDecisions).toBe(1);
      // Bo's action is Bo's work item: counted, never named.
      expect(a.body.decisions[0].actions).toHaveLength(1);
      expect(a.body.hiddenActions).toBe(1);
      expect(JSON.stringify(a.body)).not.toContain('Bo updates the runbook');
      expect(JSON.stringify(a.body)).not.toContain('Maya private note');

      // Parity with the decisions list for the same caller.
      const list = await call(
        ana,
        'get',
        `/work-decisions?blockerId=${blockerId}&take=100`,
      );
      expect(list.body.items.map((d: { id: string }) => d.id)).toEqual(
        a.body.decisions.map((d: { id: string }) => d.id),
      );

      // Cy is who the blocker waits on: sees the blocker, no decision at all.
      const c = await call(cy, 'get', `/work-blockers/${blockerId}/links`);
      expect(c.status).toBe(200);
      expect(c.body.decisions).toEqual([]);
      expect(c.body.hiddenDecisions).toBe(2);
      expect(c.body.hiddenActions).toBe(0);
    });

    it('is 404 for someone who cannot see the blocker, and across tenants', async () => {
      expect(
        (await call(bo, 'get', `/work-blockers/${blockerId}/links`)).status,
      ).toBe(404);
      expect(
        (await call(outsider, 'get', `/work-blockers/${blockerId}/links`))
          .status,
      ).toBe(404);
      expect(
        (await call(ana, 'get', `/work-blockers/${randomUUID()}/links`)).status,
      ).toBe(404);
      expect(
        (await call(ana, 'get', '/work-blockers/not-a-uuid/links')).status,
      ).toBe(400);
    });

    it('refuses to resolve by a decision while ANY of its actions is open, hidden ones included, then allows it', async () => {
      const refused = await call(
        ana,
        'post',
        `/work-blockers/${blockerId}/resolve`,
        { resolution: 'Delegate approved', resolvedByDecisionId: decisionId },
      );
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('WORK_BLOCKER_ACTIONS_OPEN');
      expect(refused.body.message).toContain('2 actions');
      expect(
        (
          await prisma.workItemBlocker.findFirstOrThrow({
            where: { id: blockerId },
          })
        ).status,
      ).toBe('OPEN');

      // Ana finishes her own action. Bo's - which she cannot see - still holds it back.
      await finish(ana, actionAna);
      const still = await call(
        ana,
        'post',
        `/work-blockers/${blockerId}/resolve`,
        { resolution: 'Delegate approved', resolvedByDecisionId: decisionId },
      );
      expect(still.status).toBe(409);
      expect(still.body.message).toContain('1 action ');

      await finish(bo, actionBo);
      const links = await call(ana, 'get', `/work-blockers/${blockerId}/links`);
      expect(links.body.decisions[0].openActionCount).toBe(0);
      const ok = await call(
        ana,
        'post',
        `/work-blockers/${blockerId}/resolve`,
        { resolution: 'Delegate approved', resolvedByDecisionId: decisionId },
      );
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({ status: 'RESOLVED' });
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId,
          entityId: blockerId,
          action: 'WORK_BLOCKER_RESOLVED',
        },
      });
      expect(JSON.stringify(audit.afterSnapshot)).toContain(decisionId);
    });

    it('only a visible, DECIDED decision recorded against THIS blocker may resolve it', async () => {
      const item = await task(ana, 'Second thing');
      const blocker = await raise(ana, item);
      const otherBlocker = await raise(ana, await task(ana, 'Third thing'));
      const proposed = await decide(maya, {
        blockerId: blocker,
        status: 'PROPOSED',
      });
      const elsewhere = await decide(maya, { blockerId: otherBlocker });
      const resolve = (body: object) =>
        call(ana, 'post', `/work-blockers/${blocker}/resolve`, {
          resolution: 'Handled',
          ...body,
        });
      // Ana cannot see Maya's decision (no action of hers): same as not found.
      expect((await resolve({ resolvedByDecisionId: proposed })).status).toBe(
        404,
      );
      // Maya (who can see everything) resolves with the wrong ones.
      const as = (body: object) =>
        call(maya, 'post', `/work-blockers/${blocker}/resolve`, {
          resolution: 'Handled',
          ...body,
        });
      const notDecided = await as({ resolvedByDecisionId: proposed });
      expect(notDecided.status).toBe(409);
      expect(notDecided.body.code).toBe('WORK_BLOCKER_DECISION_NOT_DECIDED');
      const wrong = await as({ resolvedByDecisionId: elsewhere });
      expect(wrong.status).toBe(400);
      expect(wrong.body.code).toBe('WORK_BLOCKER_DECISION_NOT_LINKED');
      expect((await as({ resolvedByDecisionId: 'not-a-uuid' })).status).toBe(
        400,
      );
      // A decision from another tenant does not exist here.
      const foreign = await call(outsider, 'post', '/work-decisions', {
        title: 'Not yours',
        decision: 'Foreign',
      });
      expect((await as({ resolvedByDecisionId: foreign.body.id })).status).toBe(
        404,
      );
      // Still open after every refusal.
      expect(
        (
          await prisma.workItemBlocker.findFirstOrThrow({
            where: { id: blocker },
          })
        ).status,
      ).toBe('OPEN');
    });

    it('resolving WITHOUT naming a decision behaves exactly as before, even with open actions around', async () => {
      const item = await task(ana, 'Plain resolve');
      const blocker = await raise(ana, item);
      const d = await decide(maya, { blockerId: blocker });
      await addAction(maya, d, emp.ana, 'Left undone on purpose');
      const res = await call(ana, 'post', `/work-blockers/${blocker}/resolve`, {
        resolution: 'Sorted another way',
      });
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('RESOLVED');
      // Cancel still takes only a reason.
      const other = await raise(ana, await task(ana, 'Cancel me'));
      expect(
        (
          await call(ana, 'post', `/work-blockers/${other}/cancel`, {
            resolution: 'Raised by mistake',
            resolvedByDecisionId: d,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(ana, 'post', `/work-blockers/${other}/cancel`, {
            resolution: 'Raised by mistake',
          })
        ).status,
      ).toBe(201);
    });
  });

  /* ----------------------------------------------------------------- trends */

  describe('trends', () => {
    const FROM = '2026-03-02T00:00:00.000Z'; // a Monday
    const TO = '2026-03-30T00:00:00.000Z';
    const Q = `from=${FROM}&to=${TO}&bucket=WEEK`;
    const item: Record<string, string> = {};
    const blockerIds: Record<string, string> = {};

    const makeItem = async (key: string, owner: string, team: string) => {
      const row = await prisma.workItem.create({
        data: {
          tenantId,
          kind: 'TASK',
          title: `Trend ${key}`,
          ownerEmployeeId: owner,
          teamId: team,
        },
        select: { id: true },
      });
      item[key] = row.id;
    };
    const blocker = async (
      key: string,
      itemKey: string,
      over: {
        category: string;
        cause: string;
        status: 'OPEN' | 'RESOLVED' | 'CANCELLED';
        raised: string;
        resolved?: string;
        escalationLevel?: number;
      },
    ) => {
      const row = await prisma.workItemBlocker.create({
        data: {
          tenantId,
          workItemId: item[itemKey],
          category: over.category as never,
          cause: over.cause as never,
          reason: `Fixture ${key}`,
          status: over.status,
          raisedAt: new Date(over.raised),
          resolvedAt: over.resolved ? new Date(over.resolved) : null,
          escalationLevel: over.escalationLevel ?? 0,
        },
        select: { id: true },
      });
      blockerIds[key] = row.id;
    };

    beforeAll(async () => {
      await makeItem('ana1', emp.ana, 'team-t1');
      await makeItem('ana2', emp.ana, 'team-t1');
      await makeItem('bo1', emp.bo, 'team-t1');
      await makeItem('bo2', emp.bo, 'team-t1');
      await blocker('b1', 'ana1', {
        category: 'EQUIPMENT_OR_SYSTEM_DOWNTIME',
        cause: 'EXTERNAL',
        status: 'RESOLVED',
        raised: '2026-03-03T09:00:00Z',
        resolved: '2026-03-03T11:00:00Z',
      });
      await blocker('b2', 'ana1', {
        category: 'WAITING_ON_APPROVAL',
        cause: 'UNDETERMINED',
        status: 'RESOLVED',
        raised: '2026-03-10T08:00:00Z',
        resolved: '2026-03-10T12:30:00Z',
        escalationLevel: 1,
      });
      await blocker('b3', 'ana2', {
        category: 'WAITING_ON_PERSON',
        cause: 'WORKER_CONTROLLABLE',
        status: 'OPEN',
        raised: '2026-03-17T10:00:00Z',
      });
      await blocker('b4', 'bo1', {
        category: 'WAITING_ON_APPROVAL',
        cause: 'MANAGEMENT',
        status: 'RESOLVED',
        raised: '2026-03-04T10:00:00Z',
        resolved: '2026-03-04T10:45:00Z',
        escalationLevel: 2,
      });
      await blocker('b5', 'bo1', {
        category: 'MATERIAL_OR_STOCK',
        cause: 'UNDETERMINED',
        status: 'CANCELLED',
        raised: '2026-03-05T10:00:00Z',
      });
      await blocker('b6', 'bo1', {
        category: 'OTHER',
        cause: 'TEAM_CONTROLLABLE',
        status: 'RESOLVED',
        raised: '2026-03-24T23:00:00Z',
        resolved: '2026-03-25T01:00:00Z',
      });
      // Raised before the period, resolved inside it.
      await blocker('b8', 'ana2', {
        category: 'OTHER',
        cause: 'TEAM_CONTROLLABLE',
        status: 'RESOLVED',
        raised: '2026-03-01T22:00:00Z',
        resolved: '2026-03-02T02:00:00Z',
      });
      await blocker('b9', 'bo2', {
        category: 'WAITING_ON_APPROVAL',
        cause: 'EXTERNAL',
        status: 'RESOLVED',
        raised: '2026-03-18T09:00:00Z',
        resolved: '2026-03-18T10:00:00Z',
      });
    });

    const trendsOf = async (actor: HttpActor, query = Q) => {
      const res = await call(actor, 'get', `/work-blockers/trends?${query}`);
      expect(res.status).toBe(200);
      return res.body as Record<string, any>;
    };
    const keyed = (rows: Array<{ key: string }>) =>
      Object.fromEntries(rows.map((r) => [r.key, r]));

    it('reports the hand-calculated figures for a manager reaching the whole unit', async () => {
      const t = await trendsOf(maya);
      expect(t.totals).toMatchObject({
        raised: 6,
        open: 1,
        resolved: 6,
        cancelled: 1,
        escalated: 2,
        escalationLevels: 3,
        // 45, 60, 120, 120, 240, 270
        meanResolutionMinutes: 142.5,
        medianResolutionMinutes: 120,
        // 120 + 270 + 18_120 (open, clipped to the period end) + 45 + 120 + 60 + 120
        blockedMinutes: 18_855,
      });
      const cause = keyed(t.totals.byCause);
      expect(
        Object.fromEntries(
          t.totals.byCause.map((c: { key: string; count: number }) => [
            c.key,
            c.count,
          ]),
        ),
      ).toEqual({
        UNDETERMINED: 1,
        WORKER_CONTROLLABLE: 1,
        TEAM_CONTROLLABLE: 1,
        MANAGEMENT: 1,
        EXTERNAL: 2,
      });
      expect(cause.EXTERNAL.blockedMinutes).toBe(180);
      expect(cause.UNDETERMINED.blockedMinutes).toBe(270);
      expect(cause.TEAM_CONTROLLABLE.blockedMinutes).toBe(240);
      expect(cause.WORKER_CONTROLLABLE.blockedMinutes).toBe(18_120);

      // Undetermined stays its own class; the others split by who could act.
      const cls = keyed(t.totals.byCauseClass);
      expect(cls.UNDETERMINED.count).toBe(1);
      expect(cls.CONTROLLABLE_BY_WORKERS.count).toBe(2);
      expect(cls.EXTERNAL_OR_MANAGEMENT.count).toBe(3);
      expect(
        t.totals.byCauseClass.reduce(
          (n: number, c: { count: number }) => n + c.count,
          0,
        ),
      ).toBe(t.totals.raised);
      const cat = keyed(t.totals.byCategory);
      expect(cat.WAITING_ON_APPROVAL.count).toBe(3);
      expect(cat.MATERIAL_OR_STOCK.count).toBe(0); // the cancelled one

      expect(t.repeat).toMatchObject({
        count: 4,
        sameWorkItem: 3,
        sameCategorySameTeam: 1,
      });
      expect([...t.repeat.ids].sort()).toEqual(
        [blockerIds.b2, blockerIds.b3, blockerIds.b6, blockerIds.b9].sort(),
      );
      expect(t.definition.blockedMinutes).toBe(
        'BESIDE_EFFORT_NEVER_SUBTRACTED_FROM_IT',
      );
    });

    it('buckets by Monday-start weeks and the buckets add up to the totals', async () => {
      const t = await trendsOf(maya);
      expect(t.buckets.map((b: { start: string }) => b.start)).toEqual([
        '2026-03-02T00:00:00.000Z',
        '2026-03-09T00:00:00.000Z',
        '2026-03-16T00:00:00.000Z',
        '2026-03-23T00:00:00.000Z',
      ]);
      expect(t.buckets.map((b: { raised: number }) => b.raised)).toEqual([
        2, 1, 2, 1,
      ]);
      expect(t.buckets.map((b: { resolved: number }) => b.resolved)).toEqual([
        3, 1, 1, 1,
      ]);
      expect(t.buckets.map((b: { cancelled: number }) => b.cancelled)).toEqual([
        1, 0, 0, 0,
      ]);
      for (const field of ['raised', 'resolved', 'cancelled', 'escalated']) {
        expect(
          t.buckets.reduce(
            (n: number, b: Record<string, number>) => n + b[field],
            0,
          ),
        ).toBe(t.totals[field]);
      }
      expect(
        t.buckets.reduce(
          (n: number, b: { blockedMinutes: number }) => n + b.blockedMinutes,
          0,
        ),
      ).toBe(t.totals.blockedMinutes);
    });

    it('reconciles to the blocker list at the same scope, status by status', async () => {
      for (const actor of [maya, hana, ana, bo]) {
        const t = await trendsOf(actor);
        const total = async (extra: string) =>
          (
            await call(
              actor,
              'get',
              `/work-blockers?raisedFrom=${FROM}&raisedTo=${TO}&take=100${extra}`,
            )
          ).body.total as number;
        const open = await total('&status=OPEN');
        const resolvedCohort = await total('&status=RESOLVED');
        const cancelled = await total('&status=CANCELLED');
        expect(open + resolvedCohort).toBe(t.totals.raised);
        expect(open).toBe(t.totals.open);
        expect(cancelled).toBe(t.totals.cancelled);
        const resolvedInPeriod = (
          await call(
            actor,
            'get',
            `/work-blockers?status=RESOLVED&resolvedFrom=${FROM}&resolvedTo=${TO}&take=100`,
          )
        ).body.total as number;
        expect(resolvedInPeriod).toBe(t.totals.resolved);
        // The drill-through ids open exactly the repeat blockers.
        if (t.repeat.ids.length) {
          const drilled = await call(
            actor,
            'get',
            `/work-blockers?ids=${t.repeat.ids.join(',')}&take=100`,
          );
          expect(drilled.body.total).toBe(t.repeat.count);
        }
      }
    });

    it('reaches exactly what each role reaches', async () => {
      const m = await trendsOf(maya);
      const h = await trendsOf(hana);
      expect(h.totals).toEqual(m.totals);
      const a = await trendsOf(ana);
      // Ana: b1, b2, b3 raised; b8 also resolved in the period.
      expect(a.totals).toMatchObject({
        raised: 3,
        resolved: 3,
        cancelled: 0,
        blockedMinutes: 18_630,
      });
      expect(a.repeat.count).toBe(2);
      const b = await trendsOf(bo);
      expect(b.totals).toMatchObject({ raised: 3, resolved: 3, cancelled: 1 });
      // Cy has no work in the period and a blocker nowhere near it.
      const c = await trendsOf(cy);
      expect(c.totals.raised).toBe(0);
      expect(c.totals.meanResolutionMinutes).toBeNull();
      expect(c.totals.byCause).toHaveLength(5);
    });

    it('never leaks across tenants', async () => {
      const t = await trendsOf(outsider);
      expect(t.totals.raised).toBe(0);
      expect(t.totals.blockedMinutes).toBe(0);
      expect(t.repeat.count).toBe(0);
    });

    it('moves week boundaries with the reporting offset', async () => {
      // At +05:00 the Monday week starts Sunday 19:00 UTC.
      const t = await trendsOf(maya, `${Q}&utcOffsetMinutes=300`);
      expect(t.buckets[0].start).toBe('2026-03-01T19:00:00.000Z');
      expect(t.buckets[0].partial).toBe(true);
      expect(
        t.buckets.reduce((n: number, b: { raised: number }) => n + b.raised, 0),
      ).toBe(t.totals.raised);
    });

    it('rejects an empty, oversized or malformed request', async () => {
      const bad = async (query: string) =>
        call(maya, 'get', `/work-blockers/trends?${query}`);
      expect((await bad(`from=${TO}&to=${FROM}&bucket=WEEK`)).status).toBe(400);
      expect((await bad(`from=${FROM}&to=${FROM}&bucket=WEEK`)).body.code).toBe(
        'WORK_BLOCKER_PERIOD_INVALID',
      );
      expect(
        (
          await bad(
            'from=2025-01-01T00:00:00Z&to=2026-03-01T00:00:00Z&bucket=MONTH',
          )
        ).body.code,
      ).toBe('WORK_BLOCKER_PERIOD_INVALID');
      expect((await bad(`from=${FROM}&to=${TO}&bucket=DAY`)).status).toBe(400);
      expect((await bad(`from=${FROM}&to=${TO}`)).status).toBe(400);
      expect(
        (await bad(`from=${FROM}&to=${TO}&bucket=WEEK&utcOffsetMinutes=900`))
          .status,
      ).toBe(400);
      // 365 days is allowed.
      expect(
        (
          await bad(
            'from=2025-03-30T00:00:00.000Z&to=2026-03-30T00:00:00.000Z&bucket=MONTH',
          )
        ).status,
      ).toBe(200);
    });

    it('blocked minutes agree with utilization and are never netted out of effort', async () => {
      // Ana is working 09:00-13:00 on Tuesday 3 March while blocker b1 covers 09:00-11:00.
      await prisma.contributionEntry.create({
        data: {
          tenantId,
          employeeId: emp.ana,
          workKind: 'TASK',
          workItemId: item.ana1,
          measure: 'INTERVAL',
          occurredAt: new Date('2026-03-03T09:00:00Z'),
          startsAt: new Date('2026-03-03T09:00:00Z'),
          endsAt: new Date('2026-03-03T13:00:00Z'),
          timezone: 'UTC',
          source: 'SELF_REPORT',
          verification: 'VERIFIED',
        },
      });
      const day = 'from=2026-03-03T00:00:00.000Z&to=2026-03-04T00:00:00.000Z';
      const util = await call(ana, 'get', `/work-utilization?${day}`);
      expect(util.status).toBe(200);
      const person = util.body.people[0];
      const t = await trendsOf(ana, `${day}&bucket=WEEK`);
      expect(person.blockedMinutes).toBe(120);
      expect(t.totals.blockedMinutes).toBe(person.blockedMinutes);
      // Effort is the full 09:00-13:00: blocked time sits beside it.
      expect(person.recognisedMinutes).toBe(240);
      expect(person.blockedMinutes + person.recognisedMinutes).toBe(360);

      // A blocker raised before the period: only the part inside it, in both.
      const early = 'from=2026-03-02T00:00:00.000Z&to=2026-03-03T00:00:00.000Z';
      const util2 = await call(ana, 'get', `/work-utilization?${early}`);
      const t2 = await trendsOf(ana, `${early}&bucket=WEEK`);
      expect(util2.body.people[0].blockedMinutes).toBe(120);
      expect(t2.totals.blockedMinutes).toBe(120);
    });
  });
});
