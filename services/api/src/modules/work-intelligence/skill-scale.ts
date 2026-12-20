/*
 * DP-MASTER WP-12.S1. A tenant's proficiency scale: an ordered list of levels, rank 1
 * being the lowest. Each level maps onto the legacy SkillProficiency enum so rows and
 * consumers that only know four values keep working.
 *
 * Owner decision D-12.1 (adopted recommended default): tenant-configurable, with a
 * five-level default. A tenant that never touches it has the default and no row.
 */
export const LEGACY_PROFICIENCIES = [
  'BEGINNER',
  'INTERMEDIATE',
  'ADVANCED',
  'EXPERT',
] as const;
export type LegacyProficiency = (typeof LEGACY_PROFICIENCIES)[number];

export type ScaleLevel = {
  rank: number;
  label: string;
  mapsTo: LegacyProficiency;
};

export const MIN_SCALE_LEVELS = 2;
export const MAX_SCALE_LEVELS = 10;
export const MAX_LEVEL_LABEL = 40;

export const DEFAULT_SCALE: readonly ScaleLevel[] = [
  { rank: 1, label: 'Novice', mapsTo: 'BEGINNER' },
  { rank: 2, label: 'Basic', mapsTo: 'INTERMEDIATE' },
  { rank: 3, label: 'Competent', mapsTo: 'INTERMEDIATE' },
  { rank: 4, label: 'Advanced', mapsTo: 'ADVANCED' },
  { rank: 5, label: 'Expert', mapsTo: 'EXPERT' },
];

/** Fieldwise problems with a proposed scale; empty when it is acceptable. */
export function scaleProblems(
  levels: readonly { rank: number; label: string; mapsTo: string }[],
): Array<{ field: string; message: string }> {
  const out: Array<{ field: string; message: string }> = [];
  if (levels.length < MIN_SCALE_LEVELS || levels.length > MAX_SCALE_LEVELS) {
    out.push({
      field: 'levels',
      message: `A scale has between ${MIN_SCALE_LEVELS} and ${MAX_SCALE_LEVELS} levels.`,
    });
    return out;
  }
  const seen = new Set<string>();
  levels.forEach((level, index) => {
    if (level.rank !== index + 1) {
      out.push({
        field: `levels.${index}.rank`,
        message: 'Ranks run 1, 2, 3 in order with no gaps.',
      });
    }
    const label = level.label.trim().toLowerCase();
    if (!label) {
      out.push({ field: `levels.${index}.label`, message: 'Name the level.' });
    } else if (seen.has(label)) {
      out.push({
        field: `levels.${index}.label`,
        message: 'Two levels share a name.',
      });
    }
    seen.add(label);
  });
  // The mapping must never go backwards: a higher rank cannot read as a lower legacy value.
  for (let i = 1; i < levels.length; i += 1) {
    if (
      LEGACY_PROFICIENCIES.indexOf(levels[i].mapsTo as LegacyProficiency) <
      LEGACY_PROFICIENCIES.indexOf(levels[i - 1].mapsTo as LegacyProficiency)
    ) {
      out.push({
        field: `levels.${i}.mapsTo`,
        message: 'A higher level cannot map to a lower legacy proficiency.',
      });
    }
  }
  return out;
}

export function readScale(raw: unknown): ScaleLevel[] {
  if (!Array.isArray(raw)) return DEFAULT_SCALE.map((l) => ({ ...l }));
  const levels: ScaleLevel[] = [];
  for (const entry of raw as unknown[]) {
    const l = entry as Partial<ScaleLevel> | null;
    if (
      l &&
      typeof l.rank === 'number' &&
      typeof l.label === 'string' &&
      typeof l.mapsTo === 'string' &&
      (LEGACY_PROFICIENCIES as readonly string[]).includes(l.mapsTo)
    ) {
      levels.push({ rank: l.rank, label: l.label, mapsTo: l.mapsTo });
    }
  }
  levels.sort((a, b) => a.rank - b.rank);
  return levels.length >= MIN_SCALE_LEVELS
    ? levels
    : DEFAULT_SCALE.map((l) => ({ ...l }));
}

/** Rank of a legacy enum value: the lowest level that maps to it (default: 1,2,4,5). */
export function rankOfLegacy(
  scale: readonly ScaleLevel[],
  value: LegacyProficiency,
): number {
  const exact = scale.find((l) => l.mapsTo === value);
  if (exact) return exact.rank;
  // A custom scale may omit a value; fall back to the nearest lower level.
  const index = LEGACY_PROFICIENCIES.indexOf(value);
  for (let i = index; i >= 0; i -= 1) {
    const hit = scale.find((l) => l.mapsTo === LEGACY_PROFICIENCIES[i]);
    if (hit) return hit.rank;
  }
  return scale[0]?.rank ?? 1;
}

/** The rank a held skill counts at: its own rank when set, else derived from the enum. */
export function effectiveRank(
  scale: readonly ScaleLevel[],
  row: { proficiencyRank: number | null; proficiency: LegacyProficiency },
): number {
  return row.proficiencyRank ?? rankOfLegacy(scale, row.proficiency);
}

export function levelFor(
  scale: readonly ScaleLevel[],
  rank: number,
): ScaleLevel | null {
  return scale.find((l) => l.rank === rank) ?? null;
}
