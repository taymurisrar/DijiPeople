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
 * DP-MASTER WP-12.S2: skill requirements by level, job title and work profile, and the
 * per-person gap matrix with database pagination, reach, the grace rule and the audited
 * export. Real database, real guards, real HTTP.
 *
 * Cast: ana, bo (unit A, SELF, level L), cy (unit B, level L), maya (unit A manager), hana
 * (HR, tenant-wide, manages the catalogue and may export), outsider (another tenant).
 *
 * Hand-calculated on the default five-level scale (1 Novice, 2 Basic, 3 Competent,
 * 4 Advanced, 5 Expert), with "today" the real current date:
 *   Python  min 3 mandatory, grace 0, on level L          (created today)
 *   Welding min 2 mandatory, grace 30, on level L         (start backdated 60 days)
 *   SQL     min 2 desired on job title D (ana only)
 *   SQL     min 3 mandatory, grace 0, on work profile P (bo only, through an assignment)
 * ana holds Python at rank 2, hired 2020:
 *   Python BELOW gap 1; Welding MISSING (grace ended 30 days ago); SQL desired UNAVAILABLE.
 * bo holds nothing, hired 10 days ago:
 *   Python MISSING (grace 0); Welding UNAVAILABLE (grace runs from the hire date: 20 days to
 *   go); SQL MISSING (grace 0).
 * cy holds nothing, hired 2020: Python MISSING, Welding MISSING.
 */
describeWithDatabase()('Skill requirements and matrix (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let levelId: string;
  let titleId: string;
  let profileId: string;
  let ana: HttpActor;
  let bo: HttpActor;
  let maya: HttpActor;
  let hana: HttpActor;
  let outsider: HttpActor;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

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
  const code = (body: Record<string, unknown>) =>
    (body.code ?? body.errorCode) as string | undefined;

  const mk = async (
    label: string,
    unit: string,
    level: SecurityAccessLevel,
    keys: string[],
    skills: Partial<Record<SecurityPrivilege, SecurityAccessLevel>>,
    employee: Record<string, unknown>,
    forTenant = tenantId,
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
      data: Object.entries(skills).map(([privilege, accessLevel]) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey: ENTITY_KEYS.SKILLS,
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
    fixtures = new DbFixtures(prisma, 'wsr');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wsr');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unitA = await fixtures.createBusinessUnit(tenantId, org);
    const unitB = await fixtures.createBusinessUnit(tenantId, org, 'other');
    levelId = (
      await prisma.employeeLevel.create({
        data: {
          tenantId,
          code: `L-${suffix}`,
          name: `Level ${suffix}`,
          rank: 1,
        },
        select: { id: true },
      })
    ).id;
    titleId = (
      await prisma.designation.create({
        data: { tenantId, name: `Title ${suffix}` },
        select: { id: true },
      })
    ).id;
    profileId = (
      await prisma.workProfile.create({
        data: { tenantId, key: `p-${suffix}`, name: `Profile ${suffix}` },
        select: { id: true },
      })
    ).id;

    const self = ['employees.read', 'skills.read'];
    const mgr = ['employees.read', 'employees.update', 'skills.read'];
    const hr = [...mgr, 'skills.manage', 'employees.export'];
    const rd = { [P.READ]: S.SELF };
    ana = await mk('ana', unitA, S.SELF, self, rd, {
      employeeLevelId: levelId,
      designationId: titleId,
      hireDate: new Date('2020-01-01'),
    });
    bo = await mk('bo', unitA, S.SELF, self, rd, {
      employeeLevelId: levelId,
      hireDate: daysAgo(10),
    });
    await mk('cy', unitB, S.SELF, self, rd, {
      employeeLevelId: levelId,
      hireDate: new Date('2020-01-01'),
    });
    maya = await mk('maya', unitA, S.BUSINESS_UNIT, mgr, rd, {}, tenantId, [
      P.READ,
      P.WRITE,
    ]);
    hana = await mk(
      'hana',
      unitA,
      S.TENANT,
      hr,
      { [P.READ]: S.TENANT, [P.MANAGE]: S.TENANT },
      {},
      tenantId,
      [P.READ, P.WRITE],
    );
    await prisma.employeeWorkProfileAssignment.create({
      data: {
        tenantId,
        employeeId: emp.bo,
        profileId,
        effectiveFrom: new Date('2026-01-01'),
      },
    });
    // Cy held the profile once, but the assignment ended long ago: its
    // requirements must not reach Cy today.
    await prisma.employeeWorkProfileAssignment.create({
      data: {
        tenantId,
        employeeId: emp.cy,
        profileId,
        effectiveFrom: new Date('2025-01-01'),
        effectiveTo: new Date('2025-06-30'),
      },
    });
    const other = await fixtures.createTenant('wsrx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      S.TENANT,
      hr,
      { [P.READ]: S.TENANT, [P.MANAGE]: S.TENANT },
      {},
      other.id,
      [P.READ, P.WRITE],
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
      await attempt('requirements', () =>
        prisma.skillRequirement.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employee skills', () =>
        prisma.employeeSkill.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('definitions', () =>
        prisma.skillDefinition.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('profile assignments', () =>
        prisma.employeeWorkProfileAssignment.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('profiles', () =>
        prisma.workProfile.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('designations', () =>
        prisma.designation.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('levels', () =>
        prisma.employeeLevel.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    // A cleanup failure is reported, never swallowed.
    if (failures.length) throw new Error(failures.join('\n'));
  });

  let pythonId: string;
  let weldingId: string;
  let sqlId: string;
  let pythonReqId: string;
  let weldingReqId: string;

  const requirement = (body: object) =>
    call(hana, 'post', '/skill-requirements', body);

  describe('requirements', () => {
    it('HR defines skills, then requirements on a level, a job title and a work profile', async () => {
      pythonId = (await call(hana, 'post', '/skills', { name: 'Python' })).body
        .skill.id;
      weldingId = (await call(hana, 'post', '/skills', { name: 'Welding' }))
        .body.skill.id;
      sqlId = (await call(hana, 'post', '/skills', { name: 'SQL' })).body.skill
        .id;

      const py = await requirement({
        skillId: pythonId,
        targetType: 'EMPLOYEE_LEVEL',
        targetId: levelId,
        minRank: 3,
        graceDays: 0,
      });
      expect(py.status).toBe(201);
      expect(py.body.requirement).toMatchObject({
        skillName: 'Python',
        targetName: `Level ${suffix}`,
        minRank: 3,
        minLabel: 'Competent',
        isMandatory: true,
        graceDays: 0,
      });
      pythonReqId = py.body.requirement.id;

      const weld = await requirement({
        skillId: weldingId,
        targetType: 'EMPLOYEE_LEVEL',
        targetId: levelId,
        minRank: 2,
        graceDays: 30,
      });
      expect(weld.status).toBe(201);
      weldingReqId = weld.body.requirement.id;
      // Backdate the start so the 30-day grace for a long-serving person has ended.
      await prisma.skillRequirement.update({
        where: { id: weldingReqId },
        data: { createdAt: daysAgo(60) },
      });

      expect(
        (
          await requirement({
            skillId: sqlId,
            targetType: 'JOB_TITLE',
            targetId: titleId,
            minRank: 2,
            isMandatory: false,
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await requirement({
            skillId: sqlId,
            targetType: 'WORK_PROFILE',
            targetId: profileId,
            minRank: 3,
            graceDays: 0,
          })
        ).status,
      ).toBe(201);
    });

    it('refuses bad input field by field, a duplicate, an unknown target and a foreign skill', async () => {
      const level = await requirement({
        skillId: pythonId,
        targetType: 'JOB_TITLE',
        targetId: titleId,
        minRank: 9,
      });
      expect(level.status).toBe(400);
      expect(level.body.fieldErrors?.[0]?.field).toBe('minRank');
      const dup = await requirement({
        skillId: pythonId,
        targetType: 'EMPLOYEE_LEVEL',
        targetId: levelId,
        minRank: 2,
      });
      expect(dup.status).toBe(409);
      expect(code(dup.body)).toBe('SKILL_REQUIREMENT_DUPLICATE');
      const target = await requirement({
        skillId: pythonId,
        targetType: 'WORK_PROFILE',
        targetId: randomUUID(),
        minRank: 2,
      });
      expect(target.status).toBe(400);
      expect(target.body.fieldErrors?.[0]?.field).toBe('targetId');
      const extra = await requirement({
        skillId: pythonId,
        targetType: 'JOB_TITLE',
        targetId: titleId,
        minRank: 2,
        tenantId: otherTenantId,
      });
      expect(extra.status).toBe(400);
      // The other tenant can name neither this tenant's skill nor its level.
      const outsiderLevel = await prisma.employeeLevel.create({
        data: {
          tenantId: otherTenantId,
          code: `X-${suffix}`,
          name: `X ${suffix}`,
          rank: 1,
        },
        select: { id: true },
      });
      const foreignSkill = await call(outsider, 'post', '/skill-requirements', {
        skillId: pythonId,
        targetType: 'EMPLOYEE_LEVEL',
        targetId: outsiderLevel.id,
        minRank: 2,
      });
      expect(foreignSkill.status).toBe(400);
      expect(code(foreignSkill.body)).toBe('SKILL_REQUIREMENT_UNKNOWN_SKILL');
      const outsiderSkill = await call(outsider, 'post', '/skills', {
        name: 'Python',
      });
      const foreignTarget = await call(
        outsider,
        'post',
        '/skill-requirements',
        {
          skillId: outsiderSkill.body.skill.id,
          targetType: 'EMPLOYEE_LEVEL',
          targetId: levelId,
          minRank: 2,
        },
      );
      expect(foreignTarget.status).toBe(400);
      expect(code(foreignTarget.body)).toBe('SKILL_REQUIREMENT_UNKNOWN_TARGET');
    });

    it('readers read requirements; only managers write; the other tenant sees and touches nothing', async () => {
      const list = await call(
        maya,
        'get',
        `/skill-requirements?targetType=EMPLOYEE_LEVEL&targetId=${levelId}`,
      );
      expect(list.status).toBe(200);
      expect(list.body.requirements).toHaveLength(2);
      expect(list.body.canManage).toBe(false);
      expect(
        (
          await call(ana, 'post', '/skill-requirements', {
            skillId: pythonId,
            targetType: 'JOB_TITLE',
            targetId: titleId,
            minRank: 1,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call(maya, 'patch', `/skill-requirements/${pythonReqId}`, {
            minRank: 1,
          })
        ).status,
      ).toBe(403);
      expect(
        (await call(outsider, 'get', '/skill-requirements')).body.requirements,
      ).toEqual([]);
      expect(
        (
          await call(outsider, 'patch', `/skill-requirements/${pythonReqId}`, {
            minRank: 1,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await call(
            outsider,
            'post',
            `/skill-requirements/${pythonReqId}/archive`,
          )
        ).status,
      ).toBe(404);
    });

    it('update, archive and restore are audited with before and after', async () => {
      const upd = await call(
        hana,
        'patch',
        `/skill-requirements/${weldingReqId}`,
        { graceDays: 31 },
      );
      expect(upd.status).toBe(200);
      expect(upd.body.requirement.graceDays).toBe(31);
      await call(hana, 'patch', `/skill-requirements/${weldingReqId}`, {
        graceDays: 30,
      });
      const arch = await call(
        hana,
        'post',
        `/skill-requirements/${weldingReqId}/archive`,
      );
      expect(arch.body.requirement.isArchived).toBe(true);
      expect(
        (
          await call(
            hana,
            'post',
            `/skill-requirements/${weldingReqId}/archive`,
          )
        ).status,
      ).toBe(409);
      const hidden = await call(
        maya,
        'get',
        `/skill-requirements?includeArchived=true&targetId=${levelId}`,
      );
      expect(hidden.body.requirements).toHaveLength(1);
      expect(
        (
          await call(
            hana,
            'post',
            `/skill-requirements/${weldingReqId}/restore`,
          )
        ).body.requirement.isArchived,
      ).toBe(false);
      const audit = await prisma.auditLog.findMany({
        where: {
          tenantId,
          entityType: 'SkillRequirement',
          entityId: weldingReqId,
        },
        orderBy: { createdAt: 'asc' },
        select: { action: true, beforeSnapshot: true, afterSnapshot: true },
      });
      expect(audit.map((a) => a.action)).toEqual([
        'SKILL_REQUIREMENT_CREATED',
        'SKILL_REQUIREMENT_UPDATED',
        'SKILL_REQUIREMENT_UPDATED',
        'SKILL_REQUIREMENT_ARCHIVED',
        'SKILL_REQUIREMENT_RESTORED',
      ]);
      expect((audit[1].beforeSnapshot as { graceDays: number }).graceDays).toBe(
        30,
      );
      expect((audit[1].afterSnapshot as { graceDays: number }).graceDays).toBe(
        31,
      );
    });
  });

  describe('matrix', () => {
    type Cell = {
      skillName: string;
      status: string;
      gap: number | null;
      heldLabel: string;
      verified: boolean | null;
    };
    type Row = {
      employeeId: string;
      name: string;
      requirements: Cell[];
      summary: Record<string, number>;
    };
    const cells = (row: Row) =>
      Object.fromEntries(row.requirements.map((c) => [c.skillName, c]));

    it('holds: ana has Python at rank 2, verified by HR', async () => {
      const made = await call(hana, 'post', '/employee-skills', {
        employeeId: emp.ana,
        skillId: pythonId,
        proficiencyRank: 2,
        effectiveFrom: '2026-01-01',
      });
      expect(made.status).toBe(201);
      expect(
        (
          await call(
            hana,
            'post',
            `/employee-skills/${made.body.skill.id}/verify`,
          )
        ).status,
      ).toBe(201);
      // Cy once held Python at the top rank, but that ended in 2025: it must
      // not count today, so Cy stays MISSING below.
      const lapsed = await call(hana, 'post', '/employee-skills', {
        employeeId: emp.cy,
        skillId: pythonId,
        proficiencyRank: 5,
        effectiveFrom: '2025-01-01',
        effectiveTo: '2025-06-30',
      });
      expect(lapsed.status).toBe(201);
    });

    it('HR sees the hand-calculated gaps for everyone on the level', async () => {
      const res = await call(
        hana,
        'get',
        `/skill-requirements/matrix?employeeLevelId=${levelId}&pageSize=100`,
      );
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(3);
      expect(res.body.outOfScopeCount).toBe(0);
      const byId = new Map<string, Row>(
        res.body.rows.map((r: Row) => [r.employeeId, r]),
      );
      const a = cells(byId.get(emp.ana)!);
      expect(a.Python).toMatchObject({
        status: 'BELOW',
        gap: 1,
        heldLabel: 'Basic',
        verified: true,
      });
      expect(a.Welding).toMatchObject({
        status: 'MISSING',
        gap: null,
        heldLabel: '',
      });
      expect(a.SQL).toMatchObject({ status: 'UNAVAILABLE', gap: null });
      expect(byId.get(emp.ana)!.summary).toEqual({
        met: 0,
        below: 1,
        missing: 1,
        unavailable: 1,
      });
      const b = cells(byId.get(emp.bo)!);
      expect(b.Python).toMatchObject({ status: 'MISSING' });
      expect(b.Welding).toMatchObject({ status: 'UNAVAILABLE' });
      expect(b.SQL).toMatchObject({ status: 'MISSING' });
      const c = cells(byId.get(emp.cy)!);
      expect(c.Python.status).toBe('MISSING');
      expect(c.Welding.status).toBe('MISSING');
      expect(Object.keys(c)).toEqual(['Python', 'Welding']);
    });

    it('a manager sees only their reporting line; people outside are counted, never named', async () => {
      const res = await call(
        maya,
        'get',
        `/skill-requirements/matrix?employeeLevelId=${levelId}`,
      );
      expect(res.body.total).toBe(2);
      expect(res.body.outOfScopeCount).toBe(1);
      expect(res.body.rows.map((r: Row) => r.employeeId).sort()).toEqual(
        [emp.ana, emp.bo].sort(),
      );
      expect(JSON.stringify(res.body)).not.toContain(emp.cy);
    });

    it('an employee sees only their own row', async () => {
      const res = await call(
        ana,
        'get',
        `/skill-requirements/matrix?employeeLevelId=${levelId}`,
      );
      expect(res.body.total).toBe(1);
      expect(res.body.outOfScopeCount).toBe(2);
      expect(res.body.rows).toHaveLength(1);
      expect(res.body.rows[0].employeeId).toBe(emp.ana);
      const boView = await call(bo, 'get', '/skill-requirements/matrix');
      expect(boView.body.rows.map((r: Row) => r.employeeId)).toEqual([emp.bo]);
    });

    it('pagination is cut in the database and covers every in-scope row once', async () => {
      const p1 = await call(
        maya,
        'get',
        `/skill-requirements/matrix?employeeLevelId=${levelId}&pageSize=1&page=1`,
      );
      const p2 = await call(
        maya,
        'get',
        `/skill-requirements/matrix?employeeLevelId=${levelId}&pageSize=1&page=2`,
      );
      const p3 = await call(
        maya,
        'get',
        `/skill-requirements/matrix?employeeLevelId=${levelId}&pageSize=1&page=3`,
      );
      expect(p1.body.rows).toHaveLength(1);
      expect(p2.body.rows).toHaveLength(1);
      expect(p3.body.rows).toHaveLength(0);
      expect(p1.body.total).toBe(2);
      expect(
        new Set([p1.body.rows[0].employeeId, p2.body.rows[0].employeeId]).size,
      ).toBe(2);
      expect(
        (await call(maya, 'get', '/skill-requirements/matrix?pageSize=101'))
          .status,
      ).toBe(400);
    });

    it('the stricter requirement governs when two ask for the same skill', async () => {
      await requirement({
        skillId: pythonId,
        targetType: 'JOB_TITLE',
        targetId: titleId,
        minRank: 4,
      });
      const res = await call(
        hana,
        'get',
        `/skill-requirements/matrix?employeeLevelId=${levelId}&pageSize=100`,
      );
      const a = cells(res.body.rows.find((r: Row) => r.employeeId === emp.ana));
      expect(a.Python).toMatchObject({ status: 'BELOW', gap: 2 });
      // Python still appears once for ana.
      expect(
        res.body.rows
          .find((r: Row) => r.employeeId === emp.ana)
          .requirements.filter((x: Cell) => x.skillName === 'Python'),
      ).toHaveLength(1);
    });

    it('the other tenant sees its own people only', async () => {
      const res = await call(outsider, 'get', '/skill-requirements/matrix');
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain(emp.ana);
      expect(res.body.rows.every((r: Row) => r.requirements.length === 0)).toBe(
        true,
      );
    });
  });

  describe('export', () => {
    it('is for those who may export employees, limited to their reach, and audited', async () => {
      expect(
        (await call(maya, 'get', '/skill-requirements/matrix/export')).status,
      ).toBe(403);
      expect(
        (await call(ana, 'get', '/skill-requirements/matrix/export')).status,
      ).toBe(403);
      const res = await call(
        hana,
        'get',
        `/skill-requirements/matrix/export?employeeLevelId=${levelId}`,
      );
      expect(res.status).toBe(200);
      // ana: Python (strictest), Welding, SQL; bo: Python, Welding, SQL; cy: Python, Welding.
      expect(res.body.lines).toBe(8);
      const rows = (res.body.csv as string).trim().split('\r\n');
      expect(rows).toHaveLength(9);
      expect(rows[0]).toBe(
        'Employee,Skill,Requirement,Minimum level,Held level,Verified,Status,Gap',
      );
      expect(res.body.filename).toMatch(
        /^skills-matrix-\d{4}-\d{2}-\d{2}\.csv$/,
      );
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { tenantId, action: 'SKILL_MATRIX_EXPORTED' },
        select: { actorUserId: true, afterSnapshot: true },
      });
      expect(audit.actorUserId).toBe(hana.id);
      expect((audit.afterSnapshot as { lines: number }).lines).toBe(8);
      // The audit row records the filters and a count, never the rows.
      expect(JSON.stringify(audit.afterSnapshot)).not.toContain('Welding');
    });
  });
});
