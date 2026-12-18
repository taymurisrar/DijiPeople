import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveValidTimeZone } from '../../common/utils/time-zone';
import type {
  CapacityFacts,
  ScheduleView,
} from '../work-items/work-schedule-capacity';
import { TenantSettingsResolverService } from '../tenant-settings/tenant-settings-resolver.service';
import { safeZone, zoneDayKey } from './work-zone';

/*
 * DP-MASTER WP-15.S2 residual 6. Which zone cuts a person's (or a project's) days.
 *
 * Order: the zone of the work schedule in force for the person, else the tenant's own
 * zone. A project has no schedule of its own, so a retainer period is cut in the
 * tenant's default work schedule zone, else the tenant zone. Never the server's.
 */
@Injectable()
export class WorkZoneService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: TenantSettingsResolverService,
  ) {}

  async tenantZone(tenantId: string): Promise<string> {
    const org = await this.settings.getOrganizationSettings(tenantId);
    return safeZone(resolveValidTimeZone(org.timezone));
  }

  /** The tenant's default active work schedule zone, else the tenant zone. */
  async tenantWorkZone(tenantId: string): Promise<string> {
    const schedule = await this.prisma.workSchedule.findFirst({
      where: { tenantId, isActive: true, status: 'ACTIVE', isDefault: true },
      select: { timezone: true },
    });
    return schedule?.timezone
      ? safeZone(schedule.timezone)
      : this.tenantZone(tenantId);
  }
}

const clock = (value: string | null | undefined) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(value ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * Minutes after local midnight at which this schedule's work day begins: the end of
 * its overnight shift (22:00-06:00 begins days at 06:00), else 0. The earliest end of
 * any overnight working row is used, capped at noon, so the cut is never later than
 * the first shift to finish. A schedule with no overnight row is cut at midnight.
 */
export function overnightDayStart(
  view: ScheduleView | null | undefined,
): number {
  if (!view) return 0;
  const ends: number[] = [];
  const consider = (
    start: string | null | undefined,
    end: string | null | undefined,
  ) => {
    const a = clock(start);
    const b = clock(end);
    if (a !== null && b !== null && b < a && b <= 12 * 60) ends.push(b);
  };
  consider(view.standardStartTime, view.standardEndTime);
  for (const row of view.days) {
    if (!row.isWorkingDay) continue;
    consider(
      row.shift?.startTime ?? row.startTime,
      row.shift?.endTime ?? row.endTime,
    );
  }
  return ends.length ? Math.min(...ends) : 0;
}

/** The work-day start for one person over a period (see personZone). */
export function personDayStart(
  schedules: CapacityFacts,
  employeeId: string,
  from: Date,
): number {
  return overnightDayStart(
    schedules.get(employeeId)?.scheduleOn(from.toISOString().slice(0, 10)),
  );
}

/**
 * The zone for one person over a period: the schedule in force on the period's first
 * day (in the fallback zone's calendar), else the fallback. One zone per person per
 * request: a mid-period zone change is read in the zone it started in.
 */
export function personZone(
  schedules: CapacityFacts,
  employeeId: string,
  from: Date,
  fallback: string,
): string {
  const view = schedules
    .get(employeeId)
    ?.scheduleOn(zoneDayKey(from.getTime(), 'UTC'));
  return view?.timezone ? safeZone(view.timezone) : fallback;
}
