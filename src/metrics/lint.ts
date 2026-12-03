import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { LintNumbers } from '../baseline.js';
import { resolvePackageBin, type Exec } from '../exec.js';
import { advise, block, pass, type MetricResult } from '../findings.js';

const METRIC = 'Lint';
const eslintReport = z.array(z.object({ errorCount: z.number(), warningCount: z.number() }));

/**
 * Runs the repo's own ESLint over `paths` and counts errors and warnings.
 *
 * Paths that do not exist are dropped first: ESLint 9 exits 2 on a pattern that matches
 * nothing, and a preset path a repo happens not to have is not a broken linter. Exit 1
 * means "found violations" and still carries the JSON. Any other exit, or output that is
 * not the report, throws: a linter that cannot run must not read as zero violations.
 */
export function measureLint(exec: Exec, root: string, paths: readonly string[]): LintNumbers {
  const eslint = resolvePackageBin(root, 'eslint');
  if (!eslint) throw new Error('eslint is not installed in this repo');
  const present = paths.filter((p) => existsSync(path.join(root, p)));
  if (present.length === 0) throw new Error(`none of the lint paths exist: ${paths.join(', ')}`);
  const run = exec(process.execPath, [eslint, ...present, '-f', 'json'], { cwd: root, timeoutMs: 600_000 });
  if (run.error) throw new Error(`eslint did not run: ${run.error}`);
  if (run.status !== 0 && run.status !== 1) {
    throw new Error(`eslint exited ${run.status}: ${(run.stderr || run.stdout).slice(0, 2000)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    throw new Error(`eslint did not print a JSON report: ${run.stdout.slice(0, 500)}`);
  }
  let errors = 0;
  let warnings = 0;
  for (const file of eslintReport.parse(parsed)) {
    errors += file.errorCount;
    warnings += file.warningCount;
  }
  return { errors, warnings, total: errors + warnings };
}

/**
 * `ratchet`: violations may not grow past the baseline, for repos with old debt. The error
 * count is ratcheted on its own as well: fixing a warning while adding an error lowers the
 * total and would otherwise pass, trading a cosmetic finding for a real one.
 * `zero`: any violation blocks, which is stricter; meant for a repo that is already clean.
 */
export function evaluateLint(mode: 'ratchet' | 'zero', current: LintNumbers, baseline: LintNumbers | null | undefined): MetricResult {
  const row = {
    metric: METRIC,
    current: `${current.total} (${current.errors} err / ${current.warnings} warn)`,
    baseline: mode === 'zero' ? '0 (zero mode)' : baseline ? String(baseline.total) : 'none',
  };
  if (mode === 'zero') {
    return current.total === 0
      ? { ...row, findings: [pass(METRIC, 'Lint: no violations')] }
      : { ...row, findings: [block(METRIC, `Lint: ${current.total} violation(s); this repo runs lint at zero`)] };
  }
  if (!baseline) {
    return { ...row, findings: [advise(METRIC, 'No lint baseline yet: run with --update-baseline and commit it.')] };
  }
  const totalGrew = current.total > baseline.total;
  const errorsGrew = current.errors > baseline.errors;
  if (!totalGrew && !errorsGrew) {
    return {
      ...row,
      findings: [pass(METRIC, `Lint ${current.total} <= baseline ${baseline.total}, errors ${current.errors} <= ${baseline.errors}`)],
    };
  }
  const reasons = [
    ...(totalGrew ? [`violations increased: ${current.total} > baseline ${baseline.total}`] : []),
    ...(errorsGrew ? [`errors ${current.errors} > baseline ${baseline.errors}`] : []),
  ];
  const message = totalGrew
    ? `Lint ${reasons.join('; ')}`
    : `Lint errors increased: ${current.errors} > baseline ${baseline.errors} (total ${current.total} <= ${baseline.total})`;
  return { ...row, findings: [block(METRIC, message)] };
}
