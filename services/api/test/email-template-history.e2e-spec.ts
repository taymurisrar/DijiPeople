/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped JSON */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { EmailExecutionService } from '../src/modules/notifications/email/email-execution.service';
import { emailTemplateContentChecksum } from '../src/modules/notifications/notifications.repository';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { roleActor } from './helpers/role-actors';

/**
 * DP-MASTER WP-04.S3.
 *
 * EVIDENCE CLASS: HTTP e2e through the real guards, controller, service and
 * repository, plus the REAL e-mail execution and renderer (dry run) for the
 * claim that matters most: a revision a workflow run pinned keeps rendering its
 * own content after the template has been edited and restored.
 */
describeWithDatabase()('Email template history and restore (e2e, DB)', () => {
  jest.setTimeout(600_000);

  const suffix = randomUUID().slice(0, 6);
  const EVENT = 'PAYSLIP_AVAILABLE';
  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let execution: EmailExecutionService;
  const planIds: string[] = [];
  const tenantIds: string[] = [];

  let tenantA: string;
  let tenantB: string;
  let tenantS: string;
  let adminA: HttpActor;
  let readerA: HttpActor;
  let adminB: HttpActor;
  let adminS: HttpActor;
  let templateA = '';

  const call = (
    method: 'get' | 'post' | 'patch',
    actor: HttpActor,
    path: string,
    body?: Record<string, unknown>,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/notifications/email-templates${path}`)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body ? req.send(body) : req;
  };

  const revisionsOf = (templateId: string) =>
    prisma.emailTemplateRevision.findMany({
      where: { templateId },
      orderBy: { version: 'asc' },
    });

  async function plan(label: string, features: Record<string, boolean>) {
    const created = await prisma.plan.create({
      data: {
        key: `hist-${label}-${suffix}`,
        name: `History ${label}`,
        features: {
          create: Object.entries(features).map(([featureKey, isEnabled]) => ({
            featureKey,
            isEnabled,
          })),
        },
      },
      select: { id: true },
    });
    planIds.push(created.id);
    return created.id;
  }

  async function tenant(label: string, planId: string) {
    const t = await fixtures.createTenant(label);
    tenantIds.push(t.id);
    const org = await fixtures.createOrganization(t.id);
    const unit = await fixtures.createBusinessUnit(t.id, org);
    await prisma.subscription.create({
      data: {
        tenantId: t.id,
        planId,
        status: 'ACTIVE',
        startDate: new Date(),
      },
    });
    return { id: t.id, unit };
  }

  const manager = (t: { id: string; unit: string }, label: string) =>
    roleActor(prisma, actors, {
      tenantId: t.id,
      unit: t.unit,
      label,
      suffix,
      keys: ['notification.templates.read', 'notification.templates.manage'],
      grants: [
        {
          entityKey: ENTITY_KEYS.SETTINGS,
          privileges: [SecurityPrivilege.READ, SecurityPrivilege.CONFIGURE],
        },
      ],
    });

  const body = (n: number) => ({
    name: `History ${suffix}`,
    subjectTemplate: `Subject ${n} {{payrollPeriod}}`,
    htmlTemplate: `<p>Wording ${n} for {{recipientName}}</p>`,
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
    app.useGlobalFilters(app.get(HttpExceptionFilter));
    await app.init();
    prisma = app.get(PrismaService);
    execution = app.get(EmailExecutionService);
    fixtures = new DbFixtures(prisma, 'tplhist');
    actors = new HttpActors(app, suffix);

    const growth = await plan('growth', {
      'email-template-customization': true,
      payroll: true,
    });
    const starter = await plan('starter', { payroll: true });
    const a = await tenant('a', growth);
    const b = await tenant('b', growth);
    const s = await tenant('s', starter);
    tenantA = a.id;
    tenantB = b.id;
    tenantS = s.id;
    adminA = await manager(a, 'admina');
    adminB = await manager(b, 'adminb');
    adminS = await manager(s, 'admins');
    readerA = await roleActor(prisma, actors, {
      tenantId: a.id,
      unit: a.unit,
      label: 'readera',
      suffix,
      keys: ['notification.templates.read'],
      grants: [
        {
          entityKey: ENTITY_KEYS.SETTINGS,
          privileges: [SecurityPrivilege.READ],
        },
      ],
    });
  });

  afterAll(async () => {
    const failures: string[] = [];
    const attempt = async (label: string, work: () => Promise<unknown>) => {
      try {
        await work();
      } catch (error) {
        failures.push(`${label}: ${String(error)}`);
      }
    };
    try {
      const templates = await prisma.emailTemplate.findMany({
        where: { tenantId: { in: tenantIds } },
        select: { id: true },
      });
      const templateIds = templates.map((row) => row.id);
      await attempt('runs', async () => {
        await prisma.workflowRun.deleteMany({
          where: { tenantId: { in: tenantIds } },
        });
        await prisma.workflow.deleteMany({
          where: { tenantId: { in: tenantIds } },
        });
      });
      await attempt('delivery logs', () =>
        prisma.emailDeliveryLog.deleteMany({
          where: { tenantId: { in: tenantIds } },
        }),
      );
      await attempt('revisions', () =>
        prisma.emailTemplateRevision.deleteMany({
          where: {
            OR: [
              { tenantId: { in: tenantIds } },
              { templateId: { in: templateIds } },
            ],
          },
        }),
      );
      await attempt('templates', () =>
        prisma.emailTemplate.deleteMany({
          where: { id: { in: templateIds } },
        }),
      );
      await attempt('audit', () =>
        prisma.auditLog.deleteMany({ where: { tenantId: { in: tenantIds } } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
      await attempt('plans', () =>
        prisma.plan.deleteMany({ where: { id: { in: planIds } } }),
      );
    } finally {
      await app.close();
    }
    if (failures.length) {
      throw new Error(`Cleanup failed: ${failures.join(' | ')}`);
    }
  });

  it('records a revision on create and on every content save, and newest comes first', async () => {
    const created = await call('post', adminA, '', {
      ...body(1),
      eventCode: EVENT,
    });
    expect(created.status).toBe(201);
    templateA = created.body.id;
    expect(await revisionsOf(templateA)).toHaveLength(1);

    for (const n of [2, 3]) {
      const res = await call('patch', adminA, `/${templateA}`, body(n));
      expect(res.status).toBe(200);
    }
    const rows = await revisionsOf(templateA);
    expect(rows.map((row) => row.version)).toEqual([1, 2, 3]);
    expect(rows.map((row) => row.subjectTemplate)).toEqual([
      'Subject 1 {{payrollPeriod}}',
      'Subject 2 {{payrollPeriod}}',
      'Subject 3 {{payrollPeriod}}',
    ]);
    expect(rows.every((row) => row.tenantId === tenantA)).toBe(true);
    expect(rows.every((row) => row.createdById === adminA.id)).toBe(true);

    const list = await call('get', adminA, `/${templateA}/revisions`);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(3);
    expect(
      list.body.items.map((item: { revision: number }) => item.revision),
    ).toEqual([3, 2, 1]);
    const [newest, , oldest] = list.body.items;
    expect(newest.equalsCurrent).toBe(true);
    expect(oldest.equalsCurrent).toBe(false);
    expect(newest.createdByName).toBe('E2E admina');
    expect(newest.checksum).toHaveLength(8);
    expect(newest.pinnedByRuns).toBe(0);
    // Nothing that belongs to the content leaks into the list.
    expect(newest.htmlTemplate).toBeUndefined();
  });

  it('saving identical content again records no new revision', async () => {
    const before = (
      await prisma.emailTemplate.findUniqueOrThrow({
        where: { id: templateA },
      })
    ).version;
    const res = await call('patch', adminA, `/${templateA}`, body(3));
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(before + 1);
    expect(await revisionsOf(templateA)).toHaveLength(3);
  });

  it('pages the history', async () => {
    const first = await call(
      'get',
      adminA,
      `/${templateA}/revisions?page=1&pageSize=2`,
    );
    const second = await call(
      'get',
      adminA,
      `/${templateA}/revisions?page=2&pageSize=2`,
    );
    expect(
      first.body.items.map((i: { revision: number }) => i.revision),
    ).toEqual([3, 2]);
    expect(
      second.body.items.map((i: { revision: number }) => i.revision),
    ).toEqual([1]);
    expect(second.body.total).toBe(3);
    expect(
      (await call('get', adminA, `/${templateA}/revisions?pageSize=500`))
        .status,
    ).toBe(400);
    expect(
      (await call('get', adminA, `/${templateA}/revisions?page=0`)).status,
    ).toBe(400);
  });

  it('returns one revision with its content', async () => {
    const rows = await revisionsOf(templateA);
    const res = await call(
      'get',
      adminA,
      `/${templateA}/revisions/${rows[1].id}`,
    );
    expect(res.status).toBe(200);
    expect(res.body.revision).toBe(2);
    expect(res.body.subjectTemplate).toBe('Subject 2 {{payrollPeriod}}');
    expect(res.body.htmlTemplate).toContain('Wording 2');
    expect(res.body.equalsCurrent).toBe(false);
  });

  it('restore writes the content back as a new update, audited, never touching a revision, and a run-pinned revision keeps rendering its own content', async () => {
    // Activate so the real renderer path can resolve the template, then pin the
    // current revision (3) the way a workflow does and record a run that used it.
    expect(
      (await call('post', adminA, `/${templateA}/activate`, {})).status,
    ).toBe(201);
    const pin = await execution.pinTemplate({
      tenantId: tenantA,
      eventCode: EVENT,
      templateId: templateA,
    });
    expect(pin).not.toBeNull();
    const pinned = pin!.templateRevisionId;
    const workflow = await prisma.workflow.create({
      data: {
        tenantId: tenantA,
        scopeKey: `TENANT:${tenantA}`,
        name: `hist-${suffix}`,
        eventCode: EVENT,
      },
      select: { id: true },
    });
    const run = await prisma.workflowRun.create({
      data: {
        tenantId: tenantA,
        workflowId: workflow.id,
        eventCode: EVENT,
        status: 'SUCCEEDED',
      },
      select: { id: true },
    });
    await prisma.workflowRunStep.create({
      data: {
        tenantId: tenantA,
        runId: run.id,
        stepKey: `hist-${suffix}`,
        actionIndex: 0,
        actionType: 'SEND_EMAIL',
        recipientMode: 'FIXED',
        status: 'SUCCEEDED',
        templateId: templateA,
        templateRevisionId: pinned,
      },
    });

    const rowsBefore = await revisionsOf(templateA);
    const target = rowsBefore[0]; // revision 1
    const versionBefore = (
      await prisma.emailTemplate.findUniqueOrThrow({
        where: { id: templateA },
      })
    ).version;

    const res = await call(
      'post',
      adminA,
      `/${templateA}/revisions/${target.id}/restore`,
      {},
    );
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(versionBefore + 1);
    expect(res.body.subjectTemplate).toBe(target.subjectTemplate);
    expect(res.body.htmlTemplate).toBe(target.htmlTemplate);

    const live = await prisma.emailTemplate.findUniqueOrThrow({
      where: { id: templateA },
    });
    expect(live.subjectTemplate).toBe('Subject 1 {{payrollPeriod}}');
    expect(live.updatedBy).toBe(adminA.id);

    // Every revision is byte-for-byte what it was; the restored content is an
    // existing revision, so none was added.
    const rowsAfter = await revisionsOf(templateA);
    expect(rowsAfter).toEqual(rowsBefore);
    expect(emailTemplateContentChecksum(live)).toBe(target.checksum);

    const audit = await prisma.auditLog.findFirst({
      where: {
        tenantId: tenantA,
        action: 'EMAIL_TEMPLATE_RESTORED',
        entityId: templateA,
      },
    });
    expect(audit).not.toBeNull();
    expect(audit!.actorUserId).toBe(adminA.id);
    expect(
      (audit!.beforeSnapshot as Record<string, unknown>).subjectTemplate,
    ).toBe('Subject 3 {{payrollPeriod}}');
    expect(
      (audit!.afterSnapshot as Record<string, unknown>).subjectTemplate,
    ).toBe('Subject 1 {{payrollPeriod}}');
    expect(
      (audit!.afterSnapshot as Record<string, unknown>).restoredRevisionId,
    ).toBe(target.id);

    // The pinned revision still renders the wording the run used; the live row
    // now says something else.
    const variables = {
      payrollPeriod: 'May',
      recipientName: 'Sam',
      payslipNumber: 'PS-1',
    };
    const retry = await execution.execute({
      tenantId: tenantA,
      eventCode: EVENT,
      templateId: templateA,
      templateRevisionId: pinned,
      recipient: 'history@example.com',
      variables,
      dryRun: true,
    } as never);
    expect(retry.rendered.renderedSubject).toBe('Subject 3 May');
    expect(retry.rendered.renderedHtml).toContain('Wording 3 for Sam');
    const fresh = await execution.execute({
      tenantId: tenantA,
      eventCode: EVENT,
      templateId: templateA,
      recipient: 'history@example.com',
      variables,
      dryRun: true,
    } as never);
    expect(fresh.rendered.renderedSubject).toBe('Subject 1 May');

    const list = await call('get', adminA, `/${templateA}/revisions`);
    const byRevision = new Map<
      number,
      { equalsCurrent: boolean; pinnedByRuns: number }
    >(
      list.body.items.map(
        (i: {
          revision: number;
          equalsCurrent: boolean;
          pinnedByRuns: number;
        }) => [i.revision, i],
      ),
    );
    expect(byRevision.get(1)!.equalsCurrent).toBe(true);
    expect(byRevision.get(3)!.equalsCurrent).toBe(false);
    expect(byRevision.get(3)!.pinnedByRuns).toBe(1);
    expect(byRevision.get(1)!.pinnedByRuns).toBe(0);
  });

  it('restoring an older revision after a newer save leaves every revision untouched', async () => {
    const rows = await revisionsOf(templateA);
    // An older revision whose content differs from now, edited through the API
    // first so the restore target is not already the newest content.
    await call('patch', adminA, `/${templateA}`, body(4));
    expect(await revisionsOf(templateA)).toHaveLength(rows.length + 1);
    const res = await call(
      'post',
      adminA,
      `/${templateA}/revisions/${rows[1].id}/restore`,
      {},
    );
    expect(res.status).toBe(201);
    expect(res.body.subjectTemplate).toBe('Subject 2 {{payrollPeriod}}');
    expect((await revisionsOf(templateA)).slice(0, rows.length)).toEqual(rows);
  });

  it('a different tenant gets 404 on list, get and restore, and cannot cross revision and template', async () => {
    const [first] = await revisionsOf(templateA);
    expect((await call('get', adminB, `/${templateA}/revisions`)).status).toBe(
      404,
    );
    expect(
      (await call('get', adminB, `/${templateA}/revisions/${first.id}`)).status,
    ).toBe(404);
    expect(
      (
        await call(
          'post',
          adminB,
          `/${templateA}/revisions/${first.id}/restore`,
          {},
        )
      ).status,
    ).toBe(404);

    // B's own template, A's revision id: not found, and nothing changed.
    const own = await call('post', adminB, '', {
      ...body(1),
      eventCode: EVENT,
    });
    expect(own.status).toBe(201);
    expect(
      (await call('get', adminB, `/${own.body.id}/revisions/${first.id}`))
        .status,
    ).toBe(404);
    const restore = await call(
      'post',
      adminB,
      `/${own.body.id}/revisions/${first.id}/restore`,
      {},
    );
    expect(restore.status).toBe(404);
    expect(
      (
        await prisma.emailTemplate.findUniqueOrThrow({
          where: { id: own.body.id },
        })
      ).version,
    ).toBe(1);
  });

  it("a revision row carrying another tenant's id is never served, even under this template", async () => {
    // Defence in depth: the template lookup already refuses a stranger, so this
    // plants the row the revision query alone must refuse.
    const planted = await prisma.emailTemplateRevision.create({
      data: {
        tenantId: tenantB,
        templateId: templateA,
        version: 99,
        subjectTemplate: 'planted',
        htmlTemplate: '<p>planted</p>',
        availableVariables: [],
        checksum: `planted-${suffix}`,
      },
      select: { id: true },
    });
    const get = await call(
      'get',
      adminA,
      `/${templateA}/revisions/${planted.id}`,
    );
    expect(get.status).toBe(404);
    const list = await call(
      'get',
      adminA,
      `/${templateA}/revisions?pageSize=100`,
    );
    expect(
      list.body.items.some((i: { id: string }) => i.id === planted.id),
    ).toBe(false);
    await prisma.emailTemplateRevision.delete({ where: { id: planted.id } });
  });

  it('a read-only caller can read history but not restore', async () => {
    const [first] = await revisionsOf(templateA);
    expect((await call('get', readerA, `/${templateA}/revisions`)).status).toBe(
      200,
    );
    expect(
      (await call('get', readerA, `/${templateA}/revisions/${first.id}`))
        .status,
    ).toBe(200);
    const versionBefore = (
      await prisma.emailTemplate.findUniqueOrThrow({
        where: { id: templateA },
      })
    ).version;
    expect(
      (
        await call(
          'post',
          readerA,
          `/${templateA}/revisions/${first.id}/restore`,
          {},
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await prisma.emailTemplate.findUniqueOrThrow({
          where: { id: templateA },
        })
      ).version,
    ).toBe(versionBefore);
  });

  it('a tenant without email-template-customization can read history but not restore or author', async () => {
    const owned = await prisma.emailTemplate.create({
      data: {
        tenantId: tenantS,
        scopeKey: `TENANT:${tenantS}`,
        eventCode: EVENT,
        templateKey: `starter-${suffix}`,
        name: 'Starter owned',
        subjectTemplate: 'Starter {{payrollPeriod}}',
        htmlTemplate: '<p>Starter</p>',
        availableVariables: [],
        status: 'DRAFT',
      },
    });
    const revision = await prisma.emailTemplateRevision.create({
      data: {
        tenantId: tenantS,
        templateId: owned.id,
        version: 1,
        subjectTemplate: 'Starter {{payrollPeriod}}',
        htmlTemplate: '<p>Starter</p>',
        availableVariables: [],
        checksum: emailTemplateContentChecksum(owned),
      },
    });
    expect((await call('get', adminS, `/${owned.id}/revisions`)).status).toBe(
      200,
    );
    const restore = await call(
      'post',
      adminS,
      `/${owned.id}/revisions/${revision.id}/restore`,
      {},
    );
    expect(restore.status).toBe(403);
    expect(restore.body.errorCode).toBe('TENANT_FEATURE_NOT_ENTITLED');
    const create = await call('post', adminS, '', {
      ...body(1),
      eventCode: EVENT,
    });
    expect(create.status).toBe(403);
    expect(
      await prisma.emailTemplate.count({
        where: { tenantId: tenantS, name: `History ${suffix}` },
      }),
    ).toBe(0);
  });

  it('refuses to restore an archived template, and a system template the tenant does not own', async () => {
    const created = await call('post', adminA, '', {
      ...body(1),
      eventCode: EVENT,
      templateKey: `archived-${suffix}`,
      name: `Archived ${suffix}`,
    });
    expect(created.status).toBe(201);
    const [rev] = await revisionsOf(created.body.id);
    expect(
      (await call('post', adminA, `/${created.body.id}/archive`, {})).status,
    ).toBe(201);
    const archived = await call(
      'post',
      adminA,
      `/${created.body.id}/revisions/${rev.id}/restore`,
      {},
    );
    expect(archived.status).toBe(409);

    const system = await prisma.emailTemplate.findFirstOrThrow({
      where: { isSystem: true, eventCode: EVENT },
      select: { id: true },
    });
    const view = await call('get', adminA, `/${system.id}/revisions`);
    expect(view.status).toBe(200);
    const refused = await call(
      'post',
      adminA,
      `/${system.id}/revisions/${rev.id}/restore`,
      {},
    );
    expect(refused.status).toBe(403);
  });

  it('refuses a revision whose markup is unsafe and leaves the template untouched', async () => {
    const created = await call('post', adminA, '', {
      ...body(1),
      eventCode: EVENT,
      templateKey: `unsafe-${suffix}`,
      name: `Unsafe ${suffix}`,
    });
    const id = created.body.id as string;
    const unsafe = await prisma.emailTemplateRevision.create({
      data: {
        tenantId: tenantA,
        templateId: id,
        version: 50,
        subjectTemplate: 'Unsafe {{payrollPeriod}}',
        htmlTemplate: '<p>Hi</p><script>alert(1)</script>',
        availableVariables: [],
        checksum: `unsafe-${suffix}`,
      },
    });
    const before = await prisma.emailTemplate.findUniqueOrThrow({
      where: { id },
    });
    const res = await call(
      'post',
      adminA,
      `/${id}/revisions/${unsafe.id}/restore`,
      {},
    );
    expect(res.status).toBe(400);
    const after = await prisma.emailTemplate.findUniqueOrThrow({
      where: { id },
    });
    expect(after.version).toBe(before.version);
    expect(after.htmlTemplate).toBe(before.htmlTemplate);
  });
});
