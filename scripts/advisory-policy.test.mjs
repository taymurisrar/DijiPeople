import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advisoryKey, evaluateAdvisories } from './lib/advisory-policy.mjs';

const tarAdvisory = {
  source: 1,
  name: 'tar',
  dependency: 'tar',
  severity: 'high',
  url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
  range: '<8.0.0',
};

const accepted = {
  tar: { advisories: [advisoryKey(tarAdvisory)], via: [] },
  semver: { advisories: [], via: ['inner'] },
};
const prose = new Set(['tar', 'semver']);
const today = '2026-12-18';

function run(vulnerabilities, extra = {}) {
  return evaluateAdvisories({
    report: { vulnerabilities },
    accepted,
    prose,
    expires: new Map(),
    today,
    ...extra,
  });
}

const tarEntry = (via = [tarAdvisory]) => ({ severity: 'high', via });

test('the exact accepted advisory passes', () => {
  const r = run({ tar: tarEntry() });
  assert.deepEqual(r.unscoped, []);
  assert.deepEqual(r.undocumented, []);
  assert.deepEqual(r.staleAdvisories.filter((s) => s.startsWith('tar')), []);
});

test('a NEW advisory on a dispositioned package fails closed', () => {
  const fresh = { ...tarAdvisory, url: 'https://github.com/advisories/GHSA-zzzz-yyyy-xxxx' };
  const r = run({ tar: tarEntry([tarAdvisory, fresh]) });
  assert.equal(r.unscoped.length, 1);
  assert.match(r.unscoped[0], /GHSA-zzzz-yyyy-xxxx/);
});

test('the same advisory id with a widened affected range is not covered', () => {
  const widened = { ...tarAdvisory, range: '<8.1.0' };
  const r = run({ tar: tarEntry([widened]) });
  assert.equal(r.unscoped.length, 1);
  assert.equal(r.staleAdvisories.length > 0, true, 'the old range is now stale');
});

test('the same advisory id on a different dependency is not covered', () => {
  const other = { ...tarAdvisory, dependency: 'tar-fs' };
  assert.equal(run({ tar: tarEntry([other]) }).unscoped.length, 1);
});

test('a package that starts depending on a new flagged package fails closed', () => {
  const r = run({ semver: { severity: 'moderate', via: ['inner', 'newcomer'] } });
  assert.equal(r.unscoped.length, 1);
  assert.match(r.unscoped[0], /newcomer/);
});

test('an unknown package is undocumented', () => {
  const r = run({ lodash: { severity: 'high', via: [] } });
  assert.deepEqual(r.undocumented, ['high lodash']);
});

test('a critical is never dispositioned', () => {
  const r = run({ tar: { severity: 'critical', via: [tarAdvisory] } });
  assert.deepEqual(r.criticals, ['tar']);
});

test('an expired disposition stops counting', () => {
  const r = run({ tar: tarEntry() }, { expires: new Map([['tar', '2026-12-17']]) });
  assert.match(r.undocumented[0], /expired 2026-12-17/);
});

test('an expiry on the day itself is still valid, the day after is not', () => {
  assert.deepEqual(run({ tar: tarEntry() }, { expires: new Map([['tar', today]]) }).undocumented, []);
});

test('a disposition for a package no longer flagged is stale', () => {
  assert.deepEqual(run({ tar: tarEntry() }).staleDispositions, ['semver']);
});

test('an accepted advisory the audit stopped reporting is stale', () => {
  const r = run({ tar: tarEntry([]) });
  assert.equal(r.staleAdvisories.some((s) => s.includes('GHSA-aaaa-bbbb-cccc')), true);
});

test('an install path outside the accepted one fails closed', () => {
  const scoped = { tar: { ...accepted.tar, nodes: ['node_modules/tar'] } };
  const ok = evaluateAdvisories({ report: { vulnerabilities: { tar: { ...tarEntry(), nodes: ['node_modules/tar'] } } }, accepted: { ...accepted, ...scoped }, prose, expires: new Map(), today });
  assert.deepEqual(ok.unscoped, []);
  const bad = evaluateAdvisories({ report: { vulnerabilities: { tar: { ...tarEntry(), nodes: ['node_modules/tar', 'node_modules/x/node_modules/tar'] } } }, accepted: { ...accepted, ...scoped }, prose, expires: new Map(), today });
  assert.equal(bad.unscoped.length, 1);
  assert.match(bad.unscoped[0], /node_modules\/x\/node_modules\/tar/);
});
