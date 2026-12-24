#!/usr/bin/env node
/**
 * Pre-push gate for one delivered slice (DP-MASTER).
 *
 * Why this exists. In the 100 CI runs before 2026-12-23, most red runs were failures a local
 * command would have caught: a stale generated index after a merge, prettier on
 * permissions.ts, a new Prisma model missing from the tenant-erasure order, an advisory the
 * feed had just published, the always-loaded context budget. Each agent that hit one learned
 * it once and the next agent hit it again, because a lesson in a chat does not carry to a
 * fresh agent. This script is the lesson in executable form: run it before EVERY push, push
 * once per slice, and a push that fails CI after this passes is a new kind of failure worth
 * recording.
 *
 *   node scripts/slice-gate.mjs            # everything
 *   node scripts/slice-gate.mjs --fast     # skip the jest specs (generated/advisory/lint only)
 *
 * It stops at the first failure and prints the command that failed. Needs Node 22.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const fast = process.argv.includes('--fast');
const root = process.cwd();
const run = (label, command, args, options = {}) => {
  process.stdout.write(`> ${label} ... `);
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    env: { ...process.env, ...(options.env ?? {}) },
  });
  if (result.status === 0) {
    console.log('ok');
    return result.stdout ?? '';
  }
  console.log('FAILED');
  console.log((result.stdout ?? '').split('\n').slice(-40).join('\n'));
  console.log((result.stderr ?? '').split('\n').slice(-20).join('\n'));
  console.log(`\nslice-gate stopped at: ${label}`);
  process.exit(1);
};

const major = Number(process.versions.node.split('.')[0]);
if (major !== 22) {
  console.log(`slice-gate: Node ${process.version} is not 22; CI runs 22 and results differ.`);
  process.exit(1);
}

// 1. Files this slice changed against the integration branch (committed or not).
const base = spawnSync('git', ['merge-base', 'HEAD', 'origin/agent/dp-master-continue'], {
  encoding: 'utf8',
}).stdout.trim();
const changed = spawnSync('git', ['diff', '--name-only', base || 'origin/develop'], {
  encoding: 'utf8',
})
  .stdout.split('\n')
  .filter(Boolean);
const apiTs = changed.filter((f) => /^services\/api\/.*\.ts$/.test(f) && existsSync(f));
const webTs = changed.filter((f) => /^apps\/web\/.*\.(ts|tsx)$/.test(f) && existsSync(f));
const lintApi = [...new Set([...apiTs, 'services/api/src/common/constants/permissions.ts'])].map(
  (f) => f.replace(/^services\/api\//, ''),
);

// 2. Formatting: prettier runs as an ESLint rule and is a required CI gate. permissions.ts is
//    always included because every merge that adds a permission key reformats it.
if (lintApi.length) {
  run(
    'eslint --fix (API touched files + permissions.ts)',
    'npx',
    ['eslint', '--fix', ...lintApi],
    { cwd: path.join(root, 'services/api'), env: { NODE_OPTIONS: '--max-old-space-size=6144' } },
  );
}
if (webTs.length) {
  run(
    'eslint --fix (web touched files)',
    'npx',
    ['eslint', '--fix', ...webTs.map((f) => f.replace(/^apps\/web\//, ''))],
    { cwd: path.join(root, 'apps/web') },
  );
}

// 3. Generated artifacts and repository checks (the ones CI and Engineering governance run).
for (const [label, args] of [
  ['program state', ['scripts/dp-master.mjs', 'check']],
  ['component index current', ['scripts/generate-component-index.mjs', '--check']],
  ['authorization inventory current', ['scripts/api-authorization-inventory.mjs', '--check']],
  ['derived doc facts current', ['scripts/derive-doc-facts.mjs', '--check']],
  ['API completeness', ['scripts/check-api-completeness.mjs']],
  ['lessons', ['scripts/lessons.mjs', 'check']],
  ['production advisories (the feed moves without us)', ['scripts/check-production-advisories.mjs']],
  ['always-loaded context budget', ['scripts/check-context-budget.mjs']],
]) {
  run(label, 'node', args);
}

if (!fast) {
  // 4. The specs that break when a new model, permission or controller is added.
  run(
    'wiring, erasure order, entitlements, workflows, notifications, error catalog',
    'npx',
    [
      'jest',
      'src/common/constants',
      'src/common/errors',
      'src/modules/workflows',
      'src/modules/notifications',
      'src/modules/tenant-control-plane',
    ],
    {
      cwd: path.join(root, 'services/api'),
      env: { DATABASE_URL: 'postgresql://x@127.0.0.1:5433/x' },
    },
  );
  run('API typecheck', 'npx', ['tsc', '--noEmit', '-p', 'tsconfig.build.json'], {
    cwd: path.join(root, 'services/api'),
    env: { NODE_OPTIONS: '--max-old-space-size=6144' },
  });
  if (webTs.length) {
    run('web typecheck', 'npx', ['tsc', '--noEmit'], { cwd: path.join(root, 'apps/web') });
  }
  // The whole web suite takes about 30 seconds and holds the ratchets (date formatting, raw ids,
  // settings wiring) that a second agent's new screen can trip without touching their files.
  run('web unit suite (ratchets)', 'npx', ['jest'], { cwd: path.join(root, 'apps/web') });
}

console.log('\nslice-gate: all checks passed. Commit any eslint --fix changes, then push ONCE.');
