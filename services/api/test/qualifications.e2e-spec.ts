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
 * DP-MASTER WP-12.S7: the eligibility gate. A queue may require a verified, unexpired
 * certificate and a completed course before someone is given its work. Real database, real
 * guards, real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR and work lead: certifications and training
 * manage, work items read and write, employees READ and WRITE at tenant level), ana and bo
 * (employees: work items read and write for themselves, certificates read and submit),
 * outsider (another tenant's HR).
 *
 * Queue "Forklift bay" requires the certificate type "Forklift licence" and the course
 * "Safety induction". ana starts with neither, so every way of giving her the queue's work is
 * refused naming both; bo stays unqualified throughout.
 */
describeWithDatabase()('Qualification gate (e2e)', () => {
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
    extra: Array<{
      entityKey: string;
      grants: Partial<Record<SecurityPrivilege, SecurityAccessLevel>>;
    }>,
    forTenant = tenantId,
    level: SecurityAccessLevel = S.SELF,
    privileges: SecurityPrivilege[] = [P.READ, P.WRITE],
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
      data: extra.flatMap((e) =>
        Object.entries(e.grants).map(([privilege, accessLevel]) => ({
          tenantId: forTenant,
          roleId: role.id,
          entityKey: e.entityKey,
          privilege: privilege as SecurityPrivilege,
          accessLevel,
        })),
      ),
    });
    return made.actor;
  };

  let queueId: string;
  let freeQueueId: string;
  let typeId: string;
  let courseId: string;
  let certReq: string;
  let foreignCourse: string;
  let foreignType: string;
  let foreignQueue: string;

  const item = (extra: object = {}) =>
    call(hana, 'post', '/work-items', {
      kind: 'TASK',
      title: `Pallet move ${randomUUID().slice(0, 4)}`,
      queueId,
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
    prisma = app.get(PrismaService);
    fixtures = new DbFixtures(prisma, 'wqg');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wqg');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    const certs = (
      grants: Partial<Record<SecurityPrivilege, SecurityAccessLevel>>,
    ) => ({
      entityKey: ENTITY_KEYS.CERTIFICATIONS,
      grants,
    });
    const training = (
      grants: Partial<Record<SecurityPrivilege, SecurityAccessLevel>>,
    ) => ({
      entityKey: ENTITY_KEYS.TRAINING,
      grants,
    });
    hana = await mk(
      'hana',
      unit,
      [
        'certifications.read',
        'certifications.submit',
        'certifications.manage',
        'training.read',
        'training.manage',
        'training.assign',
        'work-items.read',
        'work-items.write',
      ],
      [
        certs({
          [P.READ]: S.TENANT,
          [P.CREATE]: S.TENANT,
          [P.MANAGE]: S.TENANT,
        }),
        training({
          [P.READ]: S.TENANT,
          [P.MANAGE]: S.TENANT,
          [P.ASSIGN]: S.TENANT,
        }),
      ],
      tenantId,
      S.TENANT,
    );
    const worker = [
      'certifications.read',
      'certifications.submit',
      'training.read',
      'work-items.read',
      'work-items.write',
    ];
    const workerGrants = [
      certs({ [P.READ]: S.SELF, [P.CREATE]: S.SELF }),
      training({ [P.READ]: S.SELF }),
    ];
    // Business-unit reach lets a worker see unowned work waiting in a queue with no team (the
    // claim path); a second unit keeps ana and bo from reading each other.
    const unitB = await fixtures.createBusinessUnit(tenantId, org, 'bu2');
    ana = await mk(
      'ana',
      unit,
      worker,
      workerGrants,
      tenantId,
      S.BUSINESS_UNIT,
    );
    bo = await mk('bo', unitB, worker, workerGrants, tenantId, S.BUSINESS_UNIT);

    const other = await fixtures.createTenant('wqgx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      [
        'certifications.read',
        'certifications.manage',
        'work-items.read',
        'work-items.write',
      ],
      [certs({ [P.READ]: S.TENANT, [P.MANAGE]: S.TENANT })],
      other.id,
      S.TENANT,
    );

    queueId = (
      await prisma.workQueue.create({
        data: { tenantId, key: `forklift-${suffix}`, name: 'Forklift bay' },
        select: { id: true },
      })
    ).id;
    freeQueueId = (
      await prisma.workQueue.create({
        data: { tenantId, key: `free-${suffix}`, name: 'Open desk' },
        select: { id: true },
      })
    ).id;
    foreignQueue = (
      await prisma.workQueue.create({
        data: {
          tenantId: other.id,
          key: `theirs-${suffix}`,
          name: 'Their bay',
        },
        select: { id: true },
      })
    ).id;
    const type = await call(hana, 'post', '/certification-types', {
      name: 'Forklift licence',
      validityMonths: 24,
    });
    typeId = type.body.id;
    foreignType = (
      await call(outsider, 'post', '/certification-types', { name: 'Theirs' })
    ).body.id;
    const make = async (actor: HttpActor, title: string) => {
      const made = await call(actor, 'post', '/training/courses', {
        title,
        content: [
          {
            kind: 'EXTERNAL_LINK',
            title: 'Guide',
            url: 'https://example.com/g',
          },
        ],
      });
      await call(
        actor,
        'post',
        `/training/courses/${made.body.id}/versions/${made.body.versionId}/publish`,
      );
      return made.body.id as string;
    };
    courseId = await make(hana, 'Safety induction');
    foreignCourse = await make(outsider, 'Theirs course');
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
        prisma.qualificationRequirement.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('work items', async () => {
        await prisma.workItemOwnerChange.deleteMany({
          where: { tenantId: tenants },
        });
        await prisma.workItem.deleteMany({ where: { tenantId: tenants } });
      });
      await attempt('queues', () =>
        prisma.workQueue.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('reminders', () =>
        prisma.trainingReminder.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('progress', () =>
        prisma.trainingProgress.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('assignments', () =>
        prisma.trainingAssignment.deleteMany({ where: { tenantId: tenants } }),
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
      await attempt('certificate links', () =>
        prisma.employeeCertification.updateMany({
          where: { tenantId: tenants },
          data: { renewedFromId: null },
        }),
      );
      await attempt('certificates', () =>
        prisma.employeeCertification.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('types', () =>
        prisma.certificationType.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    if (failures.length) throw new Error(failures.join('\n'));
  });

  describe('requirements', () => {
    it('only a certification manager defines them; subjects and queues are tenant-checked; no duplicates', async () => {
      const url = '/qualifications/requirements';
      const body = {
        queueId,
        subjectKind: 'CERTIFICATION_TYPE',
        subjectId: typeId,
      };
      expect((await call(ana, 'post', url, body)).status).toBe(403);
      expect((await call(null, 'post', url, body)).status).toBe(401);
      expect(
        (await call(hana, 'post', url, { ...body, tenantId: otherTenantId }))
          .status,
      ).toBe(400);
      expect(
        (await call(hana, 'post', url, { ...body, subjectKind: 'SKILL' }))
          .status,
      ).toBe(400);
      expect(
        (await call(hana, 'post', url, { ...body, queueId: foreignQueue }))
          .status,
      ).toBe(404);
      expect(
        (await call(hana, 'post', url, { ...body, subjectId: foreignType }))
          .status,
      ).toBe(400);
      expect(
        (
          await call(hana, 'post', url, {
            queueId,
            subjectKind: 'TRAINING_COURSE',
            subjectId: foreignCourse,
          })
        ).status,
      ).toBe(400);
      expect((await call(outsider, 'post', url, body)).status).toBe(404);
      const cert = await call(hana, 'post', url, body);
      expect(cert.status).toBe(201);
      certReq = cert.body.id;
      expect(cert.body).toMatchObject({
        queueName: 'Forklift bay',
        subjectName: 'Forklift licence',
        isActive: true,
      });
      const course = await call(hana, 'post', url, {
        queueId,
        subjectKind: 'TRAINING_COURSE',
        subjectId: courseId,
      });
      expect(course.status).toBe(201);
      expect(course.body.subjectName).toBe('Safety induction');
      const dup = await call(hana, 'post', url, body);
      expect(dup.status).toBe(409);
      expect(code(dup.body)).toBe('QUALIFICATION_REQUIREMENT_EXISTS');
      const list = await call(ana, 'get', url);
      expect(list.status).toBe(200);
      expect(list.body.items).toHaveLength(2);
      expect((await call(outsider, 'get', url)).body.items).toEqual([]);
    });
  });

  describe('the gate refuses every way of giving the queue work to someone unqualified', () => {
    it('creating an item owned by ana, reassigning, claiming and moving in are all refused with what is missing', async () => {
      const refused = await item({ ownerEmployeeId: emp.ana });
      expect(refused.status).toBe(409);
      expect(code(refused.body)).toBe('QUALIFICATION_REQUIRED');
      expect(refused.body.message).toContain('Forklift licence (not held)');
      expect(refused.body.message).toContain('Safety induction (not held)');

      const unowned = await item();
      expect(unowned.status).toBe(201);
      expect(unowned.body.ownerEmployeeId).toBeNull();
      const reassign = await call(
        hana,
        'post',
        `/work-items/${unowned.body.id}/reassign`,
        { ownerEmployeeId: emp.ana },
      );
      expect(reassign.status).toBe(409);
      expect(code(reassign.body)).toBe('QUALIFICATION_REQUIRED');
      const claim = await call(
        ana,
        'post',
        `/work-items/${unowned.body.id}/claim`,
      );
      expect(claim.status).toBe(409);
      expect(code(claim.body)).toBe('QUALIFICATION_REQUIRED');
      expect(
        (await call(bo, 'post', `/work-items/${unowned.body.id}/claim`)).status,
      ).toBe(409);
      expect(
        (
          await prisma.workItem.findFirstOrThrow({
            where: { id: unowned.body.id },
            select: { ownerEmployeeId: true },
          })
        ).ownerEmployeeId,
      ).toBeNull();

      // Work with no queue, or in a queue with no requirements, is not gated.
      const free = await call(hana, 'post', '/work-items', {
        kind: 'TASK',
        title: 'Unqueued',
        ownerEmployeeId: emp.ana,
      });
      expect(free.status).toBe(201);
      const open = await call(hana, 'post', '/work-items', {
        kind: 'TASK',
        title: 'Open desk',
        queueId: freeQueueId,
        ownerEmployeeId: emp.ana,
      });
      expect(open.status).toBe(201);
      // An owned item moving into the gated queue needs its owner to qualify.
      const moved = await call(
        hana,
        'post',
        `/work-items/${free.body.id}/queue`,
        { queueId },
      );
      expect(moved.status).toBe(409);
      expect(code(moved.body)).toBe('QUALIFICATION_REQUIRED');
      expect(
        (
          await prisma.workItem.findFirstOrThrow({
            where: { id: free.body.id },
            select: { queueId: true },
          })
        ).queueId,
      ).toBeNull();
    });

    it('eligibility is readable by the person and by someone in reach, not by others or other tenants', async () => {
      const own = await call(ana, 'get', '/qualifications/eligibility');
      expect(own.status).toBe(200);
      expect(own.body).toMatchObject({ eligible: false });
      expect(own.body.misses.map((m: { reason: string }) => m.reason)).toEqual([
        'MISSING',
        'MISSING',
      ]);
      expect(
        own.body.requirements.map((r: { queueName: string }) => r.queueName),
      ).toEqual(['Forklift bay', 'Forklift bay']);
      expect(
        (
          await call(
            ana,
            'get',
            `/qualifications/eligibility?employeeId=${emp.bo}`,
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await call(
            hana,
            'get',
            `/qualifications/eligibility?employeeId=${emp.ana}&queueId=${queueId}`,
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await call(
            outsider,
            'get',
            `/qualifications/eligibility?employeeId=${emp.ana}`,
          )
        ).status,
      ).toBe(404);
      const free = await call(
        ana,
        'get',
        `/qualifications/eligibility?queueId=${freeQueueId}`,
      );
      expect(free.body).toMatchObject({ eligible: true, misses: [] });
    });
  });

  describe('qualifying', () => {
    it('a pending certificate is not enough; a verified one counts; the course still blocks until completed', async () => {
      const made = await call(ana, 'post', '/certifications', {
        typeId,
        issuedOn: '2026-01-02',
        expiresOn: '2099-12-31',
      });
      expect(made.status).toBe(201);
      const certId = made.body.id;
      const pending = await item({ ownerEmployeeId: emp.ana });
      expect(pending.status).toBe(409);
      expect(pending.body.message).toContain(
        'Forklift licence (awaiting verification)',
      );
      expect(
        (await call(hana, 'post', `/certifications/${certId}/verify`)).status,
      ).toBe(201);
      const half = await item({ ownerEmployeeId: emp.ana });
      expect(half.status).toBe(409);
      expect(half.body.message).not.toContain('Forklift licence');
      expect(half.body.message).toContain('Safety induction (not held)');

      const assigned = await call(hana, 'post', '/training/assignments', {
        courseId,
        employeeIds: [emp.ana],
      });
      expect(assigned.status).toBe(201);
      const assignmentId = assigned.body.results[0].assignmentId;
      const open = await item({ ownerEmployeeId: emp.ana });
      expect(open.body.message).toContain('Safety induction (not completed)');
      const content = await prisma.trainingContentItem.findFirstOrThrow({
        where: { tenantId, version: { courseId } },
        select: { id: true },
      });
      expect(
        (await call(ana, 'post', `/training/assignments/${assignmentId}/start`))
          .status,
      ).toBe(201);
      expect(
        (
          await call(
            ana,
            'post',
            `/training/assignments/${assignmentId}/progress`,
            { contentItemId: content.id },
          )
        ).status,
      ).toBe(201);
      expect(
        (
          await call(
            ana,
            'post',
            `/training/assignments/${assignmentId}/submit`,
            {},
          )
        ).status,
      ).toBe(201);
    });

    it('once both hold, ana can be given the work in every way, and bo still cannot', async () => {
      const created = await item({ ownerEmployeeId: emp.ana });
      expect(created.status).toBe(201);
      expect(created.body.ownerEmployeeId).toBe(emp.ana);
      const unowned = await item();
      expect(
        (
          await call(hana, 'post', `/work-items/${unowned.body.id}/reassign`, {
            ownerEmployeeId: emp.ana,
          })
        ).status,
      ).toBe(201);
      const another = await item();
      expect(
        (await call(ana, 'post', `/work-items/${another.body.id}/claim`))
          .status,
      ).toBe(201);
      const free = await call(hana, 'post', '/work-items', {
        kind: 'TASK',
        title: 'Move me',
        ownerEmployeeId: emp.ana,
      });
      expect(
        (
          await call(hana, 'post', `/work-items/${free.body.id}/queue`, {
            queueId,
          })
        ).status,
      ).toBe(201);
      const eligible = await call(ana, 'get', '/qualifications/eligibility');
      expect(eligible.body).toMatchObject({ eligible: true, misses: [] });
      const boRefused = await item({ ownerEmployeeId: emp.bo });
      expect(boRefused.status).toBe(409);
      expect(code(boRefused.body)).toBe('QUALIFICATION_REQUIRED');
    });

    it('a certificate that has passed its expiry day blocks the next assignment, with no sweep', async () => {
      await prisma.employeeCertification.updateMany({
        where: { tenantId, employeeId: emp.ana, typeId },
        data: { expiresOn: new Date('2020-01-02') },
      });
      const expired = await item({ ownerEmployeeId: emp.ana });
      expect(expired.status).toBe(409);
      expect(expired.body.message).toContain('Forklift licence (expired)');
      expect(expired.body.message).not.toContain('Safety induction');
      const tonight = new Date(Date.now() + 86_400_000)
        .toISOString()
        .slice(0, 10);
      await prisma.employeeCertification.updateMany({
        where: { tenantId, employeeId: emp.ana, typeId },
        data: { expiresOn: new Date(`${tonight}T00:00:00Z`) },
      });
      expect((await item({ ownerEmployeeId: emp.ana })).status).toBe(201);
      await prisma.employeeCertification.updateMany({
        where: { tenantId, employeeId: emp.ana, typeId },
        data: { expiresOn: new Date('2099-12-31') },
      });
    });

    it('a revoked certificate stops qualifying', async () => {
      const cert = await prisma.employeeCertification.findFirstOrThrow({
        where: { tenantId, employeeId: emp.ana, typeId },
        select: { id: true },
      });
      expect(
        (
          await call(hana, 'post', `/certifications/${cert.id}/revoke`, {
            reason: 'Licence withdrawn',
          })
        ).status,
      ).toBe(201);
      const refused = await item({ ownerEmployeeId: emp.ana });
      expect(refused.status).toBe(409);
      expect(refused.body.message).toContain('Forklift licence (revoked)');
    });
  });

  describe('retiring a requirement', () => {
    it('archiving lifts the gate for the person; restoring brings it back; only a manager may', async () => {
      expect(
        (
          await call(
            ana,
            'post',
            `/qualifications/requirements/${certReq}/archive`,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await call(
            outsider,
            'post',
            `/qualifications/requirements/${certReq}/archive`,
          )
        ).status,
      ).toBe(404);
      const archived = await call(
        hana,
        'post',
        `/qualifications/requirements/${certReq}/archive`,
      );
      expect(archived.status).toBe(201);
      expect(archived.body.isActive).toBe(false);
      expect((await item({ ownerEmployeeId: emp.ana })).status).toBe(201);
      expect(
        (await call(hana, 'get', '/qualifications/requirements')).body.items,
      ).toHaveLength(1);
      expect(
        (
          await call(
            hana,
            'get',
            '/qualifications/requirements?includeArchived=true',
          )
        ).body.items,
      ).toHaveLength(2);
      const restored = await call(
        hana,
        'post',
        `/qualifications/requirements/${certReq}/restore`,
      );
      expect(restored.body.isActive).toBe(true);
      expect((await item({ ownerEmployeeId: emp.ana })).status).toBe(409);
    });

    it('records an audit row for each change', async () => {
      const rows = await prisma.auditLog.findMany({
        where: {
          tenantId,
          action: { startsWith: 'QUALIFICATION_REQUIREMENT_' },
        },
        select: { action: true },
      });
      const actions = rows.map((r) => r.action).sort();
      expect(actions).toEqual([
        'QUALIFICATION_REQUIREMENT_ADDED',
        'QUALIFICATION_REQUIREMENT_ADDED',
        'QUALIFICATION_REQUIREMENT_ARCHIVED',
        'QUALIFICATION_REQUIREMENT_RESTORED',
      ]);
    });
  });
});
