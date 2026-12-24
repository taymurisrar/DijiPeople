/*
 * DP-MASTER WP-31.S3. The measurement sources a KPI may be bound to. This is an allow-list of
 * approved contracts, never free text: a source exists here only because the platform already
 * records that evidence for work, quality or time, and each entry says what it counts, what kind
 * of evidence stands behind it and what it can be normalised by.
 *
 * Left out on purpose, and kept out by isSelectableSource(): desktop/DLP content, window titles,
 * activity and other private telemetry (never a proxy for performance), anything about a person
 * rather than their work (protected attributes), and anything financial (S1 formulas carry
 * those, under their own privilege).
 */

export type KpiSourceFamily = 'WORK' | 'QUALITY' | 'UTILIZATION';

/**
 * How trustworthy the evidence behind a figure is. VERIFIED: someone other than the person
 * approved or reviewed it. RECORDED: the system recorded it as the work owner reported it.
 * A recorded figure is never shown as verified.
 */
export type EvidenceBasis = 'VERIFIED' | 'RECORDED';

export type KpiSource = {
  key: string;
  family: KpiSourceFamily;
  label: string;
  /** What one observation is, so a minimum sample size reads in the right unit. */
  observation: string;
  unit: 'COUNT' | 'PERCENT' | 'MINUTES';
  basis: EvidenceBasis;
  supportsComplexity: boolean;
  supportsContext: boolean;
};

export const KPI_SOURCES: readonly KpiSource[] = [
  {
    key: 'work.completed_items',
    family: 'WORK',
    label: 'Work items completed',
    observation: 'completed work item',
    unit: 'COUNT',
    basis: 'RECORDED',
    supportsComplexity: true,
    supportsContext: true,
  },
  {
    key: 'work.on_time_rate',
    family: 'WORK',
    label: 'Work completed by its due date',
    observation: 'completed work item with a due date',
    unit: 'PERCENT',
    basis: 'RECORDED',
    supportsComplexity: false,
    supportsContext: false,
  },
  {
    key: 'quality.accepted_rate',
    family: 'QUALITY',
    label: 'Reviewed samples accepted',
    observation: 'reviewed sample',
    unit: 'PERCENT',
    basis: 'VERIFIED',
    supportsComplexity: false,
    supportsContext: false,
  },
  {
    key: 'quality.rework_rate',
    family: 'QUALITY',
    label: 'Reviewed samples sent for rework',
    observation: 'reviewed sample',
    unit: 'PERCENT',
    basis: 'VERIFIED',
    supportsComplexity: false,
    supportsContext: false,
  },
  {
    key: 'quality.defect_rate',
    family: 'QUALITY',
    label: 'Reviewed samples with a defect',
    observation: 'reviewed sample',
    unit: 'PERCENT',
    basis: 'VERIFIED',
    supportsComplexity: false,
    supportsContext: false,
  },
  {
    key: 'utilization.recognised_minutes',
    family: 'UTILIZATION',
    label: 'Recognised working minutes',
    observation: 'approved time entry or verified contribution',
    unit: 'MINUTES',
    basis: 'VERIFIED',
    supportsComplexity: false,
    supportsContext: false,
  },
  {
    key: 'utilization.utilization_percent',
    family: 'UTILIZATION',
    label: 'Recognised time against capacity',
    observation: 'approved time entry or verified contribution',
    unit: 'PERCENT',
    basis: 'VERIFIED',
    supportsComplexity: false,
    supportsContext: false,
  },
];

const BY_KEY: ReadonlyMap<string, KpiSource> = new Map(
  KPI_SOURCES.map((s) => [s.key, s]),
);

export function getSource(key: string): KpiSource | undefined {
  return BY_KEY.get(key);
}

/**
 * Prefixes of evidence that is never selectable: private telemetry and captured content.
 * Matching is on the dotted key's first segment, so a new "desktop.*" source cannot slip in
 * by being registered.
 */
export const DENIED_SOURCE_PREFIXES = [
  'desktop',
  'dlp',
  'telemetry',
  'activity',
  'keystroke',
  'screenshot',
  'clipboard',
  'window',
  'location',
  'biometric',
] as const;

/**
 * Attributes about the person, not their work. They are not selectable as a measurement and
 * cannot be named as a normalization context.
 */
export const PROTECTED_ATTRIBUTE_TERMS = [
  'gender',
  'sex',
  'age',
  'birth',
  'race',
  'ethnic',
  'religion',
  'nationality',
  'citizenship',
  'disability',
  'health',
  'pregnan',
  'marital',
  'orientation',
  'union',
  'political',
] as const;

export type SourceRefusal =
  | 'PRIVATE_TELEMETRY'
  | 'PROTECTED_ATTRIBUTE'
  | 'UNKNOWN_SOURCE';

/** Why a key cannot be bound, or null when it is an approved source. */
export function refuseSource(key: string): SourceRefusal | null {
  const lower = key.trim().toLowerCase();
  const head = lower.split(/[._:/-]/)[0];
  if ((DENIED_SOURCE_PREFIXES as readonly string[]).includes(head)) {
    return 'PRIVATE_TELEMETRY';
  }
  if (namesProtectedAttribute(lower)) {
    return 'PROTECTED_ATTRIBUTE';
  }
  return BY_KEY.has(key) ? null : 'UNKNOWN_SOURCE';
}

export function isSelectableSource(key: string): boolean {
  return refuseSource(key) === null;
}

/** True when a key in a free-form field (a work type, a context name) names a protected trait. */
export function namesProtectedAttribute(value: string): boolean {
  // Whole words only for short terms: "manage" and "package" are not "age".
  const words = value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return PROTECTED_ATTRIBUTE_TERMS.some((term) =>
    words.some((w) => (term.length >= 5 ? w.startsWith(term) : w === term)),
  );
}

export const MIN_COMPLEXITY_WEIGHT = 0.1;
export const MAX_COMPLEXITY_WEIGHT = 10;
export const MAX_COMPLEXITY_ENTRIES = 50;
const WORK_TYPE_KEY = /^[a-z][a-z0-9_-]{0,39}$/;

export type BindingDraft = {
  sourceKey: string;
  evidenceRequirement: 'VERIFIED_ONLY' | 'RECORDED_OR_VERIFIED';
  minSampleSize: number;
  complexityMode: 'NONE' | 'WORK_TYPE_WEIGHTS';
  complexityWeights: Record<string, number> | null;
  contextNormalization: 'NONE' | 'PER_CAPACITY_HOUR';
};

export type BindingProblem = { field: string; message: string };

/** Every reason a binding cannot be saved. Empty means it can. */
export function bindingProblems(draft: BindingDraft): BindingProblem[] {
  const out: BindingProblem[] = [];
  const refusal = refuseSource(draft.sourceKey);
  const source = getSource(draft.sourceKey);
  if (refusal === 'PRIVATE_TELEMETRY') {
    out.push({
      field: 'sourceKey',
      message:
        'Private telemetry and captured content cannot measure performance.',
    });
  } else if (refusal === 'PROTECTED_ATTRIBUTE') {
    out.push({
      field: 'sourceKey',
      message: 'A personal attribute cannot be a measurement source.',
    });
  } else if (refusal === 'UNKNOWN_SOURCE' || !source) {
    out.push({ field: 'sourceKey', message: 'Choose an approved source.' });
  }
  if (
    !Number.isInteger(draft.minSampleSize) ||
    draft.minSampleSize < 1 ||
    draft.minSampleSize > 100000
  ) {
    out.push({
      field: 'minSampleSize',
      message: 'Use a whole number from 1 to 100000.',
    });
  }
  if (source) {
    if (
      draft.evidenceRequirement === 'VERIFIED_ONLY' &&
      source.basis !== 'VERIFIED'
    ) {
      out.push({
        field: 'evidenceRequirement',
        message:
          'This source is recorded by the work owner and is not verified; allow recorded evidence or choose a verified source.',
      });
    }
    if (draft.complexityMode !== 'NONE' && !source.supportsComplexity) {
      out.push({
        field: 'complexityMode',
        message: 'This source cannot be weighted by complexity.',
      });
    }
    if (draft.contextNormalization !== 'NONE' && !source.supportsContext) {
      out.push({
        field: 'contextNormalization',
        message: 'This source cannot be normalised by capacity.',
      });
    }
  }
  if (draft.complexityMode === 'NONE') {
    if (
      draft.complexityWeights &&
      Object.keys(draft.complexityWeights).length
    ) {
      out.push({
        field: 'complexityWeights',
        message: 'Weights apply only when complexity weighting is on.',
      });
    }
  } else {
    const weights = draft.complexityWeights ?? {};
    const entries = Object.entries(weights);
    if (entries.length === 0) {
      out.push({
        field: 'complexityWeights',
        message: 'Give at least one work type a weight.',
      });
    }
    if (entries.length > MAX_COMPLEXITY_ENTRIES) {
      out.push({
        field: 'complexityWeights',
        message: `Use at most ${MAX_COMPLEXITY_ENTRIES} work types.`,
      });
    }
    for (const [key, weight] of entries) {
      if (!WORK_TYPE_KEY.test(key)) {
        out.push({
          field: 'complexityWeights',
          message: `"${key}" is not a work type key.`,
        });
      } else if (namesProtectedAttribute(key)) {
        out.push({
          field: 'complexityWeights',
          message: `"${key}" describes a person, not work.`,
        });
      }
      if (
        typeof weight !== 'number' ||
        !Number.isFinite(weight) ||
        weight < MIN_COMPLEXITY_WEIGHT ||
        weight > MAX_COMPLEXITY_WEIGHT ||
        Math.round(weight * 100) / 100 !== weight
      ) {
        out.push({
          field: 'complexityWeights',
          message: `The weight for "${key}" must be from ${MIN_COMPLEXITY_WEIGHT} to ${MAX_COMPLEXITY_WEIGHT} with at most two decimals.`,
        });
      }
    }
  }
  return out;
}

/**
 * The unit a KPI must declare to be measured from this source: the source's own unit, or a plain
 * number once it is divided by capacity hours. A KPI that says otherwise would be shown in a
 * unit its value does not have.
 */
export function expectedUnit(
  sourceKey: string,
  contextNormalization: BindingDraft['contextNormalization'],
): 'COUNT' | 'PERCENT' | 'MINUTES' | 'NUMBER' | null {
  const source = getSource(sourceKey);
  if (!source) return null;
  return contextNormalization === 'PER_CAPACITY_HOUR' ? 'NUMBER' : source.unit;
}
