import { bracketsInForce } from './tax-rule-resolver.service';

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const bracket = (id: string, from: string | null, to: string | null) => ({
  id,
  effectiveFrom: from ? d(from) : null,
  effectiveTo: to ? d(to) : null,
});

describe('bracketsInForce (BUG-4798)', () => {
  const brackets = [
    bracket('undated', null, null),
    bracket('expired', null, '2025-12-31'),
    bracket('future', '2027-01-01', null),
    bracket('current', '2026-01-01', '2026-12-31'),
  ];

  it('keeps undated brackets and those in force on the date, drops expired and future ones', () => {
    expect(bracketsInForce(brackets, d('2026-01-31')).map((b) => b.id)).toEqual(
      ['undated', 'current'],
    );
  });

  it('treats both bounds as inclusive', () => {
    expect(
      bracketsInForce(
        [bracket('x', '2026-01-31', '2026-01-31')],
        d('2026-01-31'),
      ),
    ).toHaveLength(1);
    expect(
      bracketsInForce([bracket('x', '2026-02-01', null)], d('2026-01-31')),
    ).toHaveLength(0);
    expect(
      bracketsInForce([bracket('x', null, '2026-01-30')], d('2026-01-31')),
    ).toHaveLength(0);
  });
});
