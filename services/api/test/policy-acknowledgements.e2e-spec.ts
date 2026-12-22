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
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-13.S3: policy acknowledgement campaigns and acknowledgement capture. Real database,
 * real guards, real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: policies.manage), amy (an employee in the Support
 * department), bob (an employee in Finance), cy (an employee in no department), outsider (another
 * tenant's HR).
 */
describeWithDatabase()('Policy acknowledgements (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let notifications: NotificationsService;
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
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;
  const PNG = `data:image/png;base64,${'iVBORw0KGgo'.repeat(20)}`;

  const call = (
    actor: HttpActor | null,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/policy-acknowledgements${path}`)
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
    manage: boolean,
    employee: object = {},
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys: [
        'policy-acknowledgements.read',
        'policy-acknowledgements.acknowledge',
        ...(manage ? ['policies.manage'] : []),
      ],
      level: S.SELF,
      privileges: [P.READ],
      employee,
    });
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    const grants: Array<[string, SecurityPrivilege, SecurityAccessLevel]> = [
      [ENTITY_KEYS.POLICY_ACKNOWLEDGEMENTS, P.READ, S.SELF],
      [ENTITY_KEYS.POLICY_ACKNOWLEDGEMENTS, P.CREATE, S.SELF],
      ...(manage
        ? ([[ENTITY_KEYS.POLICIES, P.MANAGE, S.ORGANIZATION]] as Array<
            [string, SecurityPrivilege, SecurityAccessLevel]
          >)
        : []),
    ];
    await prisma.rolePrivilege.createMany({
      data: grants.map(([entityKey, privilege, accessLevel]) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey,
        privilege,
        accessLevel,
      })),
    });
    return made.actor;
  };

  type Camp = { id: string; status: string; [key: string]: any };
  const newPolicy = async (extra: object = {}) =>
    prisma.policy.create({
      data: {
        tenantId,
        policyType: 'LEAVE',
        name: `Code of conduct ${randomUUID().slice(0, 6)}`,
        description: 'Be kind.',
        version: 1,
        status: 'ACTIVE',
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        ...extra,
      },
    });
  const fields = (policyId: string, extra: object = {}) => ({
    title: `Please acknowledge ${randomUUID().slice(0, 6)}`,
    policyId,
    summary: 'Read the code of conduct.',
    audiences: [{ type: 'DEPARTMENT', targetId: supportId }],
    ...extra,
  });
  const launch = async (extra: object = {}, policyExtra: object = {}) => {
    const policy = await newPolicy(policyExtra);
    const res = await call(
      hana,
      'post',
      '/campaigns',
      fields(policy.id, extra),
    );
    expect(res.status).toBe(201);
    return { policy, camp: res.body as Camp };
  };
  const typed = {
    method: 'TYPED',
    signerName: 'Amy Test',
    statementAccepted: true,
  };
  const ack = (actor: HttpActor, id: string, body: object = typed) =>
    call(actor, 'post', `/mine/${id}/acknowledge`, body);
  const mineIds = async (actor: HttpActor) =>
    ((await call(actor, 'get', '/mine')).body.items as Camp[]).map((i) => i.id);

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
    notifications = app.get(NotificationsService);
    fixtures = new DbFixtures(prisma, 'pak');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('pak');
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
    hana = await mk('hana', unit, tenantId, true);
    amy = await mk('amy', unit, tenantId, false, { departmentId: supportId });
    bob = await mk('bob', unit, tenantId, false, { departmentId: financeId });
    cy = await mk('cy', unit, tenantId, false);
    const other = await fixtures.createTenant('pakx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    otherDeptId = (
      await prisma.department.create({
        data: { tenantId: other.id, name: `Theirs ${suffix}` },
        select: { id: true },
      })
    ).id;
    outsider = await mk('outsider', unitX, other.id, true);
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
      await attempt('acknowledgements', () =>
        prisma.policyAcknowledgement.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('campaigns', () =>
        prisma.policyAcknowledgementCampaign.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('policies', () =>
        prisma.policy.deleteMany({ where: { tenantId: tenants } }),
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

  it('1. launches a campaign for a department, keeps a hash of what people are shown, and tells the audience once', async () => {
    const emit = jest.spyOn(notifications, 'emit');
    const { policy, camp } = await launch();
    expect(camp).toMatchObject({
      status: 'ACTIVE',
      policyVersion: 1,
      audienceSize: 1,
      acknowledgedCount: 0,
      statementIsPlaceholder: true,
    });
    const row = await prisma.policyAcknowledgementCampaign.findFirstOrThrow({
      where: { id: camp.id },
    });
    expect(row.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.policyId).toBe(policy.id);
    const calls = emit.mock.calls.filter(
      (c) => c[0].relatedEntityId === camp.id,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toMatchObject({
      eventKey: 'policy.acknowledgement.requested',
      tenantId,
    });
    expect(calls[0][0].metadata?.recipientUserIds).toEqual([amy.id]);
    expect(
      await prisma.auditLog.count({
        where: { entityId: camp.id, action: 'POLICY_CAMPAIGN_LAUNCHED' },
      }),
    ).toBe(1);
    emit.mockRestore();
  });

  it('2. shows a campaign only to the people it is addressed to, resolved on the server', async () => {
    const { camp } = await launch();
    expect(await mineIds(amy)).toContain(camp.id);
    expect(await mineIds(bob)).not.toContain(camp.id);
    expect(await mineIds(cy)).not.toContain(camp.id);
    expect((await call(amy, 'get', `/mine/${camp.id}`)).status).toBe(200);
    const hidden = await call(bob, 'get', `/mine/${camp.id}`);
    expect(hidden.status).toBe(404);
    expect(code(hidden.body)).toBe('POLICY_CAMPAIGN_NOT_FOUND');
    const everyone = await launch({ audiences: [{ type: 'ALL' }] });
    expect(await mineIds(cy)).toContain(everyone.camp.id);
  });

  it('3. keeps campaign management to policies.manage and to the tenant', async () => {
    const { camp } = await launch();
    for (const actor of [amy, bob, cy]) {
      expect((await call(actor, 'get', '/campaigns')).status).toBe(403);
      expect(
        (await call(actor, 'post', `/campaigns/${camp.id}/close`, {})).status,
      ).toBe(403);
      expect(
        (await call(actor, 'post', `/campaigns/${camp.id}/remind`, {})).status,
      ).toBe(403);
    }
    expect((await call(outsider, 'get', `/campaigns/${camp.id}`)).status).toBe(
      404,
    );
    expect(
      (await call(outsider, 'post', `/campaigns/${camp.id}/close`, {})).status,
    ).toBe(404);
    expect((await call(outsider, 'get', `/mine/${camp.id}`)).status).toBe(404);
    const list = await call(outsider, 'get', '/campaigns');
    expect((list.body.items as Camp[]).map((i) => i.id)).not.toContain(camp.id);
    const everyone = await launch({ audiences: [{ type: 'ALL' }] });
    expect(await mineIds(outsider)).not.toContain(everyone.camp.id);
    expect(
      (await call(outsider, 'get', `/mine/${everyone.camp.id}`)).status,
    ).toBe(404);
    expect((await ack(outsider, everyone.camp.id)).status).toBe(404);
    expect((await call(null, 'get', '/mine')).status).toBe(401);
  });

  it('4. refuses an audience or a policy from another tenant', async () => {
    const policy = await newPolicy();
    const foreignAudience = await call(
      hana,
      'post',
      '/campaigns',
      fields(policy.id, {
        audiences: [{ type: 'DEPARTMENT', targetId: otherDeptId }],
      }),
    );
    expect(foreignAudience.status).toBe(400);
    expect(code(foreignAudience.body)).toBe(
      'ANNOUNCEMENT_AUDIENCE_TARGET_INVALID',
    );
    const foreignPolicy = await call(
      outsider,
      'post',
      '/campaigns',
      fields(policy.id, { audiences: [{ type: 'ALL' }] }),
    );
    expect(foreignPolicy.status).toBe(404);
    const draftPolicy = await newPolicy({ status: 'DRAFT' });
    const draft = await call(
      hana,
      'post',
      '/campaigns',
      fields(draftPolicy.id),
    );
    expect(draft.status).toBe(409);
    expect(code(draft.body)).toBe('POLICY_CAMPAIGN_STATE_CONFLICT');
  });

  it('5. refuses a second open campaign for the same policy', async () => {
    const { policy } = await launch();
    const again = await call(hana, 'post', '/campaigns', fields(policy.id));
    expect(again.status).toBe(409);
    expect(code(again.body)).toBe('POLICY_CAMPAIGN_STATE_CONFLICT');
  });

  it('6. records a typed acknowledgement for the caller with signer, time, version, hash and statement', async () => {
    const { camp } = await launch();
    const res = await ack(amy, camp.id);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      already: false,
      statementIsPlaceholder: true,
      acknowledgement: {
        method: 'TYPED',
        signerName: 'Amy Test',
        policyVersion: 1,
      },
    });
    const row = await prisma.policyAcknowledgement.findFirstOrThrow({
      where: { campaignId: camp.id },
    });
    const campaign =
      await prisma.policyAcknowledgementCampaign.findFirstOrThrow({
        where: { id: camp.id },
      });
    expect(row).toMatchObject({
      userId: amy.id,
      tenantId,
      policyVersion: 1,
      contentHash: campaign.contentHash,
      method: 'TYPED',
      signatureImage: null,
    });
    expect(row.statement).toBe('I have read and understood this policy.');
    expect(row.acknowledgedAt).toBeInstanceOf(Date);
    expect(
      await prisma.auditLog.count({
        where: {
          entityId: camp.id,
          action: 'POLICY_ACKNOWLEDGED',
          actorUserId: amy.id,
        },
      }),
    ).toBe(1);
    const status = await call(hana, 'get', `/campaigns/${camp.id}`);
    expect(status.body).toMatchObject({ acknowledgedCount: 1 });
    expect(status.body.rows).toEqual([
      expect.objectContaining({ method: 'TYPED', overdue: false }),
    ]);
  });

  it('7. stores a drawn signature, and refuses unusable ones', async () => {
    const { camp } = await launch();
    const bad = [
      { ...typed, statementAccepted: false },
      { ...typed, signerName: 'A' },
      { ...typed, signatureImage: PNG },
      { method: 'DRAWN', signerName: 'Amy Test', statementAccepted: true },
      {
        method: 'DRAWN',
        signerName: 'Amy Test',
        statementAccepted: true,
        signatureImage: 'data:image/png;base64,AAAA',
      },
    ];
    for (const body of bad) {
      const res = await ack(amy, camp.id, body);
      expect(res.status).toBe(400);
    }
    expect(
      await prisma.policyAcknowledgement.count({
        where: { campaignId: camp.id },
      }),
    ).toBe(0);
    const ok = await ack(amy, camp.id, {
      method: 'DRAWN',
      signerName: 'Amy Test',
      statementAccepted: true,
      signatureImage: PNG,
    });
    expect(ok.status).toBe(201);
    const row = await prisma.policyAcknowledgement.findFirstOrThrow({
      where: { campaignId: camp.id },
    });
    expect(row.method).toBe('DRAWN');
    expect(row.signatureImage).toBe(PNG);
  });

  it('8. never lets anyone acknowledge for somebody else', async () => {
    const { camp } = await launch();
    const spoof = await ack(amy, camp.id, { ...typed, userId: bob.id });
    expect(spoof.status).toBe(400);
    const spoofTenant = await ack(amy, camp.id, {
      ...typed,
      tenantId: otherTenantId,
    });
    expect(spoofTenant.status).toBe(400);
    const notAddressed = await ack(bob, camp.id);
    expect(notAddressed.status).toBe(404);
    expect(
      await prisma.policyAcknowledgement.count({
        where: { campaignId: camp.id },
      }),
    ).toBe(0);
    await ack(amy, camp.id);
    const row = await prisma.policyAcknowledgement.findFirstOrThrow({
      where: { campaignId: camp.id },
    });
    expect(row.userId).toBe(amy.id);
  });

  it('9. is one acknowledgement per person: a second changes nothing, even concurrently', async () => {
    const { camp } = await launch();
    const results = await Promise.all([
      ack(amy, camp.id),
      ack(amy, camp.id, { ...typed, signerName: 'Someone Else' }),
      ack(amy, camp.id),
    ]);
    expect(results.every((r) => r.status === 201)).toBe(true);
    const rows = await prisma.policyAcknowledgement.findMany({
      where: { campaignId: camp.id },
    });
    expect(rows).toHaveLength(1);
    expect(
      await prisma.auditLog.count({
        where: { entityId: camp.id, action: 'POLICY_ACKNOWLEDGED' },
      }),
    ).toBe(1);
    const later = await ack(amy, camp.id, {
      ...typed,
      signerName: 'Changed Name',
    });
    expect(later.body).toMatchObject({ already: true });
    const after = await prisma.policyAcknowledgement.findFirstOrThrow({
      where: { campaignId: camp.id },
    });
    expect(after.signerName).toBe(rows[0].signerName);
  });

  it('10. reminds only the people who have not acknowledged, at most once a day', async () => {
    const { camp } = await launch({
      audiences: [
        { type: 'DEPARTMENT', targetId: supportId },
        { type: 'DEPARTMENT', targetId: financeId },
      ],
    });
    await ack(amy, camp.id);
    const emit = jest.spyOn(notifications, 'emit');
    const [one, two] = await Promise.all([
      call(hana, 'post', `/campaigns/${camp.id}/remind`, {}),
      call(hana, 'post', `/campaigns/${camp.id}/remind`, {}),
    ]);
    expect([one.status, two.status].sort()).toEqual([201, 429]);
    const calls = emit.mock.calls.filter(
      (c) =>
        c[0].relatedEntityId === camp.id &&
        c[0].eventKey === 'policy.acknowledgement.reminder',
    );
    expect(calls).toHaveLength(1);
    expect(calls[0][0].metadata?.recipientUserIds).toEqual([bob.id]);
    const third = await call(hana, 'post', `/campaigns/${camp.id}/remind`, {});
    expect(third.status).toBe(429);
    expect(code(third.body)).toBe('POLICY_CAMPAIGN_REMINDER_TOO_SOON');
    await prisma.policyAcknowledgementCampaign.update({
      where: { id: camp.id },
      data: { lastRemindedAt: new Date(Date.now() - 25 * 3600 * 1000) },
    });
    expect(
      (await call(hana, 'post', `/campaigns/${camp.id}/remind`, {})).status,
    ).toBe(201);
    const row = await prisma.policyAcknowledgementCampaign.findFirstOrThrow({
      where: { id: camp.id },
    });
    expect(row.reminderCount).toBe(2);
    emit.mockRestore();
  });

  it('11. flags overdue people after the due day and never the ones who acknowledged', async () => {
    const { camp } = await launch({
      dueOn: '2020-01-01',
      audiences: [
        { type: 'DEPARTMENT', targetId: supportId },
        { type: 'DEPARTMENT', targetId: financeId },
      ],
    });
    await ack(amy, camp.id);
    const status = await call(hana, 'get', `/campaigns/${camp.id}`);
    const rows = status.body.rows as Array<{
      name: string;
      overdue: boolean;
      acknowledgedAt: string | null;
    }>;
    expect(rows.filter((r) => r.acknowledgedAt).every((r) => !r.overdue)).toBe(
      true,
    );
    expect(rows.filter((r) => !r.acknowledgedAt).every((r) => r.overdue)).toBe(
      true,
    );
    expect(rows.filter((r) => r.overdue)).toHaveLength(1);
    const list = await call(hana, 'get', '/campaigns');
    expect(
      (list.body.items as Camp[]).find((i) => i.id === camp.id),
    ).toMatchObject({ overdue: true });
    const mine = await call(bob, 'get', '/mine');
    expect(
      (mine.body.items as Camp[]).find((i) => i.id === camp.id),
    ).toMatchObject({ overdue: true });
    expect(
      (await call(amy, 'get', '/mine')).body.items.find(
        (i: Camp) => i.id === camp.id,
      ),
    ).toMatchObject({ overdue: false });
  });

  it('12. closing stops further acknowledgements but keeps the record readable by those who acknowledged', async () => {
    const { camp } = await launch({
      audiences: [
        { type: 'DEPARTMENT', targetId: supportId },
        { type: 'DEPARTMENT', targetId: financeId },
      ],
    });
    await ack(amy, camp.id);
    const closed = await call(hana, 'post', `/campaigns/${camp.id}/close`, {});
    expect(closed.status).toBe(201);
    expect(closed.body.status).toBe('CLOSED');
    const late = await ack(bob, camp.id);
    expect(late.status).toBe(404);
    expect(
      await prisma.policyAcknowledgement.count({
        where: { campaignId: camp.id, userId: bob.id },
      }),
    ).toBe(0);
    expect(await mineIds(bob)).not.toContain(camp.id);
    expect(await mineIds(amy)).toContain(camp.id);
    expect(
      (await call(hana, 'post', `/campaigns/${camp.id}/close`, {})).status,
    ).toBe(409);
    expect(
      (await call(hana, 'post', `/campaigns/${camp.id}/remind`, {})).status,
    ).toBe(409);
  });

  it('13. a new version supersedes the campaign, keeps the old acknowledgements, and asks everyone again', async () => {
    const { policy, camp } = await launch();
    await ack(amy, camp.id);
    const unchanged = await call(
      hana,
      'post',
      `/campaigns/${camp.id}/new-version`,
      {},
    );
    expect(unchanged.status).toBe(409);
    await prisma.policy.update({
      where: { id: policy.id },
      data: { version: 2, description: 'Be kind and honest.' },
    });
    const flagged = await call(hana, 'get', `/campaigns/${camp.id}`);
    expect(flagged.body.newerVersionAvailable).toBe(true);
    const emit = jest.spyOn(notifications, 'emit');
    const next = await call(
      hana,
      'post',
      `/campaigns/${camp.id}/new-version`,
      {},
    );
    expect(next.status).toBe(201);
    expect(next.body).toMatchObject({
      status: 'ACTIVE',
      policyVersion: 2,
      previousCampaignId: camp.id,
      acknowledgedCount: 0,
    });
    const old = await prisma.policyAcknowledgementCampaign.findFirstOrThrow({
      where: { id: camp.id },
    });
    expect(old.status).toBe('SUPERSEDED');
    const kept = await prisma.policyAcknowledgement.findFirstOrThrow({
      where: { campaignId: camp.id },
    });
    expect(kept).toMatchObject({ userId: amy.id, policyVersion: 1 });
    expect((await ack(amy, camp.id)).body).toMatchObject({ already: true });
    const mine = (await call(amy, 'get', '/mine')).body;
    expect(
      (mine.items as Camp[]).find((i) => i.id === next.body.id),
    ).toMatchObject({ acknowledgedAt: null });
    const fresh = await ack(amy, next.body.id);
    expect(fresh.body.acknowledgement).toMatchObject({ policyVersion: 2 });
    const nextRow = await prisma.policyAcknowledgementCampaign.findFirstOrThrow(
      { where: { id: next.body.id } },
    );
    expect(nextRow.contentHash).not.toBe(old.contentHash);
    expect(
      emit.mock.calls.filter(
        (c) =>
          c[0].relatedEntityId === next.body.id &&
          c[0].eventKey === 'policy.acknowledgement.requested',
      ),
    ).toHaveLength(1);
    emit.mockRestore();
  });

  it('14. the acknowledgement keeps the hash it was given even when the policy is edited later', async () => {
    const { policy, camp } = await launch();
    await ack(amy, camp.id);
    const before = await prisma.policyAcknowledgement.findFirstOrThrow({
      where: { campaignId: camp.id },
    });
    await prisma.policy.update({
      where: { id: policy.id },
      data: { description: 'Rewritten.' },
    });
    const after = await prisma.policyAcknowledgement.findFirstOrThrow({
      where: { campaignId: camp.id },
    });
    expect(after.contentHash).toBe(before.contentHash);
    const view = await call(amy, 'get', `/mine/${camp.id}`);
    expect(view.body.policyData).toMatchObject({ description: 'Be kind.' });
  });
});
