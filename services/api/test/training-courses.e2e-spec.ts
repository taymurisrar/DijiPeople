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
 * DP-MASTER WP-12.S3: the training catalogue. Courses, immutable versions, content
 * references, audience targeting, skill outcomes. Real database, real guards, real HTTP.
 *
 * Cast (all one tenant unless stated): hana (HR, manages training), ana (level L1, team T1,
 * site S1), bo (level L2, team T2), cy (no level, no team, no site), maya (a manager who can
 * read training, not manage), outsider (another tenant's HR).
 *
 * Hand-calculated audience table, who sees which PUBLISHED course:
 *   open (no audience) .............. ana bo cy maya
 *   level L1 ........................ ana
 *   role sa-bo-<suffix> ............. bo
 *   team T2 ......................... bo
 *   site S1 ......................... ana
 *   level L2 + team T1 (alternatives) ana bo
 */
describeWithDatabase()('Training catalogue (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let levelA: string;
  let levelB: string;
  let teamA: string;
  let teamB: string;
  let siteA: string;
  let docId: string;
  let foreignDocId: string;
  let ana: HttpActor;
  let bo: HttpActor;
  let cy: HttpActor;
  let maya: HttpActor;
  let hana: HttpActor;
  let outsider: HttpActor;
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
    fixtures = new DbFixtures(prisma, 'wtc');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wtc');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    const mkLevel = async (code: string, rank: number, forTenant: string) =>
      (
        await prisma.employeeLevel.create({
          data: {
            tenantId: forTenant,
            code: `${code}-${suffix}`,
            name: `${code} ${suffix}`,
            rank,
          },
          select: { id: true },
        })
      ).id;
    levelA = await mkLevel('L1', 1, tenantId);
    levelB = await mkLevel('L2', 2, tenantId);
    const mkTeam = async (key: string) =>
      (
        await prisma.team.create({
          data: {
            tenantId,
            name: `Team ${key} ${suffix}`,
            key: `${key}-${suffix}`,
          },
          select: { id: true },
        })
      ).id;
    teamA = await mkTeam('t1');
    teamB = await mkTeam('t2');
    siteA = (
      await prisma.location.create({
        data: {
          tenantId,
          name: `Site ${suffix}`,
          city: 'Doha',
          state: 'Doha',
          country: 'Qatar',
        },
        select: { id: true },
      })
    ).id;
    docId = (
      await prisma.document.create({
        data: {
          tenantId,
          originalFileName: 'safety.pdf',
          title: 'Safety guide',
        },
        select: { id: true },
      })
    ).id;

    const reader = ['training.read'];
    const read = { [P.READ]: S.SELF };
    ana = await mk('ana', unit, reader, read, {
      employeeLevelId: levelA,
      teamId: teamA,
      locationId: siteA,
    });
    bo = await mk('bo', unit, reader, read, {
      employeeLevelId: levelB,
      teamId: teamB,
    });
    cy = await mk('cy', unit, reader, read, {});
    maya = await mk('maya', unit, reader, read, {});
    hana = await mk(
      'hana',
      unit,
      ['training.read', 'training.manage', 'skills.read', 'skills.manage'],
      { [P.READ]: S.TENANT, [P.MANAGE]: S.TENANT },
      {},
      tenantId,
      S.TENANT,
    );
    // HR also needs the skills entity to define a skill for the outcome tests.
    const hanaRole = await prisma.role.findFirstOrThrow({
      where: { tenantId, key: `sa-hana-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: [P.READ, P.MANAGE].map((privilege) => ({
        tenantId,
        roleId: hanaRole.id,
        entityKey: ENTITY_KEYS.SKILLS,
        privilege,
        accessLevel: S.TENANT,
      })),
    });

    const other = await fixtures.createTenant('wtcx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      ['training.read', 'training.manage'],
      { [P.READ]: S.TENANT, [P.MANAGE]: S.TENANT },
      {},
      other.id,
      S.TENANT,
    );
    foreignDocId = (
      await prisma.document.create({
        data: { tenantId: other.id, originalFileName: 'theirs.pdf' },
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
      await attempt('version skills', () =>
        prisma.trainingVersionSkill.deleteMany({
          where: { tenantId: tenants },
        }),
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
      await attempt('documents', () =>
        prisma.document.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('skills', () =>
        prisma.skillDefinition.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('teams', () =>
        prisma.team.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('locations', () =>
        prisma.location.deleteMany({ where: { tenantId: tenants } }),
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

  const ids = async (actor: HttpActor, q = '') => {
    const res = await call(actor, 'get', `/training/courses?pageSize=100${q}`);
    expect(res.status).toBe(200);
    return res.body.courses.map((c: { key: string }) => c.key).sort();
  };
  const create = (title: string, extra: object = {}) =>
    call(hana, 'post', '/training/courses', {
      title,
      content: [
        { kind: 'VIDEO_LINK', title: 'Intro', url: 'https://example.com/v/1' },
      ],
      ...extra,
    });
  const publish = (courseId: string, versionId: string) =>
    call(
      hana,
      'post',
      `/training/courses/${courseId}/versions/${versionId}/publish`,
    );
  const publishNew = async (title: string, audience?: object) => {
    const made = await create(title, audience ? { audience } : {});
    expect(made.status).toBe(201);
    expect((await publish(made.body.id, made.body.versionId)).status).toBe(201);
    return made.body as { id: string; versionId: string };
  };

  let fireId: string;
  let fireV1: string;
  let skillId: string;

  describe('authoring', () => {
    it('HR creates a course with a document, a video link, an audience and a skill outcome', async () => {
      skillId = (await call(hana, 'post', '/skills', { name: 'Fire safety' }))
        .body.skill.id;
      const res = await call(hana, 'post', '/training/courses', {
        title: 'Fire Safety Basics',
        category: 'Safety',
        summary: 'What to do when the alarm sounds.',
        durationMinutes: 45,
        audience: { levelIds: [levelA] },
        content: [
          { kind: 'DOCUMENT', title: 'Guide', documentId: docId },
          {
            kind: 'VIDEO_LINK',
            title: 'Walkthrough',
            url: 'https://example.com/v/fire',
          },
        ],
        skillOutcomes: [{ skillId, targetRank: 3 }],
      });
      expect(res.status).toBe(201);
      fireId = res.body.id;
      fireV1 = res.body.versionId;
      const detail = await call(hana, 'get', `/training/courses/${fireId}`);
      expect(detail.status).toBe(200);
      expect(detail.body.course).toMatchObject({
        key: 'fire-safety-basics',
        category: 'Safety',
        isArchived: false,
        publishedVersion: null,
        versionCount: 1,
      });
      expect(detail.body.versions[0]).toMatchObject({
        versionNumber: 1,
        status: 'DRAFT',
        durationMinutes: 45,
        audience: {
          levelIds: [levelA],
          roleKeys: [],
          teamIds: [],
          locationIds: [],
        },
        skillOutcomes: [{ skillId, skillName: 'Fire safety', targetRank: 3 }],
      });
      expect(
        detail.body.versions[0].content.map(
          (c: {
            position: number;
            kind: string;
            documentName: string | null;
          }) => [c.position, c.kind, c.documentName],
        ),
      ).toEqual([
        [1, 'DOCUMENT', 'Safety guide'],
        [2, 'VIDEO_LINK', null],
      ]);
    });

    it('refuses a duplicate title, a bad link, foreign or archived references and mass assignment', async () => {
      const dup = await create('fire safety basics');
      expect(dup.status).toBe(409);
      expect(code(dup.body)).toBe('TRAINING_COURSE_DUPLICATE');

      const http = await create('Plain Http', {
        content: [
          { kind: 'EXTERNAL_LINK', title: 'x', url: 'http://example.com' },
        ],
      });
      expect(http.status).toBe(400);
      expect(code(http.body)).toBe('TRAINING_CONTENT_INVALID');
      const script = await create('Script Link', {
        content: [
          { kind: 'EXTERNAL_LINK', title: 'x', url: 'javascript:alert(1)' },
        ],
      });
      expect(script.status).toBe(400);

      const foreignDoc = await create('Foreign Doc', {
        content: [{ kind: 'DOCUMENT', title: 'x', documentId: foreignDocId }],
      });
      expect(foreignDoc.status).toBe(400);
      expect(code(foreignDoc.body)).toBe('TRAINING_DOCUMENT_UNAVAILABLE');

      const foreignLevel = await prisma.employeeLevel.create({
        data: {
          tenantId: otherTenantId,
          code: `F-${suffix}`,
          name: 'F',
          rank: 1,
        },
        select: { id: true },
      });
      const lvl = await create('Foreign Level', {
        audience: { levelIds: [foreignLevel.id] },
      });
      expect(lvl.status).toBe(400);
      expect(lvl.body.fieldErrors?.[0]?.field).toBe('audience.levelIds');

      const rank = await create('Rank Too High', {
        skillOutcomes: [{ skillId, targetRank: 6 }],
      });
      expect(rank.status).toBe(400);
      expect(code(rank.body)).toBe('TRAINING_SKILL_LEVEL_INVALID');

      const mass = await create('Mass Assign', {
        tenantId: otherTenantId,
        publishedVersionId: randomUUID(),
      });
      expect(mass.status).toBe(400);

      // Nothing from the refused attempts was left behind.
      expect(
        await prisma.trainingCourse.count({
          where: {
            tenantId,
            key: {
              in: [
                'plain-http',
                'script-link',
                'foreign-doc',
                'foreign-level',
                'rank-too-high',
                'mass-assign',
              ],
            },
          },
        }),
      ).toBe(0);
    });

    it('cannot publish an empty course and cannot reference an archived skill or document', async () => {
      const empty = await call(hana, 'post', '/training/courses', {
        title: 'Empty Course',
      });
      expect(empty.status).toBe(201);
      const refused = await publish(empty.body.id, empty.body.versionId);
      expect(refused.status).toBe(400);
      expect(code(refused.body)).toBe('TRAINING_CONTENT_REQUIRED');

      const archived = (
        await call(hana, 'post', '/skills', { name: 'Old skill' })
      ).body.skill.id;
      await call(hana, 'post', `/skills/${archived}/archive`);
      const res = await call(
        hana,
        'patch',
        `/training/courses/${empty.body.id}/versions/${empty.body.versionId}`,
        { skillOutcomes: [{ skillId: archived, targetRank: 1 }] },
      );
      expect(res.status).toBe(400);
      expect(code(res.body)).toBe('TRAINING_SKILL_UNKNOWN');

      // A document archived after it was added blocks publishing until replaced.
      const doc = await prisma.document.create({
        data: { tenantId, originalFileName: 'gone.pdf' },
        select: { id: true },
      });
      await call(
        hana,
        'patch',
        `/training/courses/${empty.body.id}/versions/${empty.body.versionId}`,
        { content: [{ kind: 'DOCUMENT', title: 'g', documentId: doc.id }] },
      );
      await prisma.document.update({
        where: { id: doc.id },
        data: { isArchived: true },
      });
      const blocked = await publish(empty.body.id, empty.body.versionId);
      expect(blocked.status).toBe(400);
      expect(code(blocked.body)).toBe('TRAINING_DOCUMENT_UNAVAILABLE');
    });
  });

  describe('visibility and audience', () => {
    it('a draft is invisible to everyone but a manager, by list, search and id', async () => {
      expect(await ids(ana)).toEqual([]);
      expect(await ids(ana, '&q=fire')).toEqual([]);
      expect(
        (await call(ana, 'get', `/training/courses/${fireId}`)).status,
      ).toBe(404);
      expect(await ids(hana, '&q=fire')).toEqual(['fire-safety-basics']);
    });

    it('publishing v1 shows it to its audience only, and a hidden course answers like a missing one', async () => {
      expect((await publish(fireId, fireV1)).status).toBe(201);
      expect(await ids(ana)).toEqual(['fire-safety-basics']);
      expect(await ids(bo)).toEqual([]);
      expect(await ids(bo, '&q=fire')).toEqual([]);
      expect(await ids(cy)).toEqual([]);
      const seen = await call(ana, 'get', `/training/courses/${fireId}`);
      expect(seen.status).toBe(200);
      expect(seen.body.canManage).toBe(false);
      // The employee reads the published version without the audience definition.
      expect(seen.body.versions).toHaveLength(1);
      expect(seen.body.versions[0].audience).toBeUndefined();
      const hidden = await call(bo, 'get', `/training/courses/${fireId}`);
      const missing = await call(
        bo,
        'get',
        `/training/courses/${randomUUID()}`,
      );
      expect(hidden.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(hidden.body.message).toBe(missing.body.message);
    });

    it('each audience dimension matches exactly the people in the hand-calculated table', async () => {
      await publishNew('Open Course');
      await publishNew('Role Course', { roleKeys: [`sa-bo-${suffix}`] });
      await publishNew('Team Course', { teamIds: [teamB] });
      await publishNew('Site Course', { locationIds: [siteA] });
      await publishNew('Alternatives Course', {
        levelIds: [levelB],
        teamIds: [teamA],
      });
      // ana: level L1, team T1, site S1.
      expect(await ids(ana)).toEqual([
        'alternatives-course',
        'fire-safety-basics',
        'open-course',
        'site-course',
      ]);
      // bo: level L2, team T2, role sa-bo.
      expect(await ids(bo)).toEqual([
        'alternatives-course',
        'open-course',
        'role-course',
        'team-course',
      ]);
      // cy: nothing but the open course. maya the same.
      expect(await ids(cy)).toEqual(['open-course']);
      expect(await ids(maya)).toEqual(['open-course']);
      // Search narrows inside the audience, never past it.
      expect(await ids(cy, '&q=role')).toEqual([]);
      expect(await ids(bo, '&q=role')).toEqual(['role-course']);
      // The function and the filter agree on the detail read too.
      const roleCourse = await prisma.trainingCourse.findFirstOrThrow({
        where: { tenantId, key: 'role-course' },
        select: { id: true },
      });
      expect(
        (await call(bo, 'get', `/training/courses/${roleCourse.id}`)).status,
      ).toBe(200);
      expect(
        (await call(ana, 'get', `/training/courses/${roleCourse.id}`)).status,
      ).toBe(404);
    });

    it('pages in the database and reports the true total', async () => {
      const first = await call(
        hana,
        'get',
        '/training/courses?pageSize=2&page=1',
      );
      const third = await call(
        hana,
        'get',
        '/training/courses?pageSize=2&page=3',
      );
      expect(first.body.total).toBeGreaterThanOrEqual(6);
      expect(first.body.courses).toHaveLength(2);
      expect(third.body.total).toBe(first.body.total);
      expect(third.body.courses.length).toBeGreaterThanOrEqual(1);
      const none = await call(hana, 'get', '/training/courses?pageSize=101');
      expect(none.status).toBe(400);
    });
  });

  describe('versions', () => {
    let v2: string;

    it('a published version is immutable and a revision is a new draft copied from it', async () => {
      const edit = await call(
        hana,
        'patch',
        `/training/courses/${fireId}/versions/${fireV1}`,
        { title: 'Changed' },
      );
      expect(edit.status).toBe(409);
      expect(code(edit.body)).toBe('TRAINING_VERSION_IMMUTABLE');
      const again = await publish(fireId, fireV1);
      expect(again.status).toBe(409);

      const made = await call(
        hana,
        'post',
        `/training/courses/${fireId}/versions`,
      );
      expect(made.status).toBe(201);
      v2 = made.body.versionId;
      const second = await call(
        hana,
        'post',
        `/training/courses/${fireId}/versions`,
      );
      expect(second.status).toBe(409);
      expect(code(second.body)).toBe('TRAINING_DRAFT_EXISTS');

      const copy = await prisma.trainingCourseVersion.findFirstOrThrow({
        where: { id: v2 },
        select: {
          versionNumber: true,
          status: true,
          title: true,
          audienceLevelIds: true,
          content: { select: { position: true } },
          skillOutcomes: { select: { targetRank: true } },
        },
      });
      expect(copy).toMatchObject({
        versionNumber: 2,
        status: 'DRAFT',
        title: 'Fire Safety Basics',
        audienceLevelIds: [levelA],
      });
      expect(copy.content).toHaveLength(2);
      expect(copy.skillOutcomes).toEqual([{ targetRank: 3 }]);
    });

    it('editing the draft never changes what v1 teaches, and publishing v2 moves new readers only', async () => {
      const edit = await call(
        hana,
        'patch',
        `/training/courses/${fireId}/versions/${v2}`,
        {
          title: 'Fire Safety Basics 2027',
          content: [
            {
              kind: 'EXTERNAL_LINK',
              title: 'Updated',
              url: 'https://example.com/new',
            },
          ],
        },
      );
      expect(edit.status).toBe(200);
      // v1 and the employee's view are untouched while v2 is a draft.
      const v1 = await prisma.trainingCourseVersion.findFirstOrThrow({
        where: { id: fireV1 },
        select: {
          title: true,
          status: true,
          content: { select: { kind: true } },
        },
      });
      expect(v1.title).toBe('Fire Safety Basics');
      expect(v1.status).toBe('PUBLISHED');
      expect(v1.content.map((c) => c.kind).sort()).toEqual([
        'DOCUMENT',
        'VIDEO_LINK',
      ]);
      const before = await call(ana, 'get', `/training/courses/${fireId}`);
      expect(before.body.versions[0]).toMatchObject({
        versionNumber: 1,
        title: 'Fire Safety Basics',
      });

      expect((await publish(fireId, v2)).status).toBe(201);
      const after = await call(ana, 'get', `/training/courses/${fireId}`);
      expect(after.body.versions[0]).toMatchObject({
        versionNumber: 2,
        title: 'Fire Safety Basics 2027',
      });
      // v1 still exists, still published, still readable by its id for a pinned assignment.
      const manager = await call(hana, 'get', `/training/courses/${fireId}`);
      expect(
        manager.body.versions.map(
          (v: { versionNumber: number; status: string }) => [
            v.versionNumber,
            v.status,
          ],
        ),
      ).toEqual([
        [2, 'PUBLISHED'],
        [1, 'PUBLISHED'],
      ]);
      expect(manager.body.course.publishedVersion.versionNumber).toBe(2);
      const stored = await prisma.trainingCourse.findFirstOrThrow({
        where: { id: fireId },
        select: { publishedVersionId: true },
      });
      expect(stored.publishedVersionId).toBe(v2);
    });

    it('a version id from another course or another tenant is not found', async () => {
      const other = await publishNew('Another Course');
      expect(
        (
          await call(
            hana,
            'patch',
            `/training/courses/${other.id}/versions/${fireV1}`,
            { title: 'x' },
          )
        ).status,
      ).toBe(404);
      expect((await publish(other.id, fireV1)).status).toBe(404);
    });
  });

  describe('archive, permissions and isolation', () => {
    it('archives, hides from employees, restores, and refuses repeats and revisions while archived', async () => {
      const made = await publishNew('Archive Me');
      expect(await ids(cy)).toContain('archive-me');
      expect(
        (await call(hana, 'post', `/training/courses/${made.id}/archive`))
          .status,
      ).toBe(201);
      expect(await ids(cy)).not.toContain('archive-me');
      expect(
        (await call(cy, 'get', `/training/courses/${made.id}`)).status,
      ).toBe(404);
      expect(await ids(hana)).not.toContain('archive-me');
      expect(
        (
          await call(
            hana,
            'get',
            '/training/courses?pageSize=100&includeArchived=true',
          )
        ).body.courses.map((c: { key: string }) => c.key),
      ).toContain('archive-me');
      const twice = await call(
        hana,
        'post',
        `/training/courses/${made.id}/archive`,
      );
      expect(twice.status).toBe(409);
      const revise = await call(
        hana,
        'post',
        `/training/courses/${made.id}/versions`,
      );
      expect(revise.status).toBe(409);
      expect(code(revise.body)).toBe('TRAINING_COURSE_ARCHIVED');
      expect(
        (await call(hana, 'post', `/training/courses/${made.id}/restore`))
          .status,
      ).toBe(201);
      expect(await ids(cy)).toContain('archive-me');
      // Never deleted: the rows are still there.
      expect(
        await prisma.trainingCourse.count({ where: { id: made.id } }),
      ).toBe(1);
    });

    it('employees and managers without training.manage are refused every write; anonymous is 401', async () => {
      const target = `/training/courses/${fireId}`;
      for (const actor of [ana, maya]) {
        expect(
          (await call(actor, 'post', '/training/courses', { title: 'Nope' }))
            .status,
        ).toBe(403);
        expect(
          (await call(actor, 'patch', target, { category: 'x' })).status,
        ).toBe(403);
        expect((await call(actor, 'post', `${target}/versions`)).status).toBe(
          403,
        );
        expect((await call(actor, 'post', `${target}/archive`)).status).toBe(
          403,
        );
        expect(
          (await call(actor, 'post', `${target}/versions/${fireV1}/publish`))
            .status,
        ).toBe(403);
      }
      expect((await call(null, 'get', '/training/courses')).status).toBe(401);
      expect(
        await prisma.trainingCourse.count({ where: { tenantId, key: 'nope' } }),
      ).toBe(0);
    });

    it('the other tenant sees, reads and changes nothing here, and its own catalogue is separate', async () => {
      expect(await ids(outsider)).toEqual([]);
      for (const res of [
        await call(outsider, 'get', `/training/courses/${fireId}`),
        await call(outsider, 'patch', `/training/courses/${fireId}`, {
          category: 'x',
        }),
        await call(outsider, 'post', `/training/courses/${fireId}/versions`),
        await call(outsider, 'post', `/training/courses/${fireId}/archive`),
        await call(
          outsider,
          'post',
          `/training/courses/${fireId}/versions/${fireV1}/publish`,
        ),
      ]) {
        expect(res.status).toBe(404);
      }
      const theirs = await call(outsider, 'post', '/training/courses', {
        title: 'Fire Safety Basics',
      });
      expect(theirs.status).toBe(201);
      const stillOurs = await prisma.trainingCourse.findFirstOrThrow({
        where: { id: fireId },
        select: { category: true, isArchived: true },
      });
      expect(stillOurs).toEqual({ category: 'Safety', isArchived: false });
    });

    it('every state change is audited with before and after', async () => {
      const rows = await prisma.auditLog.findMany({
        where: { tenantId, entityType: 'TrainingCourse', entityId: fireId },
        select: { action: true, beforeSnapshot: true, afterSnapshot: true },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows.map((r) => r.action)).toEqual([
        'TRAINING_COURSE_CREATED',
        'TRAINING_VERSION_PUBLISHED',
        'TRAINING_VERSION_CREATED',
        'TRAINING_VERSION_UPDATED',
        'TRAINING_VERSION_PUBLISHED',
      ]);
      expect(rows[0].beforeSnapshot).toBeNull();
      const last = rows[4];
      expect(
        (last.beforeSnapshot as { publishedVersion: { versionNumber: number } })
          .publishedVersion.versionNumber,
      ).toBe(1);
      expect(
        (last.afterSnapshot as { publishedVersion: { versionNumber: number } })
          .publishedVersion.versionNumber,
      ).toBe(2);
    });
  });
});
