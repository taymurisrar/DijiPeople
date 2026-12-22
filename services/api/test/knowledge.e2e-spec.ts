/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped JSON */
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
 * DP-MASTER WP-13.S7: the knowledge base. Real database, real guards, real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: knowledge.manage), amy (an employee in Support), bob (an
 * employee in Finance, in the Ops team, holding a custom role), cy (an employee in no department, team
 * or custom role), outsider (another tenant's HR).
 */
describeWithDatabase()('Knowledge base (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let hana: HttpActor;
  let amy: HttpActor;
  let bob: HttpActor;
  let cy: HttpActor;
  let outsider: HttpActor;
  let supportId: string;
  let financeId: string;
  let otherDeptId: string;
  let teamId: string;
  let bobRoleId: string;
  let itemId: string;
  let otherItemId: string;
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
        entityKey: ENTITY_KEYS.KNOWLEDGE,
        privilege: privilege as SecurityPrivilege,
        accessLevel,
      })),
    });
    return { actor: made.actor, roleId: role.id, employeeId: made.employeeId };
  };

  type Art = { id: string; status: string; [key: string]: any };
  const word = () => `zq${randomUUID().slice(0, 8)}`;
  const fields = (extra: object = {}) => ({
    title: `Article ${word()}`,
    body: 'How to do the thing.',
    audiences: [{ type: 'ALL' }],
    ...extra,
  });
  const draft = async (extra: object = {}) =>
    (await call(hana, 'post', '/knowledge', fields(extra))).body as Art;
  const published = async (extra: object = {}) => {
    const a = await draft(extra);
    const res = await call(hana, 'post', `/knowledge/${a.id}/publish`, {});
    expect(res.status).toBe(201);
    return res.body as Art;
  };
  const hits = async (actor: HttpActor, q: string) =>
    ((await call(actor, 'get', `/knowledge?q=${encodeURIComponent(q)}`)).body
      .items ?? []) as Art[];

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
    fixtures = new DbFixtures(prisma, 'kb');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('kb');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    supportId = (
      await prisma.department.create({
        data: { tenantId, name: `Support ${suffix}` },
        select: { id: true },
      })
    ).id;
    financeId = (
      await prisma.department.create({
        data: { tenantId, name: `Finance ${suffix}` },
        select: { id: true },
      })
    ).id;
    teamId = (
      await prisma.team.create({
        data: { tenantId, name: `Ops ${suffix}`, key: `ops-${suffix}` },
        select: { id: true },
      })
    ).id;
    hana = (
      await mk('hana', unit, tenantId, ['knowledge.read', 'knowledge.manage'], {
        [P.READ]: S.ORGANIZATION,
        [P.MANAGE]: S.ORGANIZATION,
      })
    ).actor;
    amy = (
      await mk(
        'amy',
        unit,
        tenantId,
        ['knowledge.read'],
        { [P.READ]: S.SELF },
        { departmentId: supportId },
      )
    ).actor;
    const bobMade = await mk(
      'bob',
      unit,
      tenantId,
      ['knowledge.read'],
      { [P.READ]: S.SELF },
      { departmentId: financeId },
    );
    bob = bobMade.actor;
    bobRoleId = bobMade.roleId;
    cy = (
      await mk('cy', unit, tenantId, ['knowledge.read'], { [P.READ]: S.SELF })
    ).actor;
    await prisma.teamMember.create({
      data: { tenantId, teamId, userId: bob.id },
    });
    itemId = (
      await prisma.serviceCatalogItem.create({
        data: {
          tenantId,
          name: `Laptop ${suffix}`,
          createdById: hana.id,
        },
        select: { id: true },
      })
    ).id;

    const other = await fixtures.createTenant('kbx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    otherDeptId = (
      await prisma.department.create({
        data: { tenantId: other.id, name: `Theirs ${suffix}` },
        select: { id: true },
      })
    ).id;
    outsider = (
      await mk(
        'outsider',
        unitX,
        other.id,
        ['knowledge.read', 'knowledge.manage'],
        { [P.READ]: S.ORGANIZATION, [P.MANAGE]: S.ORGANIZATION },
      )
    ).actor;
    otherItemId = (
      await prisma.serviceCatalogItem.create({
        data: {
          tenantId: other.id,
          name: `Theirs ${suffix}`,
          createdById: outsider.id,
        },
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
      await attempt('articles', () =>
        prisma.knowledgeArticle.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('catalogue items', () =>
        prisma.serviceCatalogItem.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('team members', () =>
        prisma.teamMember.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('teams', () =>
        prisma.team.deleteMany({ where: { tenantId: tenants } }),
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

  it('1. drafts an article for HR only, and refuses employees', async () => {
    const res = await call(hana, 'post', '/knowledge', fields());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'DRAFT',
      hasDraft: true,
      publishedVersion: null,
      latestVersion: 1,
    });
    expect((await call(amy, 'post', '/knowledge', fields())).status).toBe(403);
    expect((await call(amy, 'get', '/knowledge/manage')).status).toBe(403);
    expect((await call(amy, 'get', '/knowledge/audience-options')).status).toBe(
      403,
    );
    expect((await call(null, 'get', '/knowledge')).status).toBe(401);
  });

  it('2. validates the body and the audience', async () => {
    expect(
      (await call(hana, 'post', '/knowledge', fields({ tenantId }))).status,
    ).toBe(400);
    expect(
      (await call(hana, 'post', '/knowledge', fields({ audiences: [] })))
        .status,
    ).toBe(400);
    expect(
      (await call(hana, 'post', '/knowledge', fields({ title: 'x' }))).status,
    ).toBe(400);
    const missing = await call(
      hana,
      'post',
      '/knowledge',
      fields({ audiences: [{ type: 'TEAM' }] }),
    );
    expect(code(missing.body)).toBe('KNOWLEDGE_AUDIENCE_TARGET_INVALID');
    const foreign = await call(
      hana,
      'post',
      '/knowledge',
      fields({ audiences: [{ type: 'DEPARTMENT', targetId: otherDeptId }] }),
    );
    expect(foreign.status).toBe(400);
    expect(code(foreign.body)).toBe('KNOWLEDGE_AUDIENCE_TARGET_INVALID');
  });

  it('3. keeps a draft out of search and an unaddressed id not found', async () => {
    const w = word();
    const a = await draft({
      title: `Draft ${w}`,
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    expect(await hits(amy, w)).toHaveLength(0);
    const byId = await call(amy, 'get', `/knowledge/${a.id}`);
    expect(byId.status).toBe(404);
    expect(code(byId.body)).toBe('KNOWLEDGE_ARTICLE_NOT_FOUND');
    expect((await call(hana, 'get', `/knowledge/manage/${a.id}`)).status).toBe(
      200,
    );
  });

  it('4. reaches exactly the department, team and role it is addressed to', async () => {
    const w = word();
    await published({
      title: `Dept ${w}`,
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    await published({
      title: `Team ${w}`,
      audiences: [{ type: 'TEAM', targetId: teamId }],
    });
    await published({
      title: `Role ${w}`,
      audiences: [{ type: 'ROLE', targetId: bobRoleId }],
    });
    const titles = async (actor: HttpActor) =>
      (await hits(actor, w)).map((h) => String(h.title).split(' ')[0]).sort();
    expect(await titles(amy)).toEqual(['Dept']);
    expect(await titles(bob)).toEqual(['Role', 'Team']);
    expect(await titles(cy)).toEqual([]);
  });

  it('5. search only matches inside the audience, in title or body, and never leaks existence', async () => {
    const w = word();
    const mine = await published({
      title: `Mine ${w}`,
      body: 'ordinary words',
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    const theirs = await published({
      title: 'Other topic',
      body: `secret ${w} details`,
      audiences: [{ type: 'DEPARTMENT', targetId: financeId }],
    });
    const forAmy = await hits(amy, w);
    expect(forAmy.map((h) => h.id)).toEqual([mine.id]);
    const forBob = await hits(bob, w);
    expect(forBob.map((h) => h.id)).toEqual([theirs.id]);
    expect(forBob[0].excerpt).toContain(w);
    expect(await hits(cy, w)).toHaveLength(0);
    expect((await call(amy, 'get', `/knowledge?q=a`)).body).toMatchObject({
      items: [],
      tooShort: true,
    });
    const upper = await hits(amy, w.toUpperCase());
    expect(upper.map((h) => h.id)).toEqual([mine.id]);
  });

  it('6. publishing freezes a version; an edit opens a draft and readers keep the published one', async () => {
    const w = word();
    const a = await published({ title: `V1 ${w}`, body: 'first body' });
    expect(a).toMatchObject({ status: 'PUBLISHED', publishedVersion: 1 });
    const edit = await call(hana, 'patch', `/knowledge/${a.id}`, {
      title: `V2 ${w}`,
      body: 'second body',
    });
    expect(edit.status).toBe(200);
    expect(edit.body).toMatchObject({
      hasDraft: true,
      publishedVersion: 1,
      latestVersion: 2,
    });
    const read1 = await call(amy, 'get', `/knowledge/${a.id}`);
    expect(read1.body).toMatchObject({
      version: 1,
      title: `V1 ${w}`,
      body: 'first body',
    });
    const again = await call(hana, 'patch', `/knowledge/${a.id}`, {
      body: 'second body, revised',
    });
    expect(again.body.latestVersion).toBe(2);
    const pub = await call(hana, 'post', `/knowledge/${a.id}/publish`, {});
    expect(pub.body).toMatchObject({
      publishedVersion: 2,
      hasDraft: false,
    });
    const versions = pub.body.versions as Art[];
    expect(
      versions.map((v): [number, string] => [
        Number(v.versionNo),
        String(v.state),
      ]),
    ).toEqual([
      [2, 'PUBLISHED'],
      [1, 'SUPERSEDED'],
    ]);
    expect(versions[1].body).toBe('first body');
    const read2 = await call(amy, 'get', `/knowledge/${a.id}`);
    expect(read2.body).toMatchObject({
      version: 2,
      body: 'second body, revised',
    });
    expect((await hits(amy, 'first body')).map((h) => h.id)).not.toContain(
      a.id,
    );
  });

  it('7. a publish needs a draft', async () => {
    const a = await published();
    const res = await call(hana, 'post', `/knowledge/${a.id}/publish`, {});
    expect(res.status).toBe(409);
    expect(code(res.body)).toBe('KNOWLEDGE_STATE_CONFLICT');
    expect(
      (await call(amy, 'post', `/knowledge/${a.id}/publish`, {})).status,
    ).toBe(403);
  });

  it('8. stores markup as inert text and strips control characters', async () => {
    const w = word();
    const a = await published({
      title: `Markup ${w}`,
      body: `<img src=x onerror=alert(1)><script>alert(2)</script>\u0000 ${w}`,
    });
    const read = await call(amy, 'get', `/knowledge/${a.id}`);
    expect(read.body.body).toBe(
      `<img src=x onerror=alert(1)><script>alert(2)</script> ${w}`,
    );
    expect(read.headers['content-type']).toContain('application/json');
  });

  it('9. archiving removes it from readers and freezes it', async () => {
    const w = word();
    const a = await published({ title: `Old ${w}` });
    expect(await hits(amy, w)).toHaveLength(1);
    const res = await call(hana, 'post', `/knowledge/${a.id}/archive`, {});
    expect(res.body.status).toBe('ARCHIVED');
    expect(await hits(amy, w)).toHaveLength(0);
    expect((await call(amy, 'get', `/knowledge/${a.id}`)).status).toBe(404);
    const edit = await call(hana, 'patch', `/knowledge/${a.id}`, {
      title: 'Nope nope',
    });
    expect(code(edit.body)).toBe('KNOWLEDGE_STATE_CONFLICT');
    expect(
      (await call(hana, 'post', `/knowledge/${a.id}/archive`, {})).status,
    ).toBe(409);
  });

  it('10. links to a catalogue item are offered only to readers the article reaches', async () => {
    const a = await published({
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    const link = await call(hana, 'post', `/knowledge/${a.id}/links`, {
      targetType: 'CATALOG_ITEM',
      targetId: itemId,
    });
    expect(link.status).toBe(201);
    expect(link.body.links).toHaveLength(1);
    const dup = await call(hana, 'post', `/knowledge/${a.id}/links`, {
      targetType: 'CATALOG_ITEM',
      targetId: itemId,
    });
    expect(dup.body.links).toHaveLength(1);
    const q = `?targetType=CATALOG_ITEM&targetId=${itemId}`;
    expect(
      (
        (await call(amy, 'get', `/knowledge/linked${q}`)).body.items as Art[]
      ).map((i) => i.id),
    ).toEqual([a.id]);
    expect(
      (await call(bob, 'get', `/knowledge/linked${q}`)).body.items,
    ).toEqual([]);
    const foreign = await call(hana, 'post', `/knowledge/${a.id}/links`, {
      targetType: 'CATALOG_ITEM',
      targetId: otherItemId,
    });
    expect(code(foreign.body)).toBe('KNOWLEDGE_LINK_TARGET_INVALID');
    const unlink = await call(
      hana,
      'delete',
      `/knowledge/${a.id}/links/${link.body.links[0].id}`,
    );
    expect(unlink.body.links).toHaveLength(0);
    expect(
      (await call(amy, 'get', `/knowledge/linked${q}`)).body.items,
    ).toEqual([]);
  });

  it('11. another tenant sees and changes nothing', async () => {
    const w = word();
    const a = await published({ title: `Tenant ${w}` });
    expect(await hits(outsider, w)).toHaveLength(0);
    expect((await call(outsider, 'get', `/knowledge/${a.id}`)).status).toBe(
      404,
    );
    expect(
      (await call(outsider, 'get', `/knowledge/manage/${a.id}`)).status,
    ).toBe(404);
    expect(
      (await call(outsider, 'patch', `/knowledge/${a.id}`, { title: 'Hijack' }))
        .status,
    ).toBe(404);
    expect(
      (await call(outsider, 'post', `/knowledge/${a.id}/publish`, {})).status,
    ).toBe(404);
    expect(
      (await call(outsider, 'post', `/knowledge/${a.id}/archive`, {})).status,
    ).toBe(404);
    const list = await call(outsider, 'get', '/knowledge/manage');
    expect((list.body.items as Art[]).map((i) => i.id)).not.toContain(a.id);
  });

  it('12. changes the audience and category without a new version', async () => {
    const a = await published({
      audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    });
    const res = await call(hana, 'patch', `/knowledge/${a.id}`, {
      category: 'Benefits',
      audiences: [{ type: 'DEPARTMENT', targetId: financeId }],
    });
    expect(res.body).toMatchObject({
      category: 'Benefits',
      latestVersion: 1,
      hasDraft: false,
    });
    expect((await call(amy, 'get', `/knowledge/${a.id}`)).status).toBe(404);
    expect((await call(bob, 'get', `/knowledge/${a.id}`)).status).toBe(200);
    const byCategory = await call(bob, 'get', '/knowledge?category=Benefits');
    expect((byCategory.body.items as Art[]).map((i) => i.id)).toContain(a.id);
  });

  it('13. audits every write', async () => {
    const a = await published();
    await call(hana, 'patch', `/knowledge/${a.id}`, { title: 'Second draft' });
    await call(hana, 'patch', `/knowledge/${a.id}`, { category: 'HR' });
    const link = await call(hana, 'post', `/knowledge/${a.id}/links`, {
      targetType: 'CATALOG_ITEM',
      targetId: itemId,
    });
    await call(
      hana,
      'delete',
      `/knowledge/${a.id}/links/${link.body.links[0].id}`,
    );
    await call(hana, 'post', `/knowledge/${a.id}/archive`, {});
    const actions = (
      await prisma.auditLog.findMany({
        where: { entityId: a.id },
        select: { action: true },
      })
    ).map((r) => r.action);
    expect(actions.sort()).toEqual(
      [
        'KNOWLEDGE_ARTICLE_ARCHIVED',
        'KNOWLEDGE_ARTICLE_CREATED',
        'KNOWLEDGE_ARTICLE_DRAFT_SAVED',
        'KNOWLEDGE_ARTICLE_LINKED',
        'KNOWLEDGE_ARTICLE_PUBLISHED',
        'KNOWLEDGE_ARTICLE_UNLINKED',
        'KNOWLEDGE_ARTICLE_UPDATED',
      ].sort(),
    );
  });
});
