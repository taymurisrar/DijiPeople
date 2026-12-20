import {
  audienceIsOpen,
  audienceMatches,
  courseKey,
  isSafeHttpsUrl,
} from './training-audience';

const none = { roleKeys: [], levelIds: [], teamIds: [], locationIds: [] };
const me = {
  roleKeys: ['employee'],
  levelId: 'L1',
  teamIds: ['T1', 'T2'],
  locationId: 'S1',
};

describe('training audience', () => {
  it('an empty audience is everyone', () => {
    expect(audienceIsOpen(none)).toBe(true);
    expect(audienceMatches(none, me)).toBe(true);
    expect(
      audienceMatches(none, {
        roleKeys: [],
        levelId: null,
        teamIds: [],
        locationId: null,
      }),
    ).toBe(true);
  });

  it('matches on any single dimension', () => {
    expect(audienceMatches({ ...none, roleKeys: ['manager'] }, me)).toBe(false);
    expect(audienceMatches({ ...none, roleKeys: ['employee'] }, me)).toBe(true);
    expect(audienceMatches({ ...none, levelIds: ['L1'] }, me)).toBe(true);
    expect(audienceMatches({ ...none, levelIds: ['L9'] }, me)).toBe(false);
    expect(audienceMatches({ ...none, teamIds: ['T2'] }, me)).toBe(true);
    expect(audienceMatches({ ...none, locationIds: ['S2'] }, me)).toBe(false);
  });

  it('dimensions are alternatives, not a conjunction', () => {
    expect(
      audienceMatches({ ...none, roleKeys: ['manager'], teamIds: ['T1'] }, me),
    ).toBe(true);
  });

  it('a person with no level or site never matches a level or site audience', () => {
    const bare = { ...me, levelId: null, locationId: null };
    expect(audienceMatches({ ...none, levelIds: ['L1'] }, bare)).toBe(false);
    expect(audienceMatches({ ...none, locationIds: ['S1'] }, bare)).toBe(false);
  });

  it('builds a url-safe key', () => {
    expect(courseKey('  Fire Safety: Level 1!  ')).toBe('fire-safety-level-1');
    expect(courseKey('Café Hygiène')).toBe('cafe-hygiene');
    expect(courseKey('!!!')).toBe('');
  });

  it('accepts only plain https links', () => {
    expect(isSafeHttpsUrl('https://example.com/v/1')).toBe(true);
    expect(isSafeHttpsUrl('http://example.com')).toBe(false);
    expect(isSafeHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpsUrl('https://user:pw@example.com')).toBe(false);
    expect(isSafeHttpsUrl('https://' + 'a'.repeat(500) + '.com')).toBe(false);
  });
});
