/*
 * DP-MASTER/WP-25.S1. The pure rules of the industry setup wizard: given what the
 * tenant has now and what the user selected, what would applying do?
 *
 * No database, no clock. The same function produces the preview the user reads
 * and the plan the apply step writes, so the two cannot disagree; a fingerprint
 * of the plan is what binds an apply to the diff that was shown.
 *
 * Three rules hold the wizard together, and each is tested:
 *   1. It only moves tenant feature overrides WITHIN the plan: a module the plan
 *      does not include is reported `not-entitled` and never written.
 *   2. It never overwrites tenant customisation: a profile that already exists
 *      with another definition is `customised-kept`, a unit of another kind is a
 *      `conflict`; neither is written.
 *   3. Re-running converges: once applied, the same selection plans zero changes.
 */
import { createHash } from 'node:crypto';
import {
  planWorkProfileImport,
  profileComponent,
  unitComponent,
  type ExistingProfile,
  type ExistingUnit,
} from '../../work-profiles/work-profile-portable';
import {
  buildPackageArtifact,
  canonicalJson,
  type PortableComponent,
} from '../package-artifact';
import {
  BASELINE_FEATURE_KEYS,
  TENANT_FEATURE_KEYS,
} from '../../../common/constants/tenant-features';
import {
  unitsForProfiles,
  type IndustryPack,
  type PackProfile,
} from './industry-packs';

export type FeatureState = {
  key: string;
  label: string;
  isIncludedInPlan: boolean;
  isEnabled: boolean;
};

export type FeatureAction =
  | 'enable'
  | 'disable'
  | 'unchanged'
  | 'not-entitled'
  | 'not-manageable';

export type FeatureChange = {
  key: string;
  label: string;
  /** What the user asked for. */
  requested: 'enable' | 'disable';
  current: boolean;
  action: FeatureAction;
};

export type IndustrySettingAction = 'set' | 'replace' | 'unchanged' | 'kept';

export type ProfileAction =
  | 'create'
  | 'unchanged'
  | 'customised-kept'
  | 'conflict'
  | 'skipped';

export type ProfileChange = {
  key: string;
  name: string;
  action: ProfileAction;
  /** Why nothing is written for this profile, in plain words. */
  reasons: string[];
};

export type UnitChange = {
  key: string;
  name: string;
  action: 'create' | 'unchanged';
};

export type ProfileSectionStatus =
  | 'ready'
  | 'work-management-unavailable'
  | 'permission-missing';

export type IndustrySetupDiff = {
  industry: {
    key: string;
    label: string;
    current: string | null;
    action: IndustrySettingAction;
  };
  features: FeatureChange[];
  profileSection: ProfileSectionStatus;
  units: UnitChange[];
  profiles: ProfileChange[];
  changeCount: number;
  /** Binds an apply to exactly this diff. */
  fingerprint: string;
};

export type IndustrySelection = {
  enableFeatureKeys: readonly string[];
  disableFeatureKeys: readonly string[];
  profileKeys: readonly string[];
  overwriteIndustry: boolean;
};

export type IndustrySetupState = {
  currentIndustry: string | null;
  features: readonly FeatureState[];
  existingUnits: readonly ExistingUnit[];
  existingProfiles: readonly ExistingProfile[];
  canManageWorkProfiles: boolean;
};

/** Features the wizard is allowed to move: every catalogue key but the baseline. */
export const WIZARD_MANAGEABLE_FEATURE_KEYS: readonly string[] = Object.values(
  TENANT_FEATURE_KEYS,
).filter((key) => !BASELINE_FEATURE_KEYS.has(key));

const norm = (value: string | null | undefined) =>
  (value ?? '').trim().toLowerCase();

function planIndustrySetting(
  pack: IndustryPack,
  current: string | null,
  overwrite: boolean,
): IndustrySettingAction {
  const existing = norm(current);
  if (!existing) return 'set';
  if (existing === norm(pack.key) || existing === norm(pack.label)) {
    return 'unchanged';
  }
  return overwrite ? 'replace' : 'kept';
}

function planFeatures(
  selection: IndustrySelection,
  features: readonly FeatureState[],
): FeatureChange[] {
  const byKey = new Map(features.map((feature) => [feature.key, feature]));
  const rows: FeatureChange[] = [];
  const add = (key: string, requested: 'enable' | 'disable') => {
    const feature = byKey.get(key);
    const manageable = WIZARD_MANAGEABLE_FEATURE_KEYS.includes(key);
    const base = {
      key,
      label: feature?.label ?? key,
      requested,
      current: feature?.isEnabled ?? false,
    };
    if (!feature || !manageable) {
      rows.push({ ...base, action: 'not-manageable' });
    } else if (requested === 'enable') {
      if (feature.isEnabled) rows.push({ ...base, action: 'unchanged' });
      else if (!feature.isIncludedInPlan) {
        rows.push({ ...base, action: 'not-entitled' });
      } else rows.push({ ...base, action: 'enable' });
    } else {
      rows.push({
        ...base,
        action: feature.isEnabled ? 'disable' : 'unchanged',
      });
    }
  };
  [...new Set(selection.enableFeatureKeys)]
    .sort()
    .forEach((key) => add(key, 'enable'));
  [...new Set(selection.disableFeatureKeys)]
    .sort()
    .forEach((key) => add(key, 'disable'));
  return rows;
}

/** The portable components (units, then profiles) for a set of pack profiles. */
export function wizardComponents(
  profiles: readonly PackProfile[],
): PortableComponent[] {
  if (!profiles.length) return [];
  const { artifact } = buildPackageArtifact({
    manifest: {
      packageKey: 'wkp_wizard',
      displayName: 'Industry setup',
      description: null,
      version: '1.0.0',
      publisher: {
        publisherKey: 'workprofiles',
        displayName: 'Work profiles',
        prefix: 'wkp',
      },
      metadataSchemaVersion: '1.0.0',
      sourceEnvironmentType: null,
      releasedAt: null,
      dependencies: [],
      coreDependencies: [],
    },
    components: [
      ...unitsForProfiles(profiles).map(unitComponent),
      ...profiles.map((profile) =>
        profileComponent({
          key: profile.key,
          name: profile.name,
          description: profile.description,
          definition: profile.definition,
        }),
      ),
    ],
  });
  return artifact.components;
}

/**
 * Plans each selected profile on its own against what the tenant has, so one
 * profile's conflict does not block the others, then keeps only those that
 * would be created. `creatable` is what an apply writes.
 */
function planProfiles(
  profiles: readonly PackProfile[],
  state: IndustrySetupState,
  section: ProfileSectionStatus,
): { changes: ProfileChange[]; creatable: PackProfile[] } {
  const changes: ProfileChange[] = [];
  const creatable: PackProfile[] = [];
  for (const profile of profiles) {
    const base = { key: profile.key, name: profile.name };
    if (section !== 'ready') {
      changes.push({
        ...base,
        action: 'skipped',
        reasons: [
          section === 'permission-missing'
            ? 'Managing work profiles needs the work profiles permission.'
            : 'Work Management is not available on this plan.',
        ],
      });
      continue;
    }
    const plan = planWorkProfileImport({
      components: wizardComponents([profile]),
      existingUnits: state.existingUnits,
      existingProfiles: state.existingProfiles,
      options: { standalone: true, syncMetadata: false },
    });
    if (plan.problems.length) {
      changes.push({ ...base, action: 'conflict', reasons: plan.problems });
      continue;
    }
    const step = plan.items.find(
      (item) => item.key === `workProfile:${profile.key}`,
    );
    if (step?.action === 'create') {
      changes.push({ ...base, action: 'create', reasons: [] });
      creatable.push(profile);
    } else if (step?.action === 'unchanged') {
      changes.push({ ...base, action: 'unchanged', reasons: [] });
    } else {
      // The tenant's published definition differs from the pack: theirs wins.
      changes.push({
        ...base,
        action: 'customised-kept',
        reasons: [
          'This profile was changed in this workspace and is kept as it is.',
        ],
      });
    }
  }
  return { changes, creatable };
}

export type IndustrySetupPlan = {
  diff: IndustrySetupDiff;
  /** Profiles an apply will create, with the units they need. */
  creatableProfiles: PackProfile[];
};

export function planIndustrySetup(input: {
  pack: IndustryPack;
  selection: IndustrySelection;
  state: IndustrySetupState;
}): IndustrySetupPlan {
  const { pack, selection, state } = input;
  const selectedProfiles = pack.profiles.filter((profile) =>
    selection.profileKeys.includes(profile.key),
  );

  // Work Management is available when it is on and not being turned off, or
  // when this very run turns it on within the plan.
  const wm = state.features.find(
    (feature) => feature.key === TENANT_FEATURE_KEYS.WORK_MANAGEMENT,
  );
  const workManagementAvailable = Boolean(
    wm &&
    (selection.enableFeatureKeys.includes(wm.key)
      ? wm.isEnabled || wm.isIncludedInPlan
      : wm.isEnabled && !selection.disableFeatureKeys.includes(wm.key)),
  );

  const section: ProfileSectionStatus = !workManagementAvailable
    ? 'work-management-unavailable'
    : !state.canManageWorkProfiles
      ? 'permission-missing'
      : 'ready';

  const settingAction = planIndustrySetting(
    pack,
    state.currentIndustry,
    selection.overwriteIndustry,
  );
  const features = planFeatures(selection, state.features);
  const { changes: profiles, creatable } = planProfiles(
    selectedProfiles,
    state,
    section,
  );
  const existingUnitKeys = new Set(state.existingUnits.map((unit) => unit.key));
  const units: UnitChange[] = unitsForProfiles(creatable).map((unit) => ({
    key: unit.key,
    name: unit.name,
    action: existingUnitKeys.has(unit.key) ? 'unchanged' : 'create',
  }));

  const changeCount =
    (settingAction === 'set' || settingAction === 'replace' ? 1 : 0) +
    features.filter(
      (row) => row.action === 'enable' || row.action === 'disable',
    ).length +
    units.filter((unit) => unit.action === 'create').length +
    profiles.filter((profile) => profile.action === 'create').length;

  const fingerprint = createHash('sha256')
    .update(
      canonicalJson({
        industry: [pack.key, settingAction],
        features: features
          .filter((row) => row.action === 'enable' || row.action === 'disable')
          .map((row) => [row.key, row.action]),
        units: units.filter((u) => u.action === 'create').map((u) => u.key),
        profiles: profiles
          .filter((p) => p.action === 'create')
          .map((p) => p.key),
      }),
    )
    .digest('hex');

  return {
    creatableProfiles: creatable,
    diff: {
      industry: {
        key: pack.key,
        label: pack.label,
        current: state.currentIndustry,
        action: settingAction,
      },
      features,
      profileSection: section,
      units,
      profiles,
      changeCount,
      fingerprint,
    },
  };
}
