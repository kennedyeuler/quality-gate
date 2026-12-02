import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { FileSizeBaseline } from '../baseline.js';
import type { Exec } from '../exec.js';
import { advise, pass, regression, type Finding, type MetricResult } from '../findings.js';

const METRIC = 'File size';

export interface FileSizeTarget {
  paths: readonly string[];
  extensions: readonly string[];
}

/** Test files, test folders and migrations are not production code and are never counted. */
export function isCounted(file: string, extensions: readonly string[]): boolean {
  if (!extensions.some((ext) => file.endsWith(ext))) return false;
  if (/\.(test|spec)\.[a-z]+$/.test(file)) return false;
  return !/(^|\/)(test|tests|__tests__|migrations)\//.test(file);
}

/**
 * Line count of every tracked production file under `paths`.
 *
 * `git ls-files` instead of a directory walk: only tracked files count, so build output
 * and generated files are excluded for free, and the call takes an argument array with no
 * shell, so it behaves the same on Windows. A line is what `split("\n")` yields.
 */
export function measureFileSizes(exec: Exec, root: string, target: FileSizeTarget): Record<string, number> {
  const run = exec('git', ['ls-files', '-z', '--', ...target.paths], { cwd: root, timeoutMs: 60_000 });
  if (run.error || run.status !== 0) {
    throw new Error(`git ls-files failed: ${run.error ?? run.stderr.slice(0, 500)}`);
  }
  const counts: Record<string, number> = {};
  for (const file of run.stdout.split('\0')) {
    if (!file || !isCounted(file, target.extensions)) continue;
    counts[file] = readFileSync(path.join(root, file), 'utf8').split('\n').length;
  }
  return counts;
}

/** The files over `limit`, which is what a baseline freezes as grandfathered. */
export function overLimit(counts: Record<string, number>, limit: number): Record<string, number> {
  return Object.fromEntries(Object.entries(counts).filter(([, n]) => n > limit));
}

/**
 * No new file over the limit, and no grandfathered file may grow.
 *
 * Advisory by default (`blocking: false`): line count is a smell, not a defect, and a
 * blocking rule's first real hit tends to produce an exception instead of a split. A repo
 * that wants it blocking says so in its config.
 */
export function evaluateFileSize(
  counts: Record<string, number>,
  limit: number,
  blocking: boolean,
  baseline: FileSizeBaseline | undefined,
): MetricResult {
  const over = overLimit(counts, limit);
  const grandfathered = baseline?.grandfathered ?? {};
  const row = {
    metric: METRIC,
    current: `${Object.keys(over).length} over ${limit} lines`,
    baseline: `${Object.keys(grandfathered).length} grandfathered`,
  };
  const findings: Finding[] = [];
  for (const [file, lines] of Object.entries(over)) {
    const frozen = grandfathered[file];
    if (frozen === undefined) {
      findings.push(regression(METRIC, `${file} is ${lines} lines (limit ${limit}); consider splitting it`, blocking));
    } else if (lines > frozen) {
      findings.push(regression(METRIC, `${file} grew to ${lines} lines (frozen at ${frozen})`, blocking));
    }
  }
  if (!baseline) findings.push(advise(METRIC, 'No file-size baseline yet: run with --update-baseline and commit it.'));
  if (findings.length === 0) findings.push(pass(METRIC, `No file over ${limit} lines beyond the baseline`));
  return { ...row, findings };
}
