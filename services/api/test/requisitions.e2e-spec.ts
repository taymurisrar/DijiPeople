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
 * DP-MASTER WP-07.S1: hiring requisitions with a headcount budget and a human decision.
 * Real database, real guards, real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: every requisition right at tenant level, and the
 * recruitment create right for openings), dee (a director: reads and approves, manages mia), mia
 * (a manager who raises requisitions, reports to dee), ed (a peer with the approve right but no
 * line over mia), cy (a peer who can only see herself), outsider (another tenant's HR).
 */
describeWithDatabase()('Hiring requisitions (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let hana: HttpActor;
  let dee: HttpActor;
  let mia: HttpActor;
  let ed: HttpActor;
  let cy: HttpActor;
  let outsider: HttpActor;
  let deptId: string;
  let otherDeptId: string;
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
        entityKey: ENTITY_KEYS.REQUISITIONS,
        privilege: privilege as SecurityPrivilege,
        accessLevel,
      })),
    });
    return made.actor;
  };

  const fields = (extra: object = {}) => ({
    positionTitle: `Analyst ${randomUUID().slice(0, 5)}`,
    headcount: 2,
    departmentId: deptId,
    neededBy: '2027-03-15',
    justification: 'Growth in the support queue',
    ...extra,
  });
  type Req = { id: string; status: string; [key: string]: any };
  const draft = async (actor: HttpActor, extra: object = {}) =>
    (await call(actor, 'post', '/hiring-requisitions', fields(extra)))
      .body as Req;
  const submitted = async (actor: HttpActor, extra: object = {}) => {
    const r = await draft(actor, extra);
    await call(actor, 'post', `/hiring-requisitions/${r.id}/submit`, {});
    return r;
  };
  const setBudget = (headcount: number, dept = deptId) =>
    call(hana, 'put', '/hiring-requisitions/budgets', {
      departmentId: dept,
      periodStart: '2027-01-01',
      periodEnd: '2027-12-31',
      approvedHeadcount: headcount,
    });
  const decide = (actor: HttpActor, id: string, body: object) =>
    call(actor, 'post', `/hiring-requisitions/${id}/decision`, body);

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
    // Listen once: supertest otherwise opens an ephemeral server per request, and the eight
    // concurrent requests of the budget race reset each other (ECONNRESET on CI).
    await app.listen(0);
    prisma = app.get(PrismaService);
    fixtures = new DbFixtures(prisma, 'wrq');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wrq');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    deptId = (
      await prisma.department.create({
        data: { tenantId, name: `Support ${suffix}` },
        select: { id: true },
      })
    ).id;
    const mine = [
      'recruitment.requisition.read',
      'recruitment.requisition.create',
    ];
    hana = await mk(
      'hana',
      unit,
      [
        ...mine,
        'recruitment.requisition.approve',
        'recruitment.requisition.manage',
        'recruitment.create',
      ],
      {
        [P.READ]: S.TENANT,
        [P.CREATE]: S.TENANT,
        [P.APPROVE]: S.TENANT,
        [P.MANAGE]: S.TENANT,
      },
      tenantId,
      S.TENANT,
    );
    const hanaRole = await prisma.role.findFirstOrThrow({
      where: { tenantId, key: `sa-hana-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.create({
      data: {
        tenantId,
        roleId: hanaRole.id,
        entityKey: ENTITY_KEYS.JOBS,
        privilege: P.CREATE,
        accessLevel: S.TENANT,
      },
    });
    dee = await mk(
      'dee',
      unit,
      [...mine, 'recruitment.requisition.approve'],
      { [P.READ]: S.TENANT, [P.APPROVE]: S.TENANT },
      tenantId,
      S.TENANT,
    );
    mia = await mk('mia', unit, mine, { [P.READ]: S.SELF, [P.CREATE]: S.SELF });
    ed = await mk(
      'ed',
      unit,
      [...mine, 'recruitment.requisition.approve'],
      { [P.READ]: S.TENANT, [P.APPROVE]: S.TENANT },
      tenantId,
      S.TENANT,
    );
    cy = await mk('cy', unit, [...mine, 'recruitment.requisition.approve'], {
      [P.READ]: S.SELF,
      [P.CREATE]: S.SELF,
      [P.APPROVE]: S.SELF,
    });
    await prisma.employee.update({
      where: { id: emp.mia },
      data: { managerEmployeeId: emp.dee },
    });

    const other = await fixtures.createTenant('wrqx');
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
      [
        ...mine,
        'recruitment.requisition.approve',
        'recruitment.requisition.manage',
      ],
      {
        [P.READ]: S.TENANT,
        [P.CREATE]: S.TENANT,
        [P.APPROVE]: S.TENANT,
        [P.MANAGE]: S.TENANT,
      },
      other.id,
      S.TENANT,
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
      await attempt('openings', () =>
        prisma.jobOpening.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('events', () =>
        prisma.hiringRequisitionEvent.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('requisitions', () =>
        prisma.hiringRequisition.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('budgets', () =>
        prisma.headcountBudget.deleteMany({ where: { tenantId: tenants } }),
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

  it('1. drafts a requisition with the caller as hiring manager', async () => {
    const res = await call(mia, 'post', '/hiring-requisitions', fields());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'DRAFT',
      hiringManagerEmployeeId: emp.mia,
      mine: true,
      canEdit: true,
      neededBy: '2027-03-15',
    });
  });

  it('2. rejects unknown fields, unreal dates and a band the wrong way round', async () => {
    expect(
      (await call(mia, 'post', '/hiring-requisitions', fields({ tenantId })))
        .status,
    ).toBe(400);
    const date = await call(
      mia,
      'post',
      '/hiring-requisitions',
      fields({ neededBy: '2027-02-30' }),
    );
    expect(date.status).toBe(400);
    expect(code(date.body)).toBe('REQUISITION_INVALID_DATE');
    const band = await call(
      mia,
      'post',
      '/hiring-requisitions',
      fields({ budgetBandMin: 9000, budgetBandMax: 5000 }),
    );
    expect(code(band.body)).toBe('REQUISITION_BAND_ORDER');
  });

  it("3. keeps tenants apart: another tenant's department, and another tenant's requisition", async () => {
    const foreign = await call(
      mia,
      'post',
      '/hiring-requisitions',
      fields({ departmentId: otherDeptId }),
    );
    expect(foreign.status).toBe(400);
    expect(code(foreign.body)).toBe('REQUISITION_LINK_NOT_FOUND');
    const r = await draft(mia);
    expect(
      (await call(outsider, 'get', `/hiring-requisitions/${r.id}`)).status,
    ).toBe(404);
    expect(
      (
        await call(outsider, 'post', `/hiring-requisitions/${r.id}/decision`, {
          decision: 'APPROVE',
        })
      ).status,
    ).toBe(404);
  });

  it('4. scopes reading: someone with only their own reach does not see it', async () => {
    const r = await draft(mia);
    expect((await call(cy, 'get', `/hiring-requisitions/${r.id}`)).status).toBe(
      404,
    );
    const list = await call(cy, 'get', '/hiring-requisitions');
    expect(list.body.items.map((i: Req) => i.id)).not.toContain(r.id);
    const seen = await call(dee, 'get', `/hiring-requisitions/${r.id}`);
    expect(seen.status).toBe(200);
  });

  it('5. submits as a new version and freezes the requisition while it waits', async () => {
    const r = await draft(mia);
    const res = await call(
      mia,
      'post',
      `/hiring-requisitions/${r.id}/submit`,
      {},
    );
    expect(res.body).toMatchObject({
      status: 'SUBMITTED',
      approvalVersion: 1,
      canEdit: false,
    });
    expect(res.body.history).toHaveLength(1);
    const edit = await call(
      mia,
      'put',
      `/hiring-requisitions/${r.id}`,
      fields(),
    );
    expect(edit.status).toBe(409);
    expect(code(edit.body)).toBe('REQUISITION_NOT_EDITABLE');
    const twice = await call(
      mia,
      'post',
      `/hiring-requisitions/${r.id}/submit`,
      {},
    );
    expect(code(twice.body)).toBe('REQUISITION_BAD_STATE');
  });

  it('6. only the requester can change, submit or cancel', async () => {
    const r = await draft(mia);
    const res = await call(
      hana,
      'post',
      `/hiring-requisitions/${r.id}/submit`,
      {},
    );
    expect(res.status).toBe(403);
    expect(code(res.body)).toBe('REQUISITION_NOT_REQUESTER');
  });

  it('7. nobody decides a requisition they raised or manage, override or not', async () => {
    await setBudget(10);
    const own = await submitted(mia);
    const byMia = await decide(mia, own.id, { decision: 'APPROVE' });
    expect(byMia.status).toBe(403);
    const hanasOwn = await submitted(hana);
    const byHana = await decide(hana, hanasOwn.id, { decision: 'APPROVE' });
    expect(byHana.status).toBe(403);
    expect(code(byHana.body)).toBe('REQUISITION_SELF_DECISION');
    // Raised by hana on mia's behalf: hana raised it, so hana cannot decide it either.
    const onBehalf = await submitted(hana, {
      hiringManagerEmployeeId: emp.mia,
    });
    expect(
      code((await decide(hana, onBehalf.id, { decision: 'APPROVE' })).body),
    ).toBe('REQUISITION_SELF_DECISION');
    // ...and the hiring manager, who holds no approve right, is stopped at the door.
    expect(
      (await decide(mia, onBehalf.id, { decision: 'APPROVE' })).status,
    ).toBe(403);
  });

  it("8. a peer who is not the hiring manager's manager cannot decide", async () => {
    const r = await submitted(mia);
    const res = await decide(ed, r.id, { decision: 'APPROVE' });
    expect(res.status).toBe(403);
    expect(code(res.body)).toBe('REQUISITION_NOT_APPROVER');
  });

  it("9. the hiring manager's manager approves within the budget and it counts against it", async () => {
    await setBudget(10);
    const r = await submitted(mia, { headcount: 3 });
    const res = await decide(dee, r.id, { decision: 'APPROVE', note: 'Go' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'APPROVED',
      exceptionApproved: false,
      canCreateOpening: true,
    });
    const budgets = await call(dee, 'get', '/hiring-requisitions/budgets');
    expect(budgets.body[0].usedHeadcount).toBeGreaterThanOrEqual(3);
  });

  it('10. refuses to go past the budget, and only HR may approve the exception', async () => {
    await setBudget(2);
    const r = await submitted(mia, { headcount: 3 });
    const blocked = await decide(dee, r.id, { decision: 'APPROVE' });
    expect(blocked.status).toBe(409);
    expect(code(blocked.body)).toBe('REQUISITION_BUDGET_EXCEEDED');
    const notHr = await decide(dee, r.id, {
      decision: 'APPROVE',
      approveException: true,
      note: 'Needed',
    });
    expect(notHr.status).toBe(403);
    expect(code(notHr.body)).toBe('REQUISITION_EXCEPTION_FORBIDDEN');
    const noNote = await decide(hana, r.id, {
      decision: 'APPROVE',
      approveException: true,
    });
    expect(code(noNote.body)).toBe('REQUISITION_EXCEPTION_NOTE');
    const ok = await decide(hana, r.id, {
      decision: 'APPROVE',
      approveException: true,
      note: 'Contract win',
    });
    expect(ok.body).toMatchObject({
      status: 'APPROVED',
      exceptionApproved: true,
    });
    expect(ok.body.history.map((h: { action: string }) => h.action)).toContain(
      'APPROVED_WITH_EXCEPTION',
    );
  });

  it('11. a department with no budget has a ceiling of zero', async () => {
    const lone = (
      await prisma.department.create({
        data: { tenantId, name: `Lone ${suffix}` },
        select: { id: true },
      })
    ).id;
    const r = await submitted(mia, { departmentId: lone, headcount: 1 });
    const res = await decide(dee, r.id, { decision: 'APPROVE' });
    expect(code(res.body)).toBe('REQUISITION_BUDGET_EXCEEDED');
  });

  it('12. approvals racing for the last seats cannot overspend the budget', async () => {
    const dept = (
      await prisma.department.create({
        data: { tenantId, name: `Race ${suffix}` },
        select: { id: true },
      })
    ).id;
    await setBudget(3, dept);
    const rows = await Promise.all(
      Array.from({ length: 8 }, () =>
        submitted(mia, { departmentId: dept, headcount: 1 }),
      ),
    );
    const results = await Promise.all(
      rows.map((r, i) =>
        decide(i % 2 ? dee : hana, r.id, { decision: 'APPROVE' }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
    const approved = await prisma.hiringRequisition.aggregate({
      where: { tenantId, departmentId: dept, status: 'APPROVED' },
      _sum: { headcount: true },
    });
    expect(approved._sum.headcount).toBe(3);
  });

  it('13. a rejection needs a reason, can be reworked, and resubmits as a new version', async () => {
    await setBudget(20);
    const r = await submitted(mia);
    expect(code((await decide(dee, r.id, { decision: 'REJECT' })).body)).toBe(
      'REQUISITION_REJECT_NOTE',
    );
    const rejected = await decide(dee, r.id, {
      decision: 'REJECT',
      note: 'Not this quarter',
    });
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      decisionNote: 'Not this quarter',
    });
    expect(
      (await call(mia, 'get', `/hiring-requisitions/${r.id}`)).body.canEdit,
    ).toBe(true);
    const reworked = await call(
      mia,
      'put',
      `/hiring-requisitions/${r.id}`,
      fields({ headcount: 1 }),
    );
    expect(reworked.body.status).toBe('DRAFT');
    const again = await call(
      mia,
      'post',
      `/hiring-requisitions/${r.id}/submit`,
      {},
    );
    expect(again.body.approvalVersion).toBe(2);
    expect(
      again.body.history.map((h: { version: number }) => h.version),
    ).toEqual([1, 1, 2]);
    expect(again.body.decisionNote).toBeNull();
  });

  it('14. opens exactly one position from an approved requisition, even under concurrent clicks', async () => {
    await setBudget(50);
    const r = await submitted(mia, { headcount: 1 });
    expect(
      code(
        (await call(hana, 'post', `/hiring-requisitions/${r.id}/opening`)).body,
      ),
    ).toBe('REQUISITION_NOT_APPROVED');
    await decide(dee, r.id, { decision: 'APPROVE' });
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        call(hana, 'post', `/hiring-requisitions/${r.id}/opening`),
      ),
    );
    expect(results.filter((x) => x.status === 201)).toHaveLength(1);
    expect(
      results.filter((x) => code(x.body) === 'REQUISITION_OPENING_EXISTS'),
    ).toHaveLength(4);
    const openings = await prisma.jobOpening.count({
      where: { tenantId, requisitionId: r.id },
    });
    expect(openings).toBe(1);
    const view = await call(dee, 'get', `/hiring-requisitions/${r.id}`);
    expect(view.body.opening).not.toBeNull();
    expect(view.body.canCreateOpening).toBe(false);
  });

  it('15. a requisition can be cancelled until it is approved, and not after', async () => {
    await setBudget(50);
    const open = await submitted(mia);
    expect(
      (await call(mia, 'post', `/hiring-requisitions/${open.id}/cancel`)).body
        .status,
    ).toBe('CANCELLED');
    const done = await submitted(mia, { headcount: 1 });
    await decide(dee, done.id, { decision: 'APPROVE' });
    const late = await call(
      mia,
      'post',
      `/hiring-requisitions/${done.id}/cancel`,
    );
    expect(late.status).toBe(409);
    expect(code(late.body)).toBe('REQUISITION_BAD_STATE');
  });

  it('16. lists what waits on me, and leaves out my own', async () => {
    await setBudget(50);
    const mine = await submitted(mia);
    const own = await submitted(dee);
    const waiting = await call(
      dee,
      'get',
      '/hiring-requisitions?awaitingMe=true',
    );
    const ids = waiting.body.items.map((i: Req) => i.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(own.id);
  });

  it('17. sets budgets only for managers, refuses overlap and bad periods', async () => {
    const asMia = await call(mia, 'put', '/hiring-requisitions/budgets', {
      departmentId: deptId,
      periodStart: '2028-01-01',
      periodEnd: '2028-12-31',
      approvedHeadcount: 4,
    });
    expect(asMia.status).toBe(403);
    expect(
      (
        await call(hana, 'put', '/hiring-requisitions/budgets', {
          departmentId: deptId,
          periodStart: '2028-01-01',
          periodEnd: '2028-12-31',
          approvedHeadcount: 4,
        })
      ).status,
    ).toBe(200);
    const overlap = await call(hana, 'put', '/hiring-requisitions/budgets', {
      departmentId: deptId,
      periodStart: '2028-06-01',
      periodEnd: '2029-06-01',
      approvedHeadcount: 4,
    });
    expect(code(overlap.body)).toBe('HEADCOUNT_BUDGET_OVERLAP');
    const reversed = await call(hana, 'put', '/hiring-requisitions/budgets', {
      departmentId: deptId,
      periodStart: '2030-06-01',
      periodEnd: '2030-01-01',
      approvedHeadcount: 4,
    });
    expect(code(reversed.body)).toBe('REQUISITION_INVALID_DATE');
    const foreign = await call(hana, 'put', '/hiring-requisitions/budgets', {
      departmentId: otherDeptId,
      periodStart: '2031-01-01',
      periodEnd: '2031-12-31',
      approvedHeadcount: 4,
    });
    expect(code(foreign.body)).toBe('REQUISITION_LINK_NOT_FOUND');
  });

  it('18. audits every state change', async () => {
    await setBudget(50);
    const r = await submitted(mia, { headcount: 1 });
    await decide(dee, r.id, { decision: 'APPROVE' });
    await call(hana, 'post', `/hiring-requisitions/${r.id}/opening`);
    const actions = (
      await prisma.auditLog.findMany({
        where: { tenantId, entityType: 'HiringRequisition', entityId: r.id },
        select: { action: true },
      })
    ).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'HIRING_REQUISITION_CREATED',
        'HIRING_REQUISITION_SUBMITTED',
        'HIRING_REQUISITION_APPROVED',
        'HIRING_REQUISITION_OPENING_CREATED',
      ]),
    );
  });
});
