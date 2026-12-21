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
import { CertificationsSweepService } from '../src/modules/work-intelligence/certifications-sweep.service';
import {
  shiftLabel,
  zoneDayKey,
} from '../src/modules/work-intelligence/work-zone';
import { WorkZoneService } from '../src/modules/work-intelligence/work-zone.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-12.S6: certificate types, certificates, verification, renewal, revocation,
 * state and expiry reminders. Real database, real guards, real HTTP.
 *
 * Cast (one tenant unless stated): hana (HR: certifications read, submit and manage; employees
 * READ and WRITE at tenant level), lee (reads certificates tenant-wide, cannot manage), ana and
 * bo (employees: read and submit their own), outsider (another tenant's HR).
 *
 * Hand-calculated figures:
 *   issued 2026-01-31 + 1 month  -> expires 2026-02-28 (clamped); + 24 months -> 2028-01-31
 *   number 1234567890 -> last four 7890, masked ••••7890
 *   sweep clock 2026-12-10T12:00Z, offsets [60, 30, 7]:
 *     expires 2027-02-08 (60 days) -> stage 60      expires 2027-01-09 (30) -> stage 30
 *     expires 2026-12-17 (7)       -> stage 7       expires 2026-12-13 (3)  -> stage 7 (one, not a burst)
 *     expires 2026-12-10 (today)   -> stage 7       expires 2026-12-09 (-1) -> stage -1 (expired)
 *     expires 2027-03-01 (81)      -> nothing       => 6 sent; a second pass sends 0;
 *   a day later (2026-12-11) the cert that expired today is now past: 1 more (stage -1).
 */
describeWithDatabase()('Certifications (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let hana: HttpActor;
  let lee: HttpActor;
  let ana: HttpActor;
  let bo: HttpActor;
  let outsider: HttpActor;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);
  const S = SecurityAccessLevel;
  const P = SecurityPrivilege;
  const NOW = new Date('2026-12-10T12:00:00Z');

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
    cert: Partial<Record<SecurityPrivilege, SecurityAccessLevel>>,
    forTenant = tenantId,
    level: SecurityAccessLevel = S.SELF,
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
      data: Object.entries(cert).map(([privilege, accessLevel]) => ({
        tenantId: forTenant,
        roleId: role.id,
        entityKey: ENTITY_KEYS.CERTIFICATIONS,
        privilege: privilege as SecurityPrivilege,
        accessLevel,
      })),
    });
    return made.actor;
  };

  let typeId: string;
  let evidenceTypeId: string;
  let monthTypeId: string;
  let anaDoc: string;
  let boDoc: string;
  let today: string;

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
    fixtures = new DbFixtures(prisma, 'wce');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wce');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    const self = ['certifications.read', 'certifications.submit'];
    hana = await mk(
      'hana',
      unit,
      [...self, 'certifications.manage'],
      {
        [P.READ]: S.TENANT,
        [P.CREATE]: S.TENANT,
        [P.MANAGE]: S.TENANT,
      },
      tenantId,
      S.TENANT,
      [P.READ, P.WRITE],
    );
    lee = await mk(
      'lee',
      unit,
      ['certifications.read'],
      { [P.READ]: S.TENANT },
      tenantId,
      S.TENANT,
    );
    ana = await mk('ana', unit, self, { [P.READ]: S.SELF, [P.CREATE]: S.SELF });
    bo = await mk('bo', unit, self, { [P.READ]: S.SELF, [P.CREATE]: S.SELF });

    const other = await fixtures.createTenant('wcex');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk(
      'outsider',
      unitX,
      [...self, 'certifications.manage'],
      { [P.READ]: S.TENANT, [P.CREATE]: S.TENANT, [P.MANAGE]: S.TENANT },
      other.id,
      S.TENANT,
      [P.READ, P.WRITE],
    );

    const mkDoc = async (employeeId: string, name: string) => {
      const doc = await prisma.document.create({
        data: { tenantId, originalFileName: name, title: name },
        select: { id: true },
      });
      await prisma.documentLink.create({
        data: {
          tenantId,
          documentId: doc.id,
          entityType: 'EMPLOYEE',
          entityId: employeeId,
          employeeId,
        },
      });
      return doc.id;
    };
    anaDoc = await mkDoc(emp.ana, 'ana-certificate.pdf');
    boDoc = await mkDoc(emp.bo, 'bo-certificate.pdf');
    const zone = await app.get(WorkZoneService).tenantZone(tenantId);
    today = zoneDayKey(Date.now(), zone);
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
      await attempt('reminders', () =>
        prisma.certificationReminder.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('renewal links', () =>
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
      await attempt('document links', () =>
        prisma.documentLink.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('documents', () =>
        prisma.document.deleteMany({ where: { tenantId: tenants } }),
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

  describe('types', () => {
    it('HR defines types; a duplicate name is 409; employees cannot define; archive hides and restore returns', async () => {
      const first = await call(hana, 'post', '/certification-types', {
        name: 'First aid',
        validityMonths: 24,
      });
      expect(first.status).toBe(201);
      typeId = first.body.id;
      expect(first.body.reminderOffsetsDays).toEqual([60, 30, 7]);
      const dup = await call(hana, 'post', '/certification-types', {
        name: 'First  Aid',
      });
      expect(dup.status).toBe(409);
      expect(code(dup.body)).toBe('CERTIFICATION_TYPE_EXISTS');
      evidenceTypeId = (
        await call(hana, 'post', '/certification-types', {
          name: 'Forklift licence',
          requiresEvidence: true,
        })
      ).body.id;
      monthTypeId = (
        await call(hana, 'post', '/certification-types', {
          name: 'Monthly check',
          validityMonths: 1,
        })
      ).body.id;
      expect(
        (await call(ana, 'post', '/certification-types', { name: 'Nope' }))
          .status,
      ).toBe(403);
      expect(
        (await call(ana, 'post', `/certification-types/${typeId}/archive`))
          .status,
      ).toBe(403);
      expect(
        (
          await call(
            hana,
            'post',
            `/certification-types/${monthTypeId}/archive`,
          )
        ).status,
      ).toBe(201);
      const listed = await call(ana, 'get', '/certification-types');
      expect(listed.body.items.map((t: { id: string }) => t.id)).not.toContain(
        monthTypeId,
      );
      expect(
        (
          await call(
            hana,
            'post',
            `/certification-types/${monthTypeId}/archive`,
          )
        ).status,
      ).toBe(409);
      expect(
        (
          await call(
            hana,
            'post',
            `/certification-types/${monthTypeId}/restore`,
          )
        ).status,
      ).toBe(201);
    });

    it('another tenant sees none of these types and cannot touch them', async () => {
      const list = await call(outsider, 'get', '/certification-types');
      expect(list.body.items).toEqual([]);
      expect(
        (
          await call(outsider, 'patch', `/certification-types/${typeId}`, {
            name: 'x1',
          })
        ).status,
      ).toBe(404);
    });
  });

  let anaCert: string;

  describe('submitting', () => {
    it('computes the expiry from the validity, clamping to the month end', async () => {
      const month = await call(ana, 'post', '/certifications', {
        typeId: monthTypeId,
        issuedOn: '2026-01-31',
      });
      expect(month.status).toBe(201);
      expect(month.body.expiresOn).toBe('2026-02-28');
      const two = await call(ana, 'post', '/certifications', {
        typeId,
        issuedOn: '2026-01-31',
        issuer: 'Red Cross',
        number: '1234567890',
      });
      expect(two.status).toBe(201);
      expect(two.body.expiresOn).toBe('2028-01-31');
      expect(two.body.state).toBe('PENDING');
      anaCert = two.body.id;
    });

    it('shows the full number only to the holder and managers; others see the last four', async () => {
      const holder = await call(ana, 'get', `/certifications/${anaCert}`);
      expect(holder.body.number).toBe('1234567890');
      const hr = await call(hana, 'get', `/certifications/${anaCert}`);
      expect(hr.body.number).toBe('1234567890');
      const reader = await call(lee, 'get', `/certifications/${anaCert}`);
      expect(reader.status).toBe(200);
      expect(reader.body.number).toBeNull();
      expect(reader.body.numberMasked).toBe('••••7890');
      const stored = await prisma.employeeCertification.findFirstOrThrow({
        where: { id: anaCert },
        select: { numberEnc: true, numberLast4: true },
      });
      expect(stored.numberLast4).toBe('7890');
      expect(stored.numberEnc).toBeTruthy();
      expect(stored.numberEnc).not.toContain('1234567890');
      // No number in any audit snapshot.
      const audits = JSON.stringify(
        await prisma.auditLog.findMany({
          where: { tenantId, entityType: 'EmployeeCertification' },
          select: { afterSnapshot: true },
        }),
      );
      expect(audits).not.toContain('1234567890');
    });

    it('refuses bad dates, missing or foreign evidence, and smuggled fields', async () => {
      const base = { typeId, issuedOn: '2026-03-01' };
      expect(
        (
          await call(ana, 'post', '/certifications', {
            ...base,
            issuedOn: '2026-02-30',
          })
        ).status,
      ).toBe(400);
      const before = await call(ana, 'post', '/certifications', {
        ...base,
        expiresOn: '2026-02-01',
      });
      expect(before.status).toBe(400);
      expect(code(before.body)).toBe('CERTIFICATION_DATES_INVALID');
      const noDoc = await call(ana, 'post', '/certifications', {
        typeId: evidenceTypeId,
        issuedOn: '2026-03-01',
      });
      expect(code(noDoc.body)).toBe('CERTIFICATION_EVIDENCE_REQUIRED');
      const foreign = await call(ana, 'post', '/certifications', {
        typeId: evidenceTypeId,
        issuedOn: '2026-03-01',
        evidenceDocumentId: boDoc,
      });
      expect(foreign.status).toBe(400);
      expect(code(foreign.body)).toBe('CERTIFICATION_EVIDENCE_NOT_FOUND');
      const ok = await call(ana, 'post', '/certifications', {
        typeId: evidenceTypeId,
        issuedOn: '2026-03-01',
        evidenceDocumentId: anaDoc,
      });
      expect(ok.status).toBe(201);
      expect(ok.body.expiresOn).toBeNull();
      expect(
        (
          await call(ana, 'post', '/certifications', {
            ...base,
            verification: 'VERIFIED',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(ana, 'post', '/certifications', {
            ...base,
            tenantId: otherTenantId,
          })
        ).status,
      ).toBe(400);
    });

    it('an employee records only their own; HR may record for someone in reach; isolation holds', async () => {
      const other = await call(ana, 'post', '/certifications', {
        typeId,
        issuedOn: '2026-03-01',
        employeeId: emp.bo,
      });
      expect(other.status).toBe(403);
      const forBo = await call(hana, 'post', '/certifications', {
        typeId,
        issuedOn: '2026-03-01',
        employeeId: emp.bo,
      });
      expect(forBo.status).toBe(201);
      expect(forBo.body.employeeId).toBe(emp.bo);
      expect(
        (
          await call(outsider, 'post', '/certifications', {
            typeId,
            issuedOn: '2026-03-01',
            employeeId: emp.bo,
          })
        ).status,
      ).toBe(404);
      expect((await call(bo, 'get', `/certifications/${anaCert}`)).status).toBe(
        404,
      );
      const boList = await call(bo, 'get', '/certifications');
      expect(
        boList.body.items.every(
          (c: { employeeId: string }) => c.employeeId === emp.bo,
        ),
      ).toBe(true);
      expect(
        (await call(outsider, 'get', `/certifications/${anaCert}`)).status,
      ).toBe(404);
      const outList = await call(outsider, 'get', '/certifications');
      expect(outList.body.items).toEqual([]);
    });
  });

  describe('verification, renewal and revocation', () => {
    it('only someone other than the holder verifies; a non-manager cannot; once only', async () => {
      expect(
        (await call(ana, 'post', `/certifications/${anaCert}/verify`)).status,
      ).toBe(403);
      expect(
        (await call(lee, 'post', `/certifications/${anaCert}/verify`)).status,
      ).toBe(403);
      expect(
        (await call(outsider, 'post', `/certifications/${anaCert}/verify`))
          .status,
      ).toBe(404);
      // HR's own certificate cannot be verified by HR.
      const own = await call(hana, 'post', '/certifications', {
        typeId,
        issuedOn: '2026-03-01',
      });
      const self = await call(
        hana,
        'post',
        `/certifications/${own.body.id}/verify`,
      );
      expect(self.status).toBe(403);
      expect(code(self.body)).toBe('CERTIFICATION_SELF_REVIEW');
      const ok = await call(hana, 'post', `/certifications/${anaCert}/verify`);
      expect(ok.status).toBe(201);
      expect(ok.body.verification).toBe('VERIFIED');
      expect(ok.body.state).not.toBe('PENDING');
      expect(
        (await call(hana, 'post', `/certifications/${anaCert}/verify`)).status,
      ).toBe(409);
    });

    it('a renewal is a new pending record; the old one stands until the new one is verified', async () => {
      const renewal = await call(
        ana,
        'post',
        `/certifications/${anaCert}/renew`,
        {
          issuedOn: '2026-12-01',
          number: 'RENEW-9999',
        },
      );
      expect(renewal.status).toBe(201);
      expect(renewal.body.state).toBe('PENDING');
      expect(renewal.body.renewedFromId).toBe(anaCert);
      const old = await call(ana, 'get', `/certifications/${anaCert}`);
      expect(old.body.state).not.toBe('SUPERSEDED');
      expect(old.body.renewedById).toBe(renewal.body.id);
      // One renewal per certificate, and a pending one cannot itself be renewed.
      expect(
        (
          await call(ana, 'post', `/certifications/${anaCert}/renew`, {
            issuedOn: '2026-12-02',
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await call(ana, 'post', `/certifications/${renewal.body.id}/renew`, {
            issuedOn: '2026-12-02',
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await call(bo, 'post', `/certifications/${anaCert}/renew`, {
            issuedOn: '2026-12-02',
          })
        ).status,
      ).toBe(404);
      const verified = await call(
        hana,
        'post',
        `/certifications/${renewal.body.id}/verify`,
      );
      expect(verified.body.verification).toBe('VERIFIED');
      expect(verified.body.expiresOn).toBe('2028-12-01');
      expect(
        (await call(ana, 'get', `/certifications/${anaCert}`)).body.state,
      ).toBe('SUPERSEDED');
    });

    it('revoking needs a reason, is visible at once, and a revoked certificate cannot be renewed', async () => {
      const made = await call(ana, 'post', '/certifications', {
        typeId,
        issuedOn: '2026-05-01',
      });
      const id = made.body.id;
      expect(
        (await call(hana, 'post', `/certifications/${id}/revoke`, {})).status,
      ).toBe(400);
      expect(
        (
          await call(ana, 'post', `/certifications/${id}/revoke`, {
            reason: 'mine',
          })
        ).status,
      ).toBe(403);
      await call(hana, 'post', `/certifications/${id}/verify`);
      const revoked = await call(hana, 'post', `/certifications/${id}/revoke`, {
        reason: 'Issued in error',
      });
      expect(revoked.status).toBe(201);
      expect(revoked.body.state).toBe('REVOKED');
      expect(revoked.body.revokeReason).toBe('Issued in error');
      expect((await call(ana, 'get', `/certifications/${id}`)).body.state).toBe(
        'REVOKED',
      );
      expect(
        (
          await call(hana, 'post', `/certifications/${id}/revoke`, {
            reason: 'again',
          })
        ).status,
      ).toBe(409);
      const renew = await call(ana, 'post', `/certifications/${id}/renew`, {
        issuedOn: '2026-06-01',
      });
      expect(renew.status).toBe(409);
      expect(code(renew.body)).toBe('CERTIFICATION_REVOKED');
    });

    it('audit rows carry the submission, verification, renewal and revocation', async () => {
      const actions = (
        await prisma.auditLog.findMany({
          where: { tenantId, entityType: 'EmployeeCertification' },
          select: { action: true },
        })
      ).map((a) => a.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'CERTIFICATION_SUBMITTED',
          'CERTIFICATION_VERIFIED',
          'CERTIFICATION_RENEWED',
          'CERTIFICATION_REVOKED',
        ]),
      );
    });
  });

  describe('state by date', () => {
    const verified = async (employeeId: string, expiresOn: string | null) =>
      (
        await prisma.employeeCertification.create({
          data: {
            tenantId,
            employeeId,
            typeId,
            issuedOn: new Date('2020-01-01T00:00:00Z'),
            expiresOn: expiresOn ? new Date(`${expiresOn}T00:00:00Z`) : null,
            verification: 'VERIFIED',
          },
          select: { id: true },
        })
      ).id;

    it('is valid through the expiry day, expiring inside the widest offset, expired the day after', async () => {
      const ids: Record<string, string> = {
        today: await verified(emp.bo, today),
        yesterday: await verified(emp.bo, shiftLabel(today, -1)),
        in61: await verified(emp.bo, shiftLabel(today, 61)),
        in60: await verified(emp.bo, shiftLabel(today, 60)),
        open: await verified(emp.bo, null),
      };
      const states: Record<string, string> = {};
      for (const [k, id] of Object.entries(ids)) {
        states[k] = (await call(bo, 'get', `/certifications/${id}`)).body.state;
      }
      expect(states).toEqual({
        today: 'EXPIRING',
        yesterday: 'EXPIRED',
        in61: 'VALID',
        in60: 'EXPIRING',
        open: 'VALID',
      });
      const expired = await call(
        hana,
        'get',
        '/certifications?state=EXPIRED&pageSize=100',
      );
      expect(expired.body.items.map((c: { id: string }) => c.id)).toContain(
        ids.yesterday,
      );
      expect(
        expired.body.items.every(
          (c: { state: string }) => c.state === 'EXPIRED',
        ),
      ).toBe(true);
      expect(
        (await call(bo, 'get', `/certifications/${ids.yesterday}`)).body
          .daysLeft,
      ).toBe(-1);
    });
  });

  describe('expiry reminders', () => {
    it('sends the closest stage once, never a burst, and expired once more the day after', async () => {
      await prisma.certificationReminder.deleteMany({ where: { tenantId } });
      await prisma.employeeCertification.updateMany({
        where: { tenantId },
        data: { supersededAt: new Date() },
      });
      const mkCert = async (
        expiresOn: string,
        extra: Record<string, unknown> = {},
      ) =>
        (
          await prisma.employeeCertification.create({
            data: {
              tenantId,
              employeeId: emp.ana,
              typeId,
              issuedOn: new Date('2020-01-01T00:00:00Z'),
              expiresOn: new Date(`${expiresOn}T00:00:00Z`),
              verification: 'VERIFIED',
              ...extra,
            },
            select: { id: true },
          })
        ).id;
      const c60 = await mkCert('2027-02-08');
      const c30 = await mkCert('2027-01-09');
      const c7 = await mkCert('2026-12-17');
      const c3 = await mkCert('2026-12-13');
      const cToday = await mkCert('2026-12-10');
      const cExpired = await mkCert('2026-12-09');
      await mkCert('2027-03-01');
      await mkCert('2026-12-11', { verification: 'PENDING' });
      await mkCert('2026-12-11', { verification: 'REVOKED' });

      const sweep = app.get(CertificationsSweepService);
      expect(await sweep.sendReminders(tenantId, NOW)).toBe(6);
      const stages = Object.fromEntries(
        (
          await prisma.certificationReminder.findMany({
            where: { tenantId },
            select: { certificationId: true, offsetDays: true },
          })
        ).map((r) => [r.certificationId, r.offsetDays]),
      );
      expect(stages[c60]).toBe(60);
      expect(stages[c30]).toBe(30);
      expect(stages[c7]).toBe(7);
      expect(stages[c3]).toBe(7);
      expect(stages[cToday]).toBe(7);
      expect(stages[cExpired]).toBe(-1);
      expect(Object.keys(stages)).toHaveLength(6);
      // Idempotent.
      expect(await sweep.sendReminders(tenantId, NOW)).toBe(0);
      // A day later only the certificate that expired today has a new stage.
      expect(
        await sweep.sendReminders(tenantId, new Date('2026-12-11T12:00:00Z')),
      ).toBe(1);
      expect(
        (
          await prisma.certificationReminder.findFirstOrThrow({
            where: { certificationId: cToday, offsetDays: -1 },
          })
        ).id,
      ).toBeTruthy();
    });
  });
});
