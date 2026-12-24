import { TENANT_FEATURE_KEY_LIST } from '../../../common/constants/tenant-features';
import { validateWorkProfileDefinition } from '../../work-profiles/work-profile-definition';
import {
  INDUSTRY_PACKS,
  PACK_UNITS,
  findIndustryPack,
  unitsForProfiles,
} from './industry-packs';
import {
  planIndustrySetup,
  type FeatureState,
  type IndustrySelection,
  type IndustrySetupState,
} from './industry-wizard';

const pack = findIndustryPack('healthcare')!;

const allFeatures = (
  overrides: Partial<Record<string, Partial<FeatureState>>> = {},
) =>
  TENANT_FEATURE_KEY_LIST.map(
    (key): FeatureState => ({
      key,
      label: key,
      isIncludedInPlan: true,
      isEnabled: false,
      ...overrides[key],
    }),
  );

const state = (
  patch: Partial<IndustrySetupState> = {},
): IndustrySetupState => ({
  currentIndustry: null,
  features: allFeatures({ 'work-management': { isEnabled: true } }),
  existingUnits: [],
  existingProfiles: [],
  canManageWorkProfiles: true,
  ...patch,
});

const selection = (
  patch: Partial<IndustrySelection> = {},
): IndustrySelection => ({
  enableFeatureKeys: ['leave', 'attendance'],
  disableFeatureKeys: [],
  profileKeys: pack.profiles.map((profile) => profile.key),
  overwriteIndustry: false,
  ...patch,
});

describe('industry packs', () => {
  it('every pack profile is a valid work profile definition', () => {
    for (const industry of INDUSTRY_PACKS) {
      for (const profile of industry.profiles) {
        expect(validateWorkProfileDefinition(profile.definition)).toEqual([]);
      }
    }
  });

  it('every suggested module is a real feature key and every unit key is defined', () => {
    const unitKeys = new Set(Object.values(PACK_UNITS).map((unit) => unit.key));
    for (const industry of INDUSTRY_PACKS) {
      for (const key of industry.featureKeys) {
        expect(TENANT_FEATURE_KEY_LIST).toContain(key);
      }
      for (const unit of unitsForProfiles(industry.profiles)) {
        expect(unitKeys.has(unit.key)).toBe(true);
      }
    }
  });

  it('covers the seven industries the master plan names', () => {
    expect(INDUSTRY_PACKS.map((industry) => industry.key).sort()).toEqual([
      'bpo',
      'general-services',
      'healthcare',
      'manufacturing',
      'professional-services',
      'real-estate',
      'retail',
    ]);
  });
});

describe('planIndustrySetup', () => {
  it('plans the industry, the modules and the profiles for a fresh tenant', () => {
    const { diff } = planIndustrySetup({
      pack,
      selection: selection(),
      state: state(),
    });
    expect(diff.industry.action).toBe('set');
    expect(diff.features.map((row) => [row.key, row.action])).toEqual([
      ['attendance', 'enable'],
      ['leave', 'enable'],
    ]);
    expect(diff.profiles.map((row) => row.action)).toEqual([
      'create',
      'create',
    ]);
    expect(diff.units.map((unit) => unit.action)).toEqual(
      ['create', 'create', 'create'].slice(0, diff.units.length),
    );
    expect(diff.changeCount).toBe(1 + 2 + diff.units.length + 2);
  });

  it('never enables a module the plan does not include', () => {
    const { diff } = planIndustrySetup({
      pack,
      selection: selection({ enableFeatureKeys: ['payroll'] }),
      state: state({
        features: allFeatures({
          'work-management': { isEnabled: true },
          payroll: { isIncludedInPlan: false },
        }),
      }),
    });
    expect(diff.features).toEqual([
      expect.objectContaining({ key: 'payroll', action: 'not-entitled' }),
    ]);
  });

  it('refuses to manage the baseline feature and unknown keys', () => {
    const { diff } = planIndustrySetup({
      pack,
      selection: selection({
        enableFeatureKeys: ['data-import-export'],
        disableFeatureKeys: ['not-a-feature'],
      }),
      state: state(),
    });
    expect(diff.features.map((row) => row.action)).toEqual([
      'not-manageable',
      'not-manageable',
    ]);
    expect(diff.changeCount).toBeGreaterThan(0);
    expect(diff.features.some((row) => row.action === 'enable')).toBe(false);
  });

  it('disables only what is on, and leaves the rest unchanged', () => {
    const { diff } = planIndustrySetup({
      pack,
      selection: selection({
        enableFeatureKeys: [],
        disableFeatureKeys: ['leave', 'documents'],
      }),
      state: state({
        features: allFeatures({
          'work-management': { isEnabled: true },
          documents: { isEnabled: true },
        }),
      }),
    });
    expect(diff.features.map((row) => [row.key, row.action])).toEqual([
      ['documents', 'disable'],
      ['leave', 'unchanged'],
    ]);
  });

  it('re-running after an apply plans zero changes (idempotent)', () => {
    const first = planIndustrySetup({
      pack,
      selection: selection(),
      state: state(),
    });
    const applied = state({
      currentIndustry: pack.key,
      features: allFeatures({
        'work-management': { isEnabled: true },
        leave: { isEnabled: true },
        attendance: { isEnabled: true },
      }),
      existingUnits: unitsForProfiles(pack.profiles).map((unit) => ({
        ...unit,
        isActive: true,
      })),
      existingProfiles: pack.profiles.map((profile) => ({
        key: profile.key,
        name: profile.name,
        description: profile.description,
        isActive: true,
        hasDraft: false,
        latestPublishedDefinition: profile.definition,
      })),
    });
    const second = planIndustrySetup({
      pack,
      selection: selection(),
      state: applied,
    });
    expect(first.diff.changeCount).toBeGreaterThan(0);
    expect(second.diff.changeCount).toBe(0);
    expect(second.diff.profiles.map((row) => row.action)).toEqual([
      'unchanged',
      'unchanged',
    ]);
    expect(second.diff.fingerprint).not.toBe(first.diff.fingerprint);
  });

  it('keeps a profile the tenant has customised instead of rewriting it', () => {
    const [nurse] = pack.profiles;
    const { diff, creatableProfiles } = planIndustrySetup({
      pack,
      selection: selection({ profileKeys: [nurse.key], enableFeatureKeys: [] }),
      state: state({
        existingUnits: unitsForProfiles(pack.profiles).map((unit) => ({
          ...unit,
          isActive: true,
        })),
        existingProfiles: [
          {
            key: nurse.key,
            name: 'Ward nurse (edited)',
            description: null,
            isActive: true,
            hasDraft: false,
            latestPublishedDefinition: {
              workTypes: [{ ...nurse.definition.workTypes[0], name: 'Edited' }],
            },
          },
        ],
      }),
    });
    expect(diff.profiles[0].action).toBe('customised-kept');
    expect(creatableProfiles).toEqual([]);
    expect(diff.changeCount).toBe(1); // only the industry setting
  });

  it('reports a unit of another kind as a conflict and writes nothing for that profile', () => {
    const { diff, creatableProfiles } = planIndustrySetup({
      pack,
      selection: selection({ profileKeys: ['healthcare.front-desk'] }),
      state: state({
        existingUnits: [
          {
            key: PACK_UNITS.count.key,
            kind: 'DURATION',
            isActive: true,
            name: 'Mine',
          },
        ],
      }),
    });
    expect(diff.profiles[0].action).toBe('conflict');
    expect(diff.profiles[0].reasons.join(' ')).toContain('DURATION');
    expect(creatableProfiles).toEqual([]);
  });

  it('skips profiles when Work Management is unavailable, but enables it when the plan has it', () => {
    const off = state({
      features: allFeatures({
        'work-management': { isEnabled: false, isIncludedInPlan: false },
      }),
    });
    const blocked = planIndustrySetup({
      pack,
      selection: selection(),
      state: off,
    });
    expect(blocked.diff.profileSection).toBe('work-management-unavailable');
    expect(blocked.diff.profiles.every((row) => row.action === 'skipped')).toBe(
      true,
    );

    const turnsOn = planIndustrySetup({
      pack,
      selection: selection({ enableFeatureKeys: ['work-management'] }),
      state: state({
        features: allFeatures({ 'work-management': { isEnabled: false } }),
      }),
    });
    expect(turnsOn.diff.profileSection).toBe('ready');
    expect(turnsOn.diff.profiles.every((row) => row.action === 'create')).toBe(
      true,
    );
  });

  it('skips profiles for a caller without the work profiles permission', () => {
    const { diff } = planIndustrySetup({
      pack,
      selection: selection(),
      state: state({ canManageWorkProfiles: false }),
    });
    expect(diff.profileSection).toBe('permission-missing');
    expect(diff.profiles.every((row) => row.action === 'skipped')).toBe(true);
  });

  it('keeps a differing industry value unless overwrite is chosen', () => {
    const base = state({ currentIndustry: 'Textiles' });
    expect(
      planIndustrySetup({ pack, selection: selection(), state: base }).diff
        .industry.action,
    ).toBe('kept');
    expect(
      planIndustrySetup({
        pack,
        selection: selection({ overwriteIndustry: true }),
        state: base,
      }).diff.industry.action,
    ).toBe('replace');
    expect(
      planIndustrySetup({
        pack,
        selection: selection(),
        state: state({ currentIndustry: 'Healthcare' }),
      }).diff.industry.action,
    ).toBe('unchanged');
  });

  it('fingerprint changes with the plan and is stable for the same plan', () => {
    const a = planIndustrySetup({
      pack,
      selection: selection(),
      state: state(),
    });
    const b = planIndustrySetup({
      pack,
      selection: selection(),
      state: state(),
    });
    const c = planIndustrySetup({
      pack,
      selection: selection({ enableFeatureKeys: ['leave'] }),
      state: state(),
    });
    const d = planIndustrySetup({
      pack,
      selection: selection(),
      state: state({ currentIndustry: 'Healthcare' }),
    });
    // Same modules and profiles, but the industry setting no longer changes.
    expect(d.diff.fingerprint).not.toBe(a.diff.fingerprint);
    expect(a.diff.fingerprint).toBe(b.diff.fingerprint);
    expect(a.diff.fingerprint).not.toBe(c.diff.fingerprint);
  });
});
