/*
 * DP-MASTER WP-11.S4. The rules of the competency framework, kept pure so they are provable
 * without a database.
 *
 * A competency gap is an INPUT to a conversation, never a rating. It compares the rung a role
 * expects with the proficiency a person holds on the linked catalogue skill, and when there is
 * no such evidence it says so (NOT_EVIDENCED) rather than reporting zero or failing the person.
 */
export const MIN_COMPETENCY_LEVELS = 2;
export const MAX_COMPETENCY_LEVELS = 10;
export const MAX_COMPETENCY_LABEL = 60;
export const MAX_COMPETENCY_DESCRIPTOR = 600;

export type LevelInput = { rank: number; label: string; descriptor: string };

/** Level descriptors must be a contiguous ladder 1..n with words on every rung. */
export function levelProblems(levels: readonly LevelInput[]): string[] {
  const problems: string[] = [];
  if (
    levels.length < MIN_COMPETENCY_LEVELS ||
    levels.length > MAX_COMPETENCY_LEVELS
  ) {
    problems.push(
      `Use between ${MIN_COMPETENCY_LEVELS} and ${MAX_COMPETENCY_LEVELS} levels.`,
    );
    return problems;
  }
  const sorted = [...levels].sort((a, b) => a.rank - b.rank);
  sorted.forEach((level, index) => {
    if (level.rank !== index + 1) {
      if (!problems.includes('Levels must be numbered 1, 2, 3 without gaps.')) {
        problems.push('Levels must be numbered 1, 2, 3 without gaps.');
      }
    }
    if (level.label.trim().length === 0) {
      problems.push(`Level ${level.rank} needs a name.`);
    }
    if (level.descriptor.trim().length === 0) {
      problems.push(`Level ${level.rank} needs a description.`);
    }
  });
  return problems;
}

export type CompetencyGapStatus = 'MET' | 'BELOW' | 'NOT_EVIDENCED';

export type CompetencyGap = {
  status: CompetencyGapStatus;
  /** Rungs short of the expectation; null unless the person holds the skill below it. */
  gap: number | null;
};

export function evaluateCompetencyGap(
  requiredRank: number,
  held: { rank: number } | null,
): CompetencyGap {
  if (!held) return { status: 'NOT_EVIDENCED', gap: null };
  return held.rank >= requiredRank
    ? { status: 'MET', gap: 0 }
    : { status: 'BELOW', gap: requiredRank - held.rank };
}

/** Where a level and a work profile both expect the same competency, the higher rung governs. */
export function strictestProfile<T extends { requiredRank: number }>(
  rows: readonly T[],
): T | null {
  let best: T | null = null;
  for (const row of rows) {
    if (!best || row.requiredRank > best.requiredRank) best = row;
  }
  return best;
}

/** A competency key is a lower-case slug, so two spellings never become two competencies. */
export function normaliseCompetencyKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
