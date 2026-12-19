# Bounded delegation

> **Last verified:** 2026-12-13
> **Verified against commit:** 46369d6c
> **Key source files:** scripts/with-lock.mjs, scripts/with-lock.test.mjs, scripts/work-gui-stack.mjs, .claude/agents/dp-suite-runner.md

How the coordinator spends subagents. The rule of thumb in AGENTS.md (Working
Agreements) points here; nothing below weakens a mandatory QA gate, hook,
permission or test.

- **Direct first.** Run a command yourself when delegating adds nothing.
- **Streams.** Two active streams by default, three at most counting the
  coordinator. Memory-heavy runs (database e2e, the GUI stack) never overlap:
  wrap them in `node scripts/with-lock.mjs <e2e|gui> -- <command>`. The lock
  directory and wait come from `DP_LOCK_DIR` and `DP_LOCK_WAIT_SECONDS`.
- **Models.** Sonnet implements, designs tests, fixes complex failures and does
  independent QA. `dp-suite-runner` (Haiku, `.claude/agents/dp-suite-runner.md`)
  runs ONE named suite once: it preserves the exit code, uses the isolated
  throwaway environment it is given, returns at most 15 lines, edits no code and
  spawns no agents. Opus stays with the roles that already set it in
  `.claude/agents/`.
- **Two failures, then evidence.** After two failed reruns of an unchanged
  attempt, stop and return the evidence to the coordinator for root-cause
  remediation. Never abandon the work package, and never repeat an unchanged
  attempt.
- **Paths.** Use repository-relative scripts or configurable paths
  (`DP_LOCK_DIR`, `GUI_STACK_DIR`), never machine-specific ones.
- **Isolation.** Test databases are throwaway and UTF-8 with a name ending
  `_e2e`, `_gui` or `_utf8`; the guards in `e2e/fixtures/work-database.ts`,
  `services/api/test/helpers/test-database.ts` and
  `scripts/work-gui-stack.mjs` stay in force.

The lock wrapper's contract is proved by `node --test scripts/with-lock.test.mjs`.
