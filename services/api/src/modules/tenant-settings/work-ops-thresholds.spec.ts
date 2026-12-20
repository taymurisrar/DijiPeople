import { BadRequestException } from '@nestjs/common';
import { DEFAULT_TENANT_SETTINGS } from './tenant-settings.catalog';
import {
  TenantSettingsService,
  WORK_OPS_SETTING_BOUNDS,
} from './tenant-settings.service';
import { THRESHOLDS } from '../work-operations/operations-rules';

/**
 * WP-18.S2 residual. The work operations center reads its alert thresholds from the
 * tenant settings (system.workOps*). Defaults must equal the shipped constants, every
 * write is bounded, and the write goes through the same permission-gated, audited
 * PATCH /tenant-settings as every other setting.
 */
describe('work operations thresholds as tenant settings', () => {
  let service: TenantSettingsService;
  let upsertSettings: jest.Mock;
  let audit: jest.Mock;

  beforeEach(() => {
    upsertSettings = jest.fn();
    audit = jest.fn();
    const repository = {
      findTenantById: jest.fn().mockResolvedValue(null),
      findSettingsByTenant: jest.fn().mockResolvedValue([]),
      upsertSettings,
      upsertFeatures: jest.fn(),
    };
    service = new TenantSettingsService(
      repository as never,
      {
        getAllowedKeysByCategory: jest
          .fn()
          .mockReturnValue(
            new Map([
              ['system', new Set(Object.keys(WORK_OPS_SETTING_BOUNDS))],
            ]),
          ),
        invalidateTenantCache: jest.fn(),
      } as never,
      { getResolvedTenantFeatures: jest.fn() } as never,
      { log: audit } as never,
      { delete: jest.fn(), deleteByPrefix: jest.fn() } as never,
    );
  });

  const update = (key: string, value: unknown) =>
    service.updateTenantSettings(
      { tenantId: 'tenant-1', userId: 'user-1' } as never,
      { updates: [{ category: 'system', key, value }] } as never,
    );

  it('ships defaults identical to the constants the center always used', () => {
    const d = DEFAULT_TENANT_SETTINGS.system;
    expect(d.workOpsOvertimePercent).toBe(
      THRESHOLDS.SUSTAINED_OVERTIME.percentOfCapacityAtLeast,
    );
    expect(d.workOpsOvertimeMinDays).toBe(
      THRESHOLDS.SUSTAINED_OVERTIME.daysAtLeast,
    );
    expect(d.workOpsMissingTimePercent).toBe(
      THRESHOLDS.MISSING_TIME.percentOfCapacityAtLeast,
    );
    expect(d.workOpsMissingTimeMinCapacityMinutes).toBe(
      THRESHOLDS.MISSING_TIME.capacityMinutesAtLeast,
    );
    expect(d.workOpsOverAllocationPercent).toBe(
      THRESHOLDS.OVER_ALLOCATION.loadPercentAtLeast,
    );
    expect(d.workOpsUnderAllocationPercent).toBe(
      THRESHOLDS.readings.underAllocatedBelowPercent,
    );
    expect(d.workOpsLowOutputPercent).toBe(
      THRESHOLDS.readings.lowOutputBelowPercent,
    );
    expect(Object.keys(WORK_OPS_SETTING_BOUNDS).sort()).toEqual(
      Object.keys(d)
        .filter((k) => k.startsWith('workOps'))
        .sort(),
    );
  });

  it.each([
    ['workOpsOvertimePercent', 0],
    ['workOpsOvertimePercent', 101],
    ['workOpsOvertimeMinDays', 32],
    ['workOpsMissingTimePercent', 0],
    ['workOpsMissingTimeMinCapacityMinutes', 59],
    ['workOpsOverAllocationPercent', 99],
    ['workOpsUnderAllocationPercent', 100],
    ['workOpsLowOutputPercent', 1.5],
    ['workOpsLowOutputPercent', 'abc'],
  ])('rejects %s = %p and stores nothing', async (key, value) => {
    await expect(update(key, value)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(upsertSettings).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('accepts an in-range value, stores it and audits the change', async () => {
    await update('workOpsOvertimePercent', 15);
    expect(upsertSettings).toHaveBeenCalledTimes(1);
    const [, updates] = upsertSettings.mock.calls[0] as [string, unknown[]];
    expect(updates[0]).toMatchObject({
      category: 'system',
      key: 'workOpsOvertimePercent',
      value: 15,
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'TENANT_SETTINGS_UPDATED' }),
    );
  });
});
