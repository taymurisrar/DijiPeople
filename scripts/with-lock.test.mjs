// node --test scripts/with-lock.test.mjs
// Proves the lock wrapper's contract: exit codes survive, the lock is exclusive and
// serialises, it is released on every kind of failure, and a dead run's lock is reclaimed.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const script = join(dirname(fileURLToPath(import.meta.url)), 'with-lock.mjs');
const node = process.execPath;

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'dp-lock-test-'));
  return { dir, env: { ...process.env, DP_LOCK_DIR: dir, DP_LOCK_WAIT_SECONDS: '30' } };
}
const run = (env, name, ...cmd) =>
  spawnSync(node, [script, name, '--', ...cmd], { env, encoding: 'utf8' });
const lockPath = (dir, name) => join(dir, `${name}.lock`);

test('preserves the command exit code and releases the lock', () => {
  const { dir, env } = setup();
  assert.equal(run(env, 'a', node, '-e', 'process.exit(0)').status, 0);
  assert.equal(run(env, 'a', node, '-e', 'process.exit(7)').status, 7);
  assert.equal(existsSync(lockPath(dir, 'a')), false);
  rmSync(dir, { recursive: true, force: true });
});

test('releases the lock when the command cannot start (exit 127) or throws', () => {
  const { dir, env } = setup();
  assert.equal(run(env, 'b', 'definitely-not-a-command-xyz').status, 127);
  assert.equal(existsSync(lockPath(dir, 'b')), false);
  assert.equal(run(env, 'b', node, '-e', 'throw new Error("boom")').status, 1);
  assert.equal(existsSync(lockPath(dir, 'b')), false);
  rmSync(dir, { recursive: true, force: true });
});

test('is exclusive: a second run gives up with 75 while the first holds the lock', async () => {
  const { dir, env } = setup();
  const holder = spawn(node, [script, 'c', '--', node, '-e', 'setTimeout(()=>{},4000)'], { env });
  for (let i = 0; i < 50 && !existsSync(lockPath(dir, 'c')); i += 1) {
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(existsSync(lockPath(dir, 'c')), true);
  const second = spawnSync(node, [script, 'c', '--', node, '-e', 'process.exit(0)'], {
    env: { ...env, DP_LOCK_WAIT_SECONDS: '1' },
    encoding: 'utf8',
  });
  assert.equal(second.status, 75);
  assert.match(second.stderr, /gave up waiting/);
  const code = await new Promise((r) => holder.on('exit', r));
  assert.equal(code, 0);
  assert.equal(existsSync(lockPath(dir, 'c')), false);
  rmSync(dir, { recursive: true, force: true });
});

test('serialises two runs: the second starts only after the first has finished', async () => {
  const { dir, env } = setup();
  const body = (tag) =>
    `const t=Date.now();setTimeout(()=>console.log("${tag} "+t+" "+Date.now()),2000)`;
  const a = spawn(node, [script, 'd', '--', node, '-e', body('A')], { env });
  let outA = '';
  a.stdout.on('data', (d) => (outA += d));
  for (let i = 0; i < 50 && !existsSync(lockPath(dir, 'd')); i += 1) {
    await new Promise((r) => setTimeout(r, 100));
  }
  const b = spawn(node, [script, 'd', '--', node, '-e', body('B')], { env });
  let outB = '';
  b.stdout.on('data', (d) => (outB += d));
  await Promise.all([new Promise((r) => a.on('exit', r)), new Promise((r) => b.on('exit', r))]);
  const [, aStart, aEnd] = outA.trim().split(' ').map(Number);
  const [, bStart] = outB.trim().split(' ').map(Number);
  assert.ok(bStart >= aEnd, `B started at ${bStart} before A ended at ${aEnd} (A started ${aStart})`);
  assert.equal(existsSync(lockPath(dir, 'd')), false);
  rmSync(dir, { recursive: true, force: true });
});

test('releases the lock when the wrapper is terminated', async () => {
  const { dir, env } = setup();
  const holder = spawn(node, [script, 'e', '--', node, '-e', 'setTimeout(()=>{},20000)'], { env });
  for (let i = 0; i < 50 && !existsSync(lockPath(dir, 'e')); i += 1) {
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(existsSync(lockPath(dir, 'e')), true);
  holder.kill('SIGTERM');
  await new Promise((r) => holder.on('exit', r));
  // On Windows SIGTERM is a hard kill the process cannot trap, so the lock can only
  // be reclaimed by the staleness rule; elsewhere it is released by the handler.
  if (process.platform !== 'win32') assert.equal(existsSync(lockPath(dir, 'e')), false);
  rmSync(dir, { recursive: true, force: true });
});

test('reclaims a lock left by a dead run (older than 90 minutes) and refuses a fresh one', () => {
  const { dir, env } = setup();
  mkdirSync(lockPath(dir, 'f'));
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  utimesSync(lockPath(dir, 'f'), old, old);
  assert.equal(run(env, 'f', node, '-e', 'process.exit(0)').status, 0);
  mkdirSync(lockPath(dir, 'f'));
  const fresh = spawnSync(node, [script, 'f', '--', node, '-e', 'process.exit(0)'], {
    env: { ...env, DP_LOCK_WAIT_SECONDS: '1' },
    encoding: 'utf8',
  });
  assert.equal(fresh.status, 75);
  rmSync(dir, { recursive: true, force: true });
});

test('rejects bad usage and unsafe lock names', () => {
  const { dir, env } = setup();
  assert.equal(spawnSync(node, [script], { env }).status, 64);
  assert.equal(run(env, '../escape', node, '-e', '0').status, 64);
  rmSync(dir, { recursive: true, force: true });
});
