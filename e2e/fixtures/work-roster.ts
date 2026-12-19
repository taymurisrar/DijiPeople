import { randomUUID } from 'node:crypto';
import { withGuiDb } from './work-database';

/**
 * Database helpers for Flow X (the roster, open shifts and swaps).
 *
 * Only what the product cannot be driven to produce through its own UI is written
 * here: shift templates with exact windows (the roster picks from them), an
 * approved leave request landing AFTER a swap was agreed (the "world changed"
 * case), a second real tenant with a roster of its own (for the 404 journeys), and
 * the removal of exactly what a run created. Everything is scoped by tenant slug
 * plus the run tag, and goes through the same guarded connection as the other
 * work fixtures (a database whose name ends _gui or _e2e, or nothing).
 */

export type RosterShifts = {
  day: string;
  short: string;
  longNight: string;
  codes: { day: string; short: string; longNight: string };
};

export type RosterSeed = {
  tenantId: string;
  shifts: RosterShifts;
  /** Remove every row this run created, in dependency order. */
  cleanup: (employeeIds: string[]) => Promise<void>;
};

async function tenantIdOf(db: import('pg').Client, slug: string): Promise<string> {
  const row = await db.query('select id from "Tenant" where slug = $1', [slug]);
  if (!row.rows[0]) throw new Error(`no tenant with slug ${slug}`);
  return row.rows[0].id as string;
}

/** Three shift templates with known windows, tagged so the run can remove them. */
export async function seedRosterShifts(slug: string, tag: string): Promise<RosterSeed> {
  const codes = {
    day: `RD${tag}`.toUpperCase(),
    short: `RS${tag}`.toUpperCase(),
    longNight: `RL${tag}`.toUpperCase(),
  };
  const ids = await withGuiDb(async (db) => {
    const tenantId = await tenantIdOf(db, slug);
    const make = async (code: string, name: string, start: string, end: string, hours: number, night: boolean) => {
      const id = randomUUID();
      await db.query(
        `insert into "ShiftTemplate"
           (id, "tenantId", name, code, timezone, "startTime", "endTime", "breakMinutes", "expectedHours", "isNightShift", "updatedAt")
         values ($1, $2, $3, $4, 'UTC', $5, $6, 0, $7, $8, now())`,
        [id, tenantId, name, code, start, end, hours, night],
      );
      return id;
    };
    return {
      tenantId,
      day: await make(codes.day, `Roster day ${tag}`, '08:00', '16:00', 8, false),
      short: await make(codes.short, `Roster short ${tag}`, '08:00', '12:00', 4, false),
      longNight: await make(codes.longNight, `Roster long night ${tag}`, '22:00', '10:00', 12, true),
    };
  });
  return {
    tenantId: ids.tenantId,
    shifts: { day: ids.day, short: ids.short, longNight: ids.longNight, codes },
    cleanup: (employeeIds) =>
      withGuiDb(async (db) => {
        const shiftIds = [ids.day, ids.short, ids.longNight];
        await db.query(`delete from "OpenShift" where "tenantId" = $1 and "shiftTemplateId" = any($2::text[])`, [
          ids.tenantId,
          shiftIds,
        ]);
        // swaps and entries of the run's people only; the demo tenant's own data is untouched
        await db.query(
          `delete from "ShiftSwapRequest" where "tenantId" = $1 and "requesterEmployeeId" = any($2::text[]) and "counterpartEmployeeId" = any($2::text[])`,
          [ids.tenantId, employeeIds],
        );
        await db.query(`delete from "RosterEntry" where "tenantId" = $1 and "employeeId" = any($2::text[])`, [
          ids.tenantId,
          employeeIds,
        ]);
        await db.query(`delete from "ShiftTemplate" where "tenantId" = $1 and id = any($2::text[])`, [ids.tenantId, shiftIds]);
      }).then(() => undefined),
  };
}

/** Approved leave for one person on one day, inserted directly; returns what to delete. */
export async function insertApprovedLeave(
  slug: string,
  employeeId: string,
  date: string,
  tag: string,
): Promise<{ id: string; remove: () => Promise<void> }> {
  return withGuiDb(async (db) => {
    const tenantId = await tenantIdOf(db, slug);
    let typeId = (
      await db.query(`select id from "LeaveType" where "tenantId" = $1 and code = $2`, [tenantId, `RX${tag}`.toUpperCase()])
    ).rows[0]?.id as string | undefined;
    if (!typeId) {
      typeId = randomUUID();
      await db.query(
        `insert into "LeaveType" (id, "tenantId", name, code, category, "updatedAt") values ($1, $2, $3, $4, 'ANNUAL', now())`,
        [typeId, tenantId, `Roster leave ${tag}`, `RX${tag}`.toUpperCase()],
      );
    }
    const id = randomUUID();
    await db.query(
      `insert into "LeaveRequest" (id, "tenantId", "employeeId", "leaveTypeId", "startDate", "endDate", "totalDays", status, "updatedAt")
       values ($1, $2, $3, $4, $5::date, $5::date, 1, 'APPROVED', now())`,
      [id, tenantId, employeeId, typeId, date],
    );
    return {
      id,
      remove: () =>
        withGuiDb(async (inner) => {
          await inner.query(`delete from "LeaveRequest" where id = $1`, [id]);
          await inner.query(`delete from "LeaveType" where id = $1 and code = $2`, [typeId, `RX${tag}`.toUpperCase()]).catch(() => undefined);
        }).then(() => undefined),
    };
  });
}

/** What the audit trail holds for a roster action, newest first. */
export async function auditRows(slug: string, action: string, entityId?: string) {
  return withGuiDb(async (db) => {
    const tenantId = await tenantIdOf(db, slug);
    const result = await db.query(
      `select "entityId", "beforeSnapshot", "afterSnapshot" from "AuditLog"
         where "tenantId" = $1 and action = $2 and ($3::text is null or "entityId" = $3)
         order by "createdAt" desc limit 20`,
      [tenantId, action, entityId ?? null],
    );
    return result.rows as Array<{ entityId: string; beforeSnapshot: unknown; afterSnapshot: unknown }>;
  });
}

export type ForeignRoster = {
  tenantId: string;
  employeeId: string;
  openShiftId: string;
  swapId: string;
  entryId: string;
  cleanup: () => Promise<void>;
};

/**
 * A second, real tenant row holding an employee, a shift template, an open shift, a
 * roster entry and a swap between two people, so a journey can prove the API answers
 * 404 for ids it does not own. The people are copies of an existing employee row
 * re-homed to the new tenant (the same technique as the duties fixture).
 */
export async function seedForeignRoster(tag: string, copyEmployeeId: string): Promise<ForeignRoster> {
  const slug = `e2e-xr-${tag}`.toLowerCase();
  const ids = await withGuiDb(async (db) => {
    const customer = await db.query(`select id from "CustomerAccount" limit 1`);
    const tenant = await db.query(
      `insert into "Tenant" (id, "customerAccountId", name, slug, "updatedAt") values (gen_random_uuid()::text, $1, $2, $3, now()) returning id`,
      [customer.rows[0]?.id, `E2E XR ${tag}`, slug],
    );
    const tenantId = tenant.rows[0].id as string;
    const clone = async (suffix: string) =>
      (
        await db.query(
          `insert into "Employee"
             select (jsonb_populate_record(null::"Employee", to_jsonb(e)
               || (select jsonb_object_agg(k, null) from jsonb_object_keys(to_jsonb(e)) k where k like '%Id' and k not in ('id', 'tenantId'))
               || jsonb_build_object(
               'id', gen_random_uuid()::text, 'tenantId', $1::text, 'userId', null,
               'employeeCode', $3::text, 'email', null))).*
             from "Employee" e where e.id = $2 returning id`,
          [tenantId, copyEmployeeId, `XR-${tag}-${suffix}`],
        )
      ).rows[0].id as string;
    const a = await clone('a');
    const b = await clone('b');
    const shift = await db.query(
      `insert into "ShiftTemplate" (id, "tenantId", name, code, timezone, "startTime", "endTime", "expectedHours", "updatedAt")
       values (gen_random_uuid()::text, $1, 'Foreign shift', $2, 'UTC', '08:00', '16:00', 8, now()) returning id`,
      [tenantId, `XR${tag}`.toUpperCase()],
    );
    const open = await db.query(
      `insert into "OpenShift" (id, "tenantId", "forDate", "shiftTemplateId", "updatedAt")
       values (gen_random_uuid()::text, $1, current_date + 30, $2, now()) returning id`,
      [tenantId, shift.rows[0].id],
    );
    const entry = await db.query(
      `insert into "RosterEntry" (id, "tenantId", "employeeId", "forDate", "shiftTemplateId", "updatedAt")
       values (gen_random_uuid()::text, $1, $2, current_date + 31, $3, now()) returning id`,
      [tenantId, a, shift.rows[0].id],
    );
    const swap = await db.query(
      `insert into "ShiftSwapRequest" (id, "tenantId", "requesterEmployeeId", "counterpartEmployeeId", "requesterDate", "counterpartDate", status, "updatedAt")
       values (gen_random_uuid()::text, $1, $2, $3, current_date + 31, current_date + 31, 'PENDING_APPROVAL', now()) returning id`,
      [tenantId, a, b],
    );
    return {
      tenantId,
      employeeId: a,
      openShiftId: open.rows[0].id as string,
      swapId: swap.rows[0].id as string,
      entryId: entry.rows[0].id as string,
    };
  });
  return {
    ...ids,
    cleanup: () =>
      withGuiDb(async (db) => {
        for (const table of ['ShiftSwapRequest', 'OpenShift', 'RosterEntry', 'ShiftTemplate', 'Employee']) {
          await db.query(`delete from "${table}" where "tenantId" = $1`, [ids.tenantId]);
        }
        await db.query(`delete from "Tenant" where id = $1`, [ids.tenantId]);
      }).then(() => undefined),
  };
}

/** How many roster rows exist for these people on a date (0 = untouched). */
export async function rosterRowCount(employeeIds: string[], date: string): Promise<number> {
  return withGuiDb(async (db) => {
    const result = await db.query(
      `select count(*)::int as n from "RosterEntry" where "employeeId" = any($1::text[]) and "forDate" = $2::date`,
      [employeeIds, date],
    );
    return result.rows[0].n as number;
  });
}
