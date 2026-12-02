import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { DuplicationNumbers } from '../baseline.js';
import { resolvePackageBin, type Exec } from '../exec.js';
import { advise, block, pass, type Finding, type MetricResult } from '../findings.js';

const METRIC = 'Duplication';
const REPORT_DIR = '.jscpd';
const reportSchema = z.object({
  statistics: z.object({
    total: z.object({ percentage: z.number().optional(), clones: z.number().optional() }),
  }),
});

export interface DuplicationTarget {
  paths: readonly string[];
  pattern: string;
  ignore: readonly string[];
}

/**
 * Runs the repo's jscpd and reads its JSON report.
 *
 * The old report is deleted first, so a stale one from an earlier run can never be read
 * as this run's answer. A missing report afterwards throws instead of returning 0%, which
 * would pass having measured nothing. `--threshold 100` keeps jscpd from failing on clones itself; the ratchet
 * below is the judge.
 */
export function measureDuplication(exec: Exec, root: string, target: DuplicationTarget): DuplicationNumbers {
  const jscpd = resolvePackageBin(root, 'jscpd');
  if (!jscpd) throw new Error('jscpd is not installed in this repo');
  const present = target.paths.filter((p) => existsSync(path.join(root, p)));
  if (present.length === 0) throw new Error(`none of the duplication paths exist: ${target.paths.join(', ')}`);
  const outDir = path.join(root, REPORT_DIR);
  const reportPath = path.join(outDir, 'jscpd-report.json');
  rmSync(reportPath, { force: true });
  const args = [
    jscpd,
    ...present,
    '--reporters',
    'json',
    '--output',
    outDir,
    '--pattern',
    target.pattern,
    '--threshold',
    '100',
    '--silent',
  ];
  if (target.ignore.length > 0) args.push('--ignore', target.ignore.join(','));
  const run = exec(process.execPath, args, { cwd: root, timeoutMs: 600_000 });
  if (run.error) throw new Error(`jscpd did not run: ${run.error}`);
  let text: string;
  try {
    text = readFileSync(reportPath, 'utf8');
  } catch {
    throw new Error(`jscpd produced no report (exit ${run.status}): ${(run.stderr || run.stdout).slice(0, 500)}`);
  }
  const { total } = reportSchema.parse(JSON.parse(text)).statistics;
  return { percentage: Number((total.percentage ?? 0).toFixed(2)), clones: total.clones ?? 0 };
}

/**
 * Both the percentage and the clone count may not grow.
 *
 * The percentage is a ratio: a change that adds unique code lowers it and hands the next
 * change room to add real clones while still reading under the frozen figure. The clone
 * count has no such slack.
 */
export function evaluateDuplication(current: DuplicationNumbers, baseline: DuplicationNumbers | undefined): MetricResult {
  const row = {
    metric: METRIC,
    current: `${current.percentage}% (${current.clones} clones)`,
    baseline: baseline ? `${baseline.percentage}% (${baseline.clones} clones)` : 'none',
  };
  if (!baseline) {
    return { ...row, findings: [advise(METRIC, 'No duplication baseline yet: run with --update-baseline and commit it.')] };
  }
  const findings: Finding[] = [];
  if (current.percentage > baseline.percentage + 1e-9) {
    findings.push(block(METRIC, `Duplication increased: ${current.percentage}% > baseline ${baseline.percentage}%`));
  }
  if (current.clones > baseline.clones) {
    findings.push(block(METRIC, `Clone count increased: ${current.clones} > baseline ${baseline.clones}`));
  }
  if (findings.length === 0) {
    findings.push(pass(METRIC, `Duplication ${current.percentage}% and ${current.clones} clones, within baseline`));
  }
  return { ...row, findings };
}
