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
 * DP-MASTER WP-11.S4: the competency framework and role competency profiles. Real database,
 * real guards, real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: competencies read and manage, employees at tenant
 * level), ana (reads the framework and her own gap; employees SELF), bo (a colleague, employees
 * SELF), nope (no competencies keys at all), outsider (another tenant's HR).
 */
describeWithDatabase()('Competency framework (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let hana: HttpActor;
  let ana: HttpActor;
  let bo: HttpActor;
  let nope: HttpActor;
  let outsider: HttpActor;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;

  let skillId: string;
  let archivedSkillId: string;
  let foreignSkillId: string;
  let levelId: string;
  let profileId: string;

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
    employee: object = {},
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys,
      level,
      privileges: [P.READ],
      employee,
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
        entityKey: ENTITY_KEYS.COMPETENCIES,
        privilege: privilege as SecurityPrivilege,
        accessLevel,
      })),
    });
    return made.actor;
  };

  const ladder = (n: number, tag = '') =>
    Array.from({ length: n }, (_, i) => ({
      rank: i + 1,
      label: `Level ${i + 1}${tag}`,
      descriptor: `Works at level ${i + 1}${tag}.`,
    }));

  const newCompetency = async (extra: object = {}) =>
    call(hana, 'post', '/competencies', {
      name: `Focus ${randomUUID().slice(0, 6)}`,
      levels: ladder(4),
      ...extra,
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
    await app.listen(0);
    prisma = app.get(PrismaService);
    fixtures = new DbFixtures(prisma, 'wcp');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wcp');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    const level = await prisma.employeeLevel.create({
      data: { tenantId, code: `L-${suffix}`, name: 'Senior', rank: 3 },
      select: { id: true },
    });
    levelId = level.id;
    const read = ['competencies.read'];
    hana = await mk(
      'hana',
      unit,
      [...read, 'competencies.manage'],
      { [P.READ]: S.TENANT, [P.MANAGE]: S.TENANT },
      tenantId,
      S.TENANT,
    );
    ana = await mk('ana', unit, read, { [P.READ]: S.SELF }, tenantId, S.SELF, {
      employeeLevelId: levelId,
    });
    bo = await mk('bo', unit, read, { [P.READ]: S.SELF });
    nope = await mk('nope', unit, [], {});

    const other = await fixtures.createTenant('wcpx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      [...read, 'competencies.manage'],
      { [P.READ]: S.TENANT, [P.MANAGE]: S.TENANT },
      other.id,
      S.TENANT,
    );

    const skill = await prisma.skillDefinition.create({
      data: { tenantId, key: `empathy-${suffix}`, name: 'Empathy' },
      select: { id: true },
    });
    skillId = skill.id;
    archivedSkillId = (
      await prisma.skillDefinition.create({
        data: {
          tenantId,
          key: `old-${suffix}`,
          name: 'Old',
          isArchived: true,
        },
        select: { id: true },
      })
    ).id;
    foreignSkillId = (
      await prisma.skillDefinition.create({
        data: { tenantId: other.id, key: `theirs-${suffix}`, name: 'Theirs' },
        select: { id: true },
      })
    ).id;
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
      await attempt('profiles', () =>
        prisma.roleCompetencyProfile.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('levels', () =>
        prisma.competencyLevel.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('competencies', () =>
        prisma.competency.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('held skills', () =>
        prisma.employeeSkill.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('skills', () =>
        prisma.skillDefinition.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('assignments', () =>
        prisma.employeeWorkProfileAssignment.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('work profiles', () =>
        prisma.workProfile.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('levels of employees', () =>
        prisma.employeeLevel.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    if (failures.length) {
      throw new Error(`cleanup failed:\n${failures.join('\n')}`);
    }
  });

  describe('defining competencies', () => {
    it('creates one with version 1 descriptors, linked to a catalogue skill', async () => {
      const res = await newCompetency({
        name: `Empathy ${suffix}`,
        skillId,
        description: 'Understands the customer.',
      });
      expect(res.status).toBe(201);
      expect(res.body.competency).toMatchObject({
        currentVersion: 1,
        skillId,
        skillName: 'Empathy',
        isArchived: false,
      });
      expect(res.body.competency.levels).toHaveLength(4);
    });

    it('audits the creation with an after snapshot', async () => {
      const made = await newCompetency();
      const rows = await prisma.auditLog.findMany({
        where: {
          tenantId,
          action: 'COMPETENCY_CREATED',
          entityId: made.body.competency.id,
        },
      });
      expect(rows).toHaveLength(1);
    });

    it('refuses a duplicate name however it is spelled', async () => {
      const first = await newCompetency({ name: `Same ${suffix}` });
      expect(first.status).toBe(201);
      const again = await newCompetency({ name: `  same   ${suffix}  ` });
      expect(again.status).toBe(409);
      expect(code(again.body)).toBe('COMPETENCY_KEY_TAKEN');
    });

    it('rejects a ladder with a gap, a blank descriptor, or the wrong size', async () => {
      const gapped = await newCompetency({
        levels: [ladder(3)[0], ladder(3)[2]],
      });
      expect(gapped.status).toBe(400);
      expect(code(gapped.body)).toBe('COMPETENCY_LEVELS_INVALID');
      const blank = await newCompetency({
        levels: [ladder(2)[0], { rank: 2, label: 'Two', descriptor: '  ' }],
      });
      expect(blank.status).toBe(400);
      const one = await newCompetency({ levels: ladder(1) });
      expect(one.status).toBe(400);
    });

    it('links only to a catalogue skill of this tenant that is not archived', async () => {
      const unknown = await newCompetency({ skillId: randomUUID() });
      expect(unknown.status).toBe(400);
      expect(code(unknown.body)).toBe('COMPETENCY_UNKNOWN_SKILL');
      const theirs = await newCompetency({ skillId: foreignSkillId });
      expect(theirs.status).toBe(400);
      expect(code(theirs.body)).toBe('COMPETENCY_UNKNOWN_SKILL');
      const old = await newCompetency({ skillId: archivedSkillId });
      expect(old.status).toBe(400);
      expect(code(old.body)).toBe('COMPETENCY_ARCHIVED_SKILL');
    });

    it('refuses unknown fields and a tenantId from the client', async () => {
      const res = await newCompetency({ tenantId: otherTenantId });
      expect(res.status).toBe(400);
    });

    it('requires the manage permission', async () => {
      const res = await call(ana, 'post', '/competencies', {
        name: 'Nope',
        levels: ladder(2),
      });
      expect(res.status).toBe(403);
      const none = await call(nope, 'get', '/competencies');
      expect(none.status).toBe(403);
      const anon = await call(null, 'get', '/competencies');
      expect(anon.status).toBe(401);
    });
  });

  describe('versioned descriptors', () => {
    it('publishes a new version and keeps the old one readable and unchanged', async () => {
      const made = await newCompetency({ name: `Versions ${suffix}` });
      const id = made.body.competency.id as string;
      const publish = await call(hana, 'put', `/competencies/${id}/levels`, {
        levels: ladder(4, ' v2'),
      });
      expect(publish.status).toBe(200);
      expect(publish.body.competency.currentVersion).toBe(2);
      const detail = await call(hana, 'get', `/competencies/${id}`);
      expect(detail.status).toBe(200);
      expect(detail.body.competency.levels[0].label).toBe('Level 1 v2');
      const versions = detail.body.versions as Array<{
        version: number;
        isCurrent: boolean;
        levels: Array<{ label: string }>;
      }>;
      expect(versions.map((v) => v.version)).toEqual([2, 1]);
      expect(versions.find((v) => v.version === 1)?.levels[0].label).toBe(
        'Level 1',
      );
      expect(versions.find((v) => v.version === 2)?.isCurrent).toBe(true);
      const rows = await prisma.competencyLevel.count({
        where: { competencyId: id },
      });
      expect(rows).toBe(8);
    });

    it('refuses to publish descriptors that are already current', async () => {
      const made = await newCompetency();
      const id = made.body.competency.id as string;
      const same = await call(hana, 'put', `/competencies/${id}/levels`, {
        levels: ladder(4),
      });
      expect(same.status).toBe(409);
      expect(code(same.body)).toBe('COMPETENCY_LEVELS_UNCHANGED');
    });

    it('refuses to shrink the ladder under a role profile that needs the top rung', async () => {
      const made = await newCompetency();
      const id = made.body.competency.id as string;
      const profile = await call(hana, 'post', '/competencies/profiles', {
        competencyId: id,
        targetType: 'EMPLOYEE_LEVEL',
        targetId: levelId,
        requiredRank: 4,
      });
      expect(profile.status).toBe(201);
      const shrink = await call(hana, 'put', `/competencies/${id}/levels`, {
        levels: ladder(3),
      });
      expect(shrink.status).toBe(409);
      expect(code(shrink.body)).toBe('COMPETENCY_LEVELS_PROFILE_CONFLICT');
    });

    it('audits the publication with before and after', async () => {
      const made = await newCompetency();
      const id = made.body.competency.id as string;
      await call(hana, 'put', `/competencies/${id}/levels`, {
        levels: ladder(4, ' b'),
      });
      const row = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId,
          action: 'COMPETENCY_LEVELS_PUBLISHED',
          entityId: id,
        },
      });
      expect(row.beforeSnapshot).toBeTruthy();
      expect(row.afterSnapshot).toBeTruthy();
    });
  });

  describe('archiving', () => {
    it('hides an archived competency from readers, shows it to managers on request', async () => {
      const made = await newCompetency({ name: `Hide ${suffix}` });
      const id = made.body.competency.id as string;
      expect(
        (await call(hana, 'post', `/competencies/${id}/archive`)).status,
      ).toBe(201);
      const listed = await call(ana, 'get', '/competencies');
      expect(
        listed.body.competencies.map((c: { id: string }) => c.id),
      ).not.toContain(id);
      const asked = await call(
        ana,
        'get',
        '/competencies?includeArchived=true',
      );
      expect(
        asked.body.competencies.map((c: { id: string }) => c.id),
      ).not.toContain(id);
      const mgr = await call(hana, 'get', '/competencies?includeArchived=true');
      expect(mgr.body.competencies.map((c: { id: string }) => c.id)).toContain(
        id,
      );
      const twice = await call(hana, 'post', `/competencies/${id}/archive`);
      expect(twice.status).toBe(409);
      expect(code(twice.body)).toBe('COMPETENCY_STATE');
      const edit = await call(hana, 'patch', `/competencies/${id}`, {
        name: 'Renamed',
      });
      expect(edit.status).toBe(409);
      expect(code(edit.body)).toBe('COMPETENCY_ARCHIVED');
      expect(
        (await call(hana, 'post', `/competencies/${id}/restore`)).status,
      ).toBe(201);
    });
  });

  describe('role profiles and the gap', () => {
    let competencyId: string;

    beforeAll(async () => {
      const made = await newCompetency({
        name: `Gap ${suffix}`,
        skillId,
      });
      competencyId = made.body.competency.id;
    });

    it('sets what a level expects and refuses a duplicate or an unknown rung', async () => {
      const ok = await call(hana, 'post', '/competencies/profiles', {
        competencyId,
        targetType: 'EMPLOYEE_LEVEL',
        targetId: levelId,
        requiredRank: 3,
      });
      expect(ok.status).toBe(201);
      profileId = ok.body.profile.id;
      expect(ok.body.profile).toMatchObject({
        targetName: 'Senior',
        requiredRank: 3,
      });
      const dup = await call(hana, 'post', '/competencies/profiles', {
        competencyId,
        targetType: 'EMPLOYEE_LEVEL',
        targetId: levelId,
        requiredRank: 2,
      });
      expect(dup.status).toBe(409);
      expect(code(dup.body)).toBe('COMPETENCY_PROFILE_DUPLICATE');
      const rung = await call(hana, 'post', '/competencies/profiles', {
        competencyId,
        targetType: 'WORK_PROFILE',
        targetId: randomUUID(),
        requiredRank: 9,
      });
      expect(rung.status).toBe(400);
      expect(code(rung.body)).toBe('COMPETENCY_PROFILE_UNKNOWN_TARGET');
    });

    it('refuses a rung the competency does not have', async () => {
      const res = await call(
        hana,
        'patch',
        `/competencies/profiles/${profileId}`,
        {
          requiredRank: 9,
        },
      );
      expect(res.status).toBe(400);
      expect(code(res.body)).toBe('COMPETENCY_PROFILE_RANK_UNKNOWN');
    });

    it('says NOT_EVIDENCED, never zero, when the person holds no such skill', async () => {
      const res = await call(ana, 'get', '/competencies/gap');
      expect(res.status).toBe(200);
      expect(res.body.employee.isSelf).toBe(true);
      const row = res.body.rows.find(
        (r: { competencyId: string }) => r.competencyId === competencyId,
      );
      expect(row).toMatchObject({
        status: 'NOT_EVIDENCED',
        gap: null,
        heldRank: null,
        requiredRank: 3,
        requiredLabel: 'Level 3',
      });
      expect(res.body.summary.notEvidenced).toBeGreaterThanOrEqual(1);
    });

    it('reports BELOW by the number of rungs, then MET once the skill is held', async () => {
      const held = await prisma.employeeSkill.create({
        data: {
          tenantId,
          employeeId: emp.ana,
          skill: `empathy-${suffix}`,
          displayName: 'Empathy',
          proficiency: 'BEGINNER',
          proficiencyRank: 1,
          verificationStatus: 'VERIFIED',
          effectiveFrom: new Date('2024-01-01'),
          skillId,
        },
        select: { id: true },
      });
      const below = await call(ana, 'get', '/competencies/gap');
      const row = below.body.rows.find(
        (r: { competencyId: string }) => r.competencyId === competencyId,
      );
      expect(row).toMatchObject({
        status: 'BELOW',
        gap: 2,
        heldRank: 1,
        verified: true,
      });
      await prisma.employeeSkill.update({
        where: { id: held.id },
        data: { proficiencyRank: 4, proficiency: 'EXPERT' },
      });
      const met = await call(ana, 'get', '/competencies/gap');
      expect(
        met.body.rows.find(
          (r: { competencyId: string }) => r.competencyId === competencyId,
        ),
      ).toMatchObject({ status: 'MET', gap: 0, heldRank: 4 });
    });

    it('lets the higher expectation of a work profile govern', async () => {
      const wp = await prisma.workProfile.create({
        data: { tenantId, key: `wp-${suffix}`, name: 'Care' },
        select: { id: true },
      });
      await prisma.employeeWorkProfileAssignment.create({
        data: {
          tenantId,
          employeeId: emp.ana,
          profileId: wp.id,
          effectiveFrom: new Date('2024-01-01'),
        },
      });
      const set = await call(hana, 'post', '/competencies/profiles', {
        competencyId,
        targetType: 'WORK_PROFILE',
        targetId: wp.id,
        requiredRank: 4,
      });
      expect(set.status).toBe(201);
      const res = await call(ana, 'get', '/competencies/gap');
      const rows = res.body.rows.filter(
        (r: { competencyId: string }) => r.competencyId === competencyId,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        requiredRank: 4,
        source: 'WORK_PROFILE',
      });
    });

    it('does not rate: no score, rank or percentage appears in the gap', async () => {
      const res = await call(ana, 'get', '/competencies/gap');
      const text = JSON.stringify(res.body).toLowerCase();
      for (const word of ['score', 'rating', 'percent', 'ranking']) {
        expect(text).not.toContain(word);
      }
    });

    it('keeps the gap inside the caller reach', async () => {
      const own = await call(
        ana,
        'get',
        `/competencies/gap?employeeId=${emp.ana}`,
      );
      expect(own.status).toBe(200);
      const peer = await call(
        ana,
        'get',
        `/competencies/gap?employeeId=${emp.bo}`,
      );
      expect(peer.status).toBe(404);
      const back = await call(
        bo,
        'get',
        `/competencies/gap?employeeId=${emp.ana}`,
      );
      expect(back.status).toBe(404);
      const hr = await call(
        hana,
        'get',
        `/competencies/gap?employeeId=${emp.ana}`,
      );
      expect(hr.status).toBe(200);
      expect(hr.body.employee.isSelf).toBe(false);
      const across = await call(
        outsider,
        'get',
        `/competencies/gap?employeeId=${emp.ana}`,
      );
      expect(across.status).toBe(404);
    });

    it('archives and restores a profile once each', async () => {
      const res = await call(
        hana,
        'post',
        `/competencies/profiles/${profileId}/archive`,
      );
      expect(res.status).toBe(201);
      const again = await call(
        hana,
        'post',
        `/competencies/profiles/${profileId}/archive`,
      );
      expect(again.status).toBe(409);
      expect(code(again.body)).toBe('COMPETENCY_PROFILE_STATE');
      const listed = await call(ana, 'get', '/competencies/profiles');
      expect(
        listed.body.profiles.map((p: { id: string }) => p.id),
      ).not.toContain(profileId);
      expect(
        (
          await call(
            hana,
            'post',
            `/competencies/profiles/${profileId}/restore`,
          )
        ).status,
      ).toBe(201);
    });
  });

  describe('tenant isolation', () => {
    it('does not show, edit or publish another tenant competency', async () => {
      const mine = await newCompetency();
      const id = mine.body.competency.id as string;
      const list = await call(outsider, 'get', '/competencies');
      expect(
        list.body.competencies.map((c: { id: string }) => c.id),
      ).not.toContain(id);
      expect((await call(outsider, 'get', `/competencies/${id}`)).status).toBe(
        404,
      );
      expect(
        (await call(outsider, 'patch', `/competencies/${id}`, { name: 'X1' }))
          .status,
      ).toBe(404);
      expect(
        (
          await call(outsider, 'put', `/competencies/${id}/levels`, {
            levels: ladder(2, 'x'),
          })
        ).status,
      ).toBe(404);
      expect(
        (await call(outsider, 'post', `/competencies/${id}/archive`)).status,
      ).toBe(404);
      const profile = await call(outsider, 'post', '/competencies/profiles', {
        competencyId: id,
        targetType: 'EMPLOYEE_LEVEL',
        targetId: levelId,
        requiredRank: 1,
      });
      expect(profile.status).toBe(400);
      expect(code(profile.body)).toBe('COMPETENCY_PROFILE_UNKNOWN_TARGET');
      const own = await call(hana, 'get', `/competencies/${id}`);
      expect(own.body.competency.name).toBe(mine.body.competency.name);
    });
  });
});
