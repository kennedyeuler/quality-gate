import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { CoverageNumbers } from '../baseline.js';
import { advise, block, pass, type MetricResult } from '../findings.js';

const METRIC = 'Coverage';
const pct = z.object({ pct: z.number() });
const summarySchema = z.object({
  total: z.object({ lines: pct, statements: pct, functions: pct, branches: pct }),
});

/**
 * Reads the `json-summary` coverage report the repo's own test script wrote.
 *
 * The gate never runs the tests itself: which script produces coverage differs per repo
 * (`test:cov`, `test:coverage`) and the CI runs it as its own step before the gate.
 * Returns null when the file is not there.
 */
export function readCoverage(root: string, summaryPath: string): CoverageNumbers | null {
  let text: string;
  try {
    text = readFileSync(path.join(root, summaryPath), 'utf8');
  } catch {
    return null;
  }
  const { total } = summarySchema.parse(JSON.parse(text));
  return {
    lines: total.lines.pct,
    statements: total.statements.pct,
    functions: total.functions.pct,
    branches: total.branches.pct,
  };
}

/**
 * Line coverage may not drop below the baseline. A missing report blocks: it means the
 * coverage step did not run, and passing then would hide every coverage drop.
 *
 * With `ratchet` off the repo figure is only recorded and printed, and the diff floor
 * decides. Deleting a well-tested file lowers the repo figure without anything getting worse.
 */
export function evaluateCoverage(current: CoverageNumbers | null, baseline: CoverageNumbers | null | undefined, ratchet = true): MetricResult {
  const base = baseline ? `${baseline.lines}%` : 'none';
  if (current === null) {
    return {
      metric: METRIC,
      current: 'n/a',
      baseline: base,
      findings: [block(METRIC, 'Coverage report missing: run the coverage script (test:cov or test:coverage) before the gate.')],
    };
  }
  const row = { metric: METRIC, current: `${current.lines}%`, baseline: base };
  if (!baseline) {
    return { ...row, findings: [advise(METRIC, 'No coverage baseline yet: run with --update-baseline and commit it.')] };
  }
  if (!ratchet) {
    const all = (n: CoverageNumbers): string => `lines ${n.lines}%, statements ${n.statements}%, functions ${n.functions}%, branches ${n.branches}%`;
    return { ...row, findings: [pass(METRIC, `Coverage ${all(current)} (baseline ${all(baseline)}; informational, the diff floor decides)`)] };
  }
  if (current.lines + 1e-9 >= baseline.lines) {
    return { ...row, findings: [pass(METRIC, `Coverage ${current.lines}% >= baseline ${baseline.lines}%`)] };
  }
  return { ...row, findings: [block(METRIC, `Coverage dropped: ${current.lines}% < baseline ${baseline.lines}%`)] };
}
