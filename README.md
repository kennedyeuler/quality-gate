# quality-gate

A quality gate for TypeScript repos that only lets code stay the same or get better. It
compares each run against numbers frozen in `.quality/baseline.json` and fails when a
metric gets worse.

One package instead of a script copied into every repo. A copied script drifts apart, and a
fix made in one copy never reaches the others. What is measured is the same everywhere.
Where to look is set per repo, by a preset and a small config file.

## What it checks

| Metric | Rule | Weight |
|---|---|---|
| Coverage | line coverage may not drop below the baseline | blocks |
| Lint | `ratchet`: neither the violations nor the errors may grow; `zero`: any violation | blocks |
| Duplication | neither the percentage nor the clone count may grow | blocks |
| File size | no new file over the limit (default 1000 lines); grandfathered files may not grow | warns (`blocking: true` to block) |
| Extra checks | repo-specific commands from the config | per check |
| Dependencies | pending in-range updates past a 14-day cooldown | warns on a PR, blocks with `--mode=scheduled` |
| Audit | high/critical advisories outside the allowlist | warns on a PR, blocks with `--mode=scheduled` |

A tool that cannot run blocks: eslint crashes, jscpd writes no report, git fails, or npm
cannot audit. It never reads as a clean result.

Warnings never change the exit code. They print last, in their own section, and go to the
GitHub step summary.

Why the weights are what they are:
- **Duplication counts clones, not just the percentage.** The percentage is a ratio, so
  adding unique code lowers it and leaves room for new clones that still read under the
  frozen figure.
- **File size warns.** Line count is a smell, not a defect. A blocking rule's first real
  hit tends to produce an exception in the baseline, not a split file.
- **Dependencies and audit warn on a PR.** A release or an advisory published by somebody
  else must not turn red a PR that touched no dependency. The weekly scheduled run is where
  they block.

## Use in a repo

1. Install it from git:

   ```json
   "devDependencies": {
     "@kennedyeuler/quality-gate": "github:kennedyeuler/quality-gate#v0.1.2"
   }
   ```

   **npm only for now.** The dependency and audit checks call npm and need a
   `package-lock.json`. In a pnpm or yarn repo they report that they could not run.

2. Add `quality-gate.config.json` at the root:

   ```json
   { "preset": "worker" }
   ```

   The presets are `worker`, `web` and `node-lib`, which all look at `src`, and `fullstack`,
   which looks at `src` and `app`. Override only what differs. Every key is checked, so a
   typo is an error, not a setting that silently does nothing:

   ```json
   {
     "preset": "fullstack",
     "lint": { "mode": "zero" },
     "fileSize": { "paths": ["src", "app/src"], "limit": 500 },
     "deps": { "hold": { "some-pkg": "4.2.0 breaks X; re-check after 4.3" } },
     "audit": { "allow": { "GHSA-xxxx-xxxx-xxxx": { "why": "dev-only copy", "nodes": ["node_modules/a/node_modules/b"] } } },
     "extraChecks": [{ "name": "Error codes", "command": ["node", "scripts/check-error-codes.mjs"] }]
   }
   ```

   jscpd splits `--ignore` on commas, so a brace list like `**/*.{test,spec}.ts` would
   silently match nothing. List each glob on its own; the config rejects a glob with a
   comma.

3. Add the scripts:

   ```json
   "quality-gate": "quality-gate",
   "quality-baseline": "quality-gate --update-baseline"
   ```

4. In CI, run the coverage script first. The gate reads `coverage/coverage-summary.json`; it
   does not run the tests itself. Run `npm run quality-gate` on PRs, and
   `npm run quality-gate -- --mode=scheduled` on the weekly run.

Freeze the first baseline with `npm run quality-baseline` and commit it. Keys in an existing
baseline that this package does not measure are kept when it is refrozen.

## Develop

```bash
npm ci
npm run gate   # typecheck, tests with coverage thresholds, build
```

`dist/` is committed, because consuming repos install from git. Run `npm run build` before
committing.

## License

MIT
