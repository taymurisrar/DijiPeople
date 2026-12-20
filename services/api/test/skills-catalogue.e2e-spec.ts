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
 * DP-MASTER WP-12.S1: the skill catalogue, proficiency scale, held skills linked to a
 * definition, verification by a different person and the reversible legacy mapping.
 * Real database, real guards, real HTTP.
 *
 * Cast: ana, bo (employees, unit A, SELF), cy (employee, unit B), maya (unit A manager),
 * ben (unit B manager), hana (HR, tenant-wide, manages the catalogue), outsider (another
 * tenant, same powers as hana).
 */
describeWithDatabase()('Skill catalogue (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let ana: HttpActor;
  let bo: HttpActor;
  let cy: HttpActor;
  let maya: HttpActor;
  let ben: HttpActor;
  let hana: HttpActor;
  let outsider: HttpActor;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;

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
      employee: {},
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
    fixtures = new DbFixtures(prisma, 'wsk');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wsk');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unitA = await fixtures.createBusinessUnit(tenantId, org);
    const unitB = await fixtures.createBusinessUnit(tenantId, org, 'other');

    const self = ['employees.read', 'skills.read'];
    const mgr = ['employees.read', 'employees.update', 'skills.read'];
    const hr = [...mgr, 'skills.manage'];
    const rd = { [P.READ]: S.SELF };
    ana = await mk('ana', unitA, S.SELF, self, rd);
    bo = await mk('bo', unitA, S.SELF, self, rd);
    cy = await mk('cy', unitB, S.SELF, self, rd);
    const mgrPrivs = [P.READ, P.WRITE];
    maya = await mk(
      'maya',
      unitA,
      S.BUSINESS_UNIT,
      mgr,
      rd,
      tenantId,
      mgrPrivs,
    );
    ben = await mk('ben', unitB, S.BUSINESS_UNIT, mgr, rd, tenantId, mgrPrivs);
    hana = await mk(
      'hana',
      unitA,
      S.TENANT,
      hr,
      { [P.READ]: S.TENANT, [P.MANAGE]: S.TENANT },
      tenantId,
      mgrPrivs,
    );
    const other = await fixtures.createTenant('wskx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      S.TENANT,
      hr,
      { [P.READ]: S.TENANT, [P.MANAGE]: S.TENANT },
      other.id,
      mgrPrivs,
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
      await attempt('mapping batches', () =>
        prisma.skillMappingBatch.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employee skills', () =>
        prisma.employeeSkill.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('definitions', () =>
        prisma.skillDefinition.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('scales', () =>
        prisma.skillProficiencyScale.deleteMany({
          where: { tenantId: tenants },
        }),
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

  let pythonId: string;
  let sqlId: string;
  let anaSkillId: string;

  describe('catalogue', () => {
    it('HR defines a skill; a second spelling of the same name is a 409', async () => {
      const made = await call(hana, 'post', '/skills', {
        name: ' Python ',
        category: 'Engineering',
      });
      expect(made.status).toBe(201);
      expect(made.body.skill).toMatchObject({
        key: 'python',
        name: 'Python',
        category: 'Engineering',
        isArchived: false,
      });
      pythonId = made.body.skill.id;
      const dup = await call(hana, 'post', '/skills', { name: 'PYTHON' });
      expect(dup.status).toBe(409);
      expect(code(dup.body)).toBe('SKILL_DEFINITION_DUPLICATE');
      const sql = await call(hana, 'post', '/skills', { name: 'SQL' });
      sqlId = sql.body.skill.id;
    });

    it('a manager and an employee can read the catalogue but not change it', async () => {
      for (const actor of [ana, maya]) {
        const list = await call(actor, 'get', '/skills');
        expect(list.status).toBe(200);
        expect(list.body.skills.map((s: { key: string }) => s.key)).toEqual([
          'python',
          'sql',
        ]);
        // How many people hold a skill is administrative: not shown to readers.
        expect(list.body.skills[0]).not.toHaveProperty('heldCount');
        expect(list.body.canManage).toBe(false);
      }
      expect((await call(ana, 'post', '/skills', { name: 'Go' })).status).toBe(
        403,
      );
      expect(
        (await call(maya, 'patch', `/skills/${pythonId}`, { name: 'X' }))
          .status,
      ).toBe(403);
      expect(
        (await call(maya, 'put', '/skills/scale', { levels: [] })).status,
      ).toBe(403);
      const hrList = await call(hana, 'get', '/skills');
      expect(hrList.body.skills[0].heldCount).toBe(0);
    });

    it('rejects unknown fields and bad input field by field', async () => {
      const extra = await call(hana, 'post', '/skills', {
        name: 'Rust',
        tenantId: otherTenantId,
      });
      expect(extra.status).toBe(400);
      const empty = await call(hana, 'post', '/skills', { name: '   ' });
      expect(empty.status).toBe(400);
    });

    it('another tenant sees none of it and cannot touch it', async () => {
      const list = await call(outsider, 'get', '/skills');
      expect(list.body.skills).toEqual([]);
      expect(
        (await call(outsider, 'patch', `/skills/${pythonId}`, { name: 'Z' }))
          .status,
      ).toBe(404);
      expect(
        (await call(outsider, 'post', `/skills/${pythonId}/archive`)).status,
      ).toBe(404);
      // The same name is free in their own catalogue: uniqueness is per tenant.
      expect(
        (await call(outsider, 'post', '/skills', { name: 'Python' })).status,
      ).toBe(201);
    });

    it('edits keep the key; archive and restore are audited and reversible', async () => {
      const renamed = await call(hana, 'patch', `/skills/${pythonId}`, {
        name: 'Python 3',
        description: 'Scripting',
      });
      expect(renamed.status).toBe(200);
      expect(renamed.body.skill).toMatchObject({
        key: 'python',
        name: 'Python 3',
      });
      const archived = await call(hana, 'post', `/skills/${sqlId}/archive`);
      expect(archived.body.skill.isArchived).toBe(true);
      expect(
        (await call(hana, 'post', `/skills/${sqlId}/archive`)).status,
      ).toBe(409);
      const hidden = await call(ana, 'get', '/skills');
      expect(hidden.body.skills.map((s: { key: string }) => s.key)).toEqual([
        'python',
      ]);
      // A reader cannot ask for archived ones; the manager can.
      const readerAsk = await call(ana, 'get', '/skills?includeArchived=true');
      expect(readerAsk.body.skills).toHaveLength(1);
      const all = await call(hana, 'get', '/skills?includeArchived=true');
      expect(all.body.skills).toHaveLength(2);
      const restored = await call(hana, 'post', `/skills/${sqlId}/restore`);
      expect(restored.body.skill.isArchived).toBe(false);
      const audit = await prisma.auditLog.findMany({
        where: { tenantId, entityType: 'SkillDefinition', entityId: sqlId },
        orderBy: { createdAt: 'asc' },
        select: { action: true, beforeSnapshot: true, afterSnapshot: true },
      });
      expect(audit.map((a) => a.action)).toEqual([
        'SKILL_DEFINITION_CREATED',
        'SKILL_DEFINITION_ARCHIVED',
        'SKILL_DEFINITION_RESTORED',
      ]);
      expect(
        (audit[1].beforeSnapshot as { isArchived: boolean }).isArchived,
      ).toBe(false);
      expect(
        (audit[1].afterSnapshot as { isArchived: boolean }).isArchived,
      ).toBe(true);
    });
  });

  describe('proficiency scale', () => {
    it('starts as the five-level default and accepts a tenant scale', async () => {
      const initial = await call(ana, 'get', '/skills/scale');
      expect(initial.body.isDefault).toBe(true);
      expect(initial.body.levels).toHaveLength(5);
      const bad = await call(hana, 'put', '/skills/scale', {
        levels: [
          { rank: 1, label: 'Same', mapsTo: 'BEGINNER' },
          { rank: 2, label: 'same', mapsTo: 'EXPERT' },
        ],
      });
      expect(bad.status).toBe(400);
      expect(code(bad.body)).toBe('SKILL_SCALE_INVALID');
      expect(bad.body.fieldErrors?.[0]?.field).toBe('levels.1.label');
      const set = await call(hana, 'put', '/skills/scale', {
        levels: [
          { rank: 1, label: 'Low', mapsTo: 'BEGINNER' },
          { rank: 2, label: 'Mid', mapsTo: 'ADVANCED' },
          { rank: 3, label: 'High', mapsTo: 'EXPERT' },
        ],
      });
      expect(set.status).toBe(200);
      const after = await call(ana, 'get', '/skills/scale');
      expect(after.body.isDefault).toBe(false);
      expect(after.body.levels.map((l: { label: string }) => l.label)).toEqual([
        'Low',
        'Mid',
        'High',
      ]);
      // The other tenant keeps its own (default) scale.
      expect(
        (await call(outsider, 'get', '/skills/scale')).body.isDefault,
      ).toBe(true);
    });
  });

  describe('held skills', () => {
    it('a scoped manager records a catalogue skill at a scale level', async () => {
      const made = await call(maya, 'post', '/employee-skills', {
        employeeId: emp.ana,
        skillId: pythonId,
        proficiencyRank: 2,
        effectiveFrom: '2026-01-01',
      });
      expect(made.status).toBe(201);
      expect(made.body.skill).toMatchObject({
        skill: 'python',
        displayName: 'Python 3',
        skillId: pythonId,
        proficiency: 'ADVANCED',
        proficiencyRank: 2,
        proficiencyLabel: 'Mid',
        verificationStatus: 'UNVERIFIED',
      });
      anaSkillId = made.body.skill.id;
    });

    it('refuses an out-of-scope person, an unknown level and a foreign or archived skill', async () => {
      const outOfScope = await call(maya, 'post', '/employee-skills', {
        employeeId: emp.cy,
        skillId: pythonId,
        proficiencyRank: 1,
        effectiveFrom: '2026-01-01',
      });
      expect(outOfScope.status).toBe(404);
      const level = await call(maya, 'post', '/employee-skills', {
        employeeId: emp.bo,
        skillId: pythonId,
        proficiencyRank: 9,
        effectiveFrom: '2026-01-01',
      });
      expect(level.status).toBe(400);
      expect(level.body.fieldErrors?.[0]?.field).toBe('proficiencyRank');
      const outsiderEmp = await prisma.employee.findFirstOrThrow({
        where: { tenantId: otherTenantId },
        select: { id: true },
      });
      const foreign = await call(outsider, 'post', '/employee-skills', {
        employeeId: outsiderEmp.id,
        skillId: pythonId,
        proficiencyRank: 1,
        effectiveFrom: '2026-01-01',
      });
      expect(foreign.status).toBe(400);
      expect(code(foreign.body)).toBe('EMPLOYEE_SKILL_UNKNOWN_DEFINITION');
      await call(hana, 'post', `/skills/${sqlId}/archive`);
      const archived = await call(maya, 'post', '/employee-skills', {
        employeeId: emp.bo,
        skillId: sqlId,
        proficiencyRank: 1,
        effectiveFrom: '2026-01-01',
      });
      expect(archived.status).toBe(400);
      expect(code(archived.body)).toBe('EMPLOYEE_SKILL_ARCHIVED_DEFINITION');
      await call(hana, 'post', `/skills/${sqlId}/restore`);
    });

    it('the employee reads their own skills with the scale label and never writes them', async () => {
      const mine = await call(ana, 'get', '/employee-skills/me');
      expect(mine.status).toBe(200);
      expect(mine.body.canManage).toBe(false);
      expect(mine.body.skills).toHaveLength(1);
      expect(mine.body.skills[0].proficiencyLabel).toBe('Mid');
      const own = await call(ana, 'post', '/employee-skills', {
        employeeId: emp.ana,
        skillId: pythonId,
        proficiencyRank: 3,
        effectiveFrom: '2026-02-01',
      });
      expect(own.status).toBe(403);
      // bo reads nothing of ana's.
      const boMine = await call(bo, 'get', '/employee-skills/me');
      expect(boMine.body.skills).toEqual([]);
    });

    it('a manager outside the reporting scope sees no row and cannot verify it', async () => {
      const list = await call(
        ben,
        'get',
        `/employee-skills?employeeId=${emp.ana}`,
      );
      expect(list.body.skills).toEqual([]);
      expect(
        (await call(ben, 'post', `/employee-skills/${anaSkillId}/verify`))
          .status,
      ).toBe(404);
    });

    it('verification needs someone else; a level change makes it unverified again', async () => {
      const verified = await call(
        maya,
        'post',
        `/employee-skills/${anaSkillId}/verify`,
      );
      expect(verified.status).toBe(201);
      expect(verified.body.skill.verificationStatus).toBe('VERIFIED');
      const regraded = await call(
        maya,
        'patch',
        `/employee-skills/${anaSkillId}`,
        {
          proficiencyRank: 3,
        },
      );
      expect(regraded.body.skill).toMatchObject({
        proficiencyLabel: 'High',
        proficiency: 'EXPERT',
        verificationStatus: 'UNVERIFIED',
      });
      // Maya's own record, recorded by HR: she cannot verify it herself.
      const own = await call(hana, 'post', '/employee-skills', {
        employeeId: emp.maya,
        skillId: pythonId,
        proficiencyRank: 1,
        effectiveFrom: '2026-01-01',
      });
      expect(own.status).toBe(201);
      const self = await call(
        maya,
        'post',
        `/employee-skills/${own.body.skill.id}/verify`,
      );
      expect(self.status).toBe(403);
      expect(code(self.body)).toBe('EMPLOYEE_SKILL_SELF_VERIFICATION');
      expect(
        (
          await call(
            hana,
            'post',
            `/employee-skills/${own.body.skill.id}/verify`,
          )
        ).status,
      ).toBe(201);
    });

    it('expiring ends the window, audited, and refuses an end before the start', async () => {
      const before = await call(
        maya,
        'post',
        `/employee-skills/${anaSkillId}/expire`,
        {
          effectiveTo: '2025-12-31',
        },
      );
      expect(before.status).toBe(400);
      const expired = await call(
        maya,
        'post',
        `/employee-skills/${anaSkillId}/expire`,
        {
          effectiveTo: '2026-06-30',
        },
      );
      expect(expired.status).toBe(201);
      expect(expired.body.skill.effectiveTo).toBe('2026-06-30');
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId,
          entityId: anaSkillId,
          action: 'EMPLOYEE_SKILL_EXPIRED',
        },
        select: { beforeSnapshot: true, afterSnapshot: true },
      });
      expect(
        (audit.beforeSnapshot as { effectiveTo: unknown }).effectiveTo,
      ).toBeNull();
      expect((audit.afterSnapshot as { effectiveTo: string }).effectiveTo).toBe(
        '2026-06-30',
      );
    });

    it('a scale that would drop a level in use is refused', async () => {
      const shrink = await call(hana, 'put', '/skills/scale', {
        levels: [
          { rank: 1, label: 'Low', mapsTo: 'BEGINNER' },
          { rank: 2, label: 'High', mapsTo: 'EXPERT' },
        ],
      });
      expect(shrink.status).toBe(409);
      expect(code(shrink.body)).toBe('SKILL_SCALE_LEVEL_IN_USE');
    });
  });

  describe('legacy free-text mapping', () => {
    let batchId: string;
    let legacyId: string;

    it('a free-text row is listed as unmapped, mapped in bulk and reversed exactly', async () => {
      const legacy = await call(maya, 'post', '/employee-skills', {
        employeeId: emp.bo,
        skill: 'PY',
        proficiency: 'BEGINNER',
        effectiveFrom: '2026-01-01',
      });
      expect(legacy.status).toBe(201);
      legacyId = legacy.body.skill.id;
      expect(legacy.body.skill.skillId).toBeNull();
      expect(legacy.body.skill.proficiencyRank).toBe(1);

      expect((await call(maya, 'get', '/skills/legacy')).status).toBe(403);
      const unmapped = await call(hana, 'get', '/skills/legacy');
      expect(unmapped.body.unmapped).toEqual([{ legacyKey: 'py', count: 1 }]);

      // The other tenant holds its own free-text 'py' row; it must not be mappable onto
      // THIS tenant's definition, and must stay exactly as it was.
      const foreignRow = await call(outsider, 'post', '/employee-skills', {
        employeeId: emp.outsider,
        skill: 'py',
        proficiency: 'BEGINNER',
        effectiveFrom: '2026-01-01',
      });
      expect(foreignRow.status).toBe(201);
      expect(
        (
          await call(outsider, 'post', '/skills/legacy/map', {
            legacyKey: 'py',
            skillId: pythonId,
          })
        ).status,
      ).toBe(404);
      expect(
        await prisma.employeeSkill.findFirstOrThrow({
          where: { id: foreignRow.body.skill.id },
          select: { skill: true, skillId: true },
        }),
      ).toEqual({ skill: 'py', skillId: null });
      const mapped = await call(hana, 'post', '/skills/legacy/map', {
        legacyKey: 'py',
        skillId: pythonId,
      });
      expect(mapped.status).toBe(201);
      expect(mapped.body.mapped).toBe(1);
      batchId = mapped.body.batchId;
      const row = await prisma.employeeSkill.findFirstOrThrow({
        where: { id: legacyId },
        select: { skill: true, skillId: true, displayName: true },
      });
      expect(row).toEqual({
        skill: 'python',
        skillId: pythonId,
        displayName: 'Python 3',
      });

      const reversed = await call(
        hana,
        'post',
        `/skills/legacy/${batchId}/reverse`,
      );
      expect(reversed.status).toBe(201);
      expect(reversed.body.restored).toBe(1);
      const back = await prisma.employeeSkill.findFirstOrThrow({
        where: { id: legacyId },
        select: { skill: true, skillId: true, displayName: true },
      });
      expect(back).toEqual({ skill: 'py', skillId: null, displayName: 'PY' });
      expect(
        (await call(hana, 'post', `/skills/legacy/${batchId}/reverse`)).status,
      ).toBe(409);
      const audit = await prisma.auditLog.findMany({
        where: { tenantId, entityId: batchId },
        orderBy: { createdAt: 'asc' },
        select: { action: true },
      });
      expect(audit.map((a) => a.action)).toEqual([
        'SKILL_LEGACY_MAPPED',
        'SKILL_LEGACY_MAPPING_REVERSED',
      ]);
    });

    it('definitions still point at the row when held: heldCount counts them', async () => {
      const list = await call(hana, 'get', '/skills');
      const python = list.body.skills.find(
        (s: { id: string }) => s.id === pythonId,
      );
      expect(python.heldCount).toBe(2);
    });
  });

  it('cy (unit B, SELF) sees only an empty own list and the catalogue', async () => {
    const mine = await call(cy, 'get', '/employee-skills/me');
    expect(mine.body.skills).toEqual([]);
    expect((await call(cy, 'get', '/skills')).status).toBe(200);
  });
});
