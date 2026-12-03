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
| Coverage | line coverage may not drop below the baseline; with `coverage.ratchet: false`, recorded only | blocks |
| Diff coverage (opt-in) | the lines this branch touched must be covered up to a fixed floor | blocks |
| Lint | `ratchet`: neither the violations nor the errors may grow; `zero`: any violation | blocks |
| Duplication | neither the percentage nor the clone count may grow | blocks |
| File size | no new file over the limit (default 1000 lines); grandfathered files may not grow | warns (`blocking: true` to block) |
| Docs (opt-in) | exported functions with no comment above, and doc comments over 8 lines, may not grow | blocks |
| Type escapes (opt-in) | `any` in its spellings and `as unknown as` may not grow, in total or per pattern; suppression comments (`@ts-ignore`, `eslint-disable`) may not rise above the baseline | blocks |
| TS strictness (opt-in) | some tsconfig sets `strict: true`, none switches a strict check off, and every source dir is in some `include` | blocks |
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
- **Diff coverage is a floor, not a ratchet.** A ratchet on it would punish the branch
  that follows a well-tested one. A coverable file the report has never seen counts as fully
  uncovered, and a missing merge base or a missing report blocks: only a diff that touched
  no coverable line passes without a number. When the floor decides, the repo-wide figure
  can stop blocking (`coverage.ratchet: false`), since deleting a well-tested file lowers it
  without making anything worse.
- **Suppressions have a ceiling, casts have a ratchet.** A cast is a backlog that comes down
  over time; a `@ts-ignore` is a decision to stop being checked. Per-pattern counts stop one
  kind being traded for another.
- **The opt-in metrics are off by default**, so upgrading never changes what a repo checks.
  Each one is turned on in the config, and its baseline frozen in the same change: once on,
  a missing baseline blocks instead of reading as zero.
- **Dependencies and audit warn on a PR.** A release or an advisory published by somebody
  else must not turn red a PR that touched no dependency. The weekly scheduled run is where
  they block.

## Use in a repo

1. Install it from git:

   ```json
   "devDependencies": {
     "@kennedyeuler/quality-gate": "github:kennedyeuler/quality-gate#v0.2.3"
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

   The opt-in metrics, with their defaults spelled out:

   ```json
   {
     "coverage": { "ratchet": false, "diff": { "floor": 80, "base": ["origin/main", "main"], "exclude": ["src/generated/"] } },
     "docs": { "enabled": true, "paths": ["src"], "extensions": [".ts"], "maxLines": 8 },
     "typeEscapes": { "enabled": true, "paths": ["src", "test", "scripts"] },
     "strictness": { "enabled": true, "uncheckedByDesign": { "scripts": "tooling in .mjs with JSDoc" } }
   }
   ```

   The diff floor reads `coverage/coverage-final.json`, so the coverage config needs the
   `json` reporter next to `json-summary`, and CI needs `fetch-depth: 0` on checkout so
   there is a merge base. It diffs against the working tree, so uncommitted work is judged
   too. Docs and type escapes also count files not yet added to git.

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

A repo's own tests can import `stripCode` from the package: it blanks comments, strings and
regex literals so a test that greps source for a pattern does not match prose about it.

Freeze the first baseline with `npm run quality-baseline` and commit it. Keys in an existing
baseline that this package does not measure are kept when it is refrozen.

## Develop

```bash
npm ci
npm run gate   # typecheck, tests with coverage thresholds, build, dist in sync
```

`dist/` is committed, because consuming repos install from git. The gate fails when the
build changes `dist/` from what is committed: commit the rebuilt `dist/` with the source,
or a tag ships the old code (v0.2.2 did, without `stripCode`).

## License

MIT
