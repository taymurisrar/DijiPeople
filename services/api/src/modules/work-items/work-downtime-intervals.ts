import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { Interval } from '../contributions/contribution-math';

/*
 * DP-MASTER WP-38.S3. The one tenant-scoped read of recorded equipment/asset outages
 * that reduce capacity, shared by utilization, the delivery planner and workload so
 * they cannot disagree about which outages count. Only ACTIVE (not voided) events
 * count, and of those only CONFIRMED ones: a self-reported outage that nobody has reviewed,
 * or one a reviewer rejected, removes no capacity from anyone. An outage with no end runs to `now` and is never projected into the future,
 * because nobody knows when it will end.
 */
export function activeOutageWhere(
  tenantId: string,
  employeeIds: string[],
  from: Date,
  to: Date,
): Prisma.WorkDowntimeEventWhereInput {
  return {
    tenantId,
    status: 'ACTIVE',
    reviewStatus: 'CONFIRMED',
    startsAt: { lt: to },
    OR: [{ endsAt: null }, { endsAt: { gt: from } }],
    affectedEmployeeIds: { hasSome: employeeIds },
  };
}

export async function loadOutageIntervals(
  prisma: Pick<PrismaService, 'workDowntimeEvent'>,
  tenantId: string,
  employeeIds: string[],
  from: Date,
  to: Date,
  now: Date = new Date(),
): Promise<Map<string, Interval[]>> {
  const byEmployee = new Map<string, Interval[]>(
    employeeIds.map((id) => [id, []]),
  );
  if (!employeeIds.length) return byEmployee;
  const rows = await prisma.workDowntimeEvent.findMany({
    where: activeOutageWhere(tenantId, employeeIds, from, to),
    select: { startsAt: true, endsAt: true, affectedEmployeeIds: true },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: 5_000,
  });
  for (const row of rows) {
    const interval = {
      start: row.startsAt.getTime(),
      end: (row.endsAt ?? now).getTime(),
    };
    if (!(interval.end > interval.start)) continue;
    for (const id of row.affectedEmployeeIds)
      byEmployee.get(id)?.push(interval);
  }
  return byEmployee;
}

function validZone(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value.trim() });
    return value.trim();
  } catch {
    return null;
  }
}

/**
 * The tenant's own zone, for the day a person has no schedule to name one (owner
 * decision E: schedule zone first, tenant zone next, and only then UTC). Organization
 * zone wins over the system default, as the settings resolver orders them.
 */
export async function loadTenantTimezone(
  prisma: Pick<PrismaService, 'tenantSetting'>,
  tenantId: string,
): Promise<string> {
  const rows = await prisma.tenantSetting.findMany({
    where: {
      tenantId,
      OR: [
        { category: 'organization', key: 'timezone' },
        { category: 'system', key: 'defaultTimezone' },
      ],
    },
    select: { category: true, value: true },
    take: 10,
  });
  const pick = (category: string) =>
    validZone(rows.find((r) => r.category === category)?.value);
  return pick('organization') ?? pick('system') ?? 'UTC';
}
