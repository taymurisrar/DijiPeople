#!/usr/bin/env node
/*
 * Serialises memory-heavy runs (database e2e, the GUI stack) between agents and
 * sessions: the shared Postgres crashes and Node runs out of heap when two of
 * them overlap.
 *
 *   node scripts/with-lock.mjs <name> -- <command> [args...]
 *
 * The lock is an atomic directory under DP_LOCK_DIR (default: <os tmpdir>/
 * dijipeople-locks). It waits up to DP_LOCK_WAIT_SECONDS (default 3000) and exits
 * 75 on timeout. A lock older than 90 minutes belongs to a dead run and is
 * removed. The command runs with inherited stdio, the lock is ALWAYS released
 * (exit, SIGINT, SIGTERM) and the command's own exit code is preserved.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sep = process.argv.indexOf('--');
const name = process.argv[2];
if (sep < 3 || !name || sep === process.argv.length - 1) {
  console.error('usage: node scripts/with-lock.mjs <name> -- <command> [args...]');
  process.exit(64);
}
if (!/^[a-z0-9-]+$/.test(name)) {
  console.error('with-lock: the lock name must be lowercase letters, digits and dashes');
  process.exit(64);
}
const [command, ...args] = process.argv.slice(sep + 1);

const root = process.env.DP_LOCK_DIR || join(tmpdir(), 'dijipeople-locks');
const lock = join(root, `${name}.lock`);
const waitMs = Number(process.env.DP_LOCK_WAIT_SECONDS || 3000) * 1000;
const STALE_MS = 90 * 60 * 1000;
mkdirSync(root, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let held = false;
const release = () => {
  if (!held) return;
  held = false;
  try {
    rmSync(lock, { recursive: true, force: true });
  } catch {
    /* already gone */
  }
};

const started = Date.now();
while (!held) {
  try {
    mkdirSync(lock);
    held = true;
  } catch {
    try {
      if (Date.now() - statSync(lock).mtimeMs > STALE_MS) {
        rmSync(lock, { recursive: true, force: true });
        continue;
      }
    } catch {
      continue;
    }
    const remaining = waitMs - (Date.now() - started);
    if (remaining <= 0) {
      console.error(`with-lock: gave up waiting for "${name}" after ${Math.round((Date.now() - started) / 1000)}s`);
      process.exit(75);
    }
    // Poll often enough that the wait budget is honoured, rarely enough to cost nothing.
    await sleep(Math.min(1000, remaining));
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    release();
    process.exit(130);
  });
}
process.on('exit', release);

const child = spawn(command, args, {
  stdio: 'inherit',
  // npm and npx are .cmd shims on Windows and need a shell; everything else is run directly.
  shell: process.platform === 'win32' && /^(npm|npx)$/i.test(command),
});
child.on('error', (error) => {
  console.error(`with-lock: could not start ${command}: ${error.message}`);
  release();
  process.exit(127);
});
child.on('exit', (code, signal) => {
  release();
  process.exit(code ?? (signal ? 128 : 1));
});
