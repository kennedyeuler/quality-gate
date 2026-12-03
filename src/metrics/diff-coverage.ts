import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Exec } from '../exec.js';
import { block, pass, type Finding, type MetricResult } from '../findings.js';

const METRIC = 'Diff coverage';

/**
 * Changed files no test could execute even in principle. A coverable file absent from
 * the coverage report counts as fully uncovered, so this list keeps that rule sane.
 * Test folders are here because coverage reports exclude them, and a touched fixture
 * would otherwise score 0%.
 */
const NOT_COVERABLE = [/\.d\.ts$/, /\.config\.[cm]?[jt]sx?$/, /(^|\/)(scripts|test|tests|__tests__|migrations)\//];

const COVERABLE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

/**
 * Is this changed file one a test could have executed? Decided here, not by the caller's
 * git pathspec, so a README never counts as untested code. `exclude` adds repo-specific
 * path prefixes.
 */
export function isCoverable(file: string, exclude: readonly string[] = []): boolean {
  if (!COVERABLE_EXT.test(file)) return false;
  if (exclude.some((prefix) => file.startsWith(prefix))) return false;
  return !NOT_COVERABLE.some((re) => re.test(file));
}

/**
 * The lines a diff added or changed, per file, from the text of `git diff --unified=0`.
 * Test files are dropped. Without `--unified=0` the context lines would count as touched.
 */
export function parseChangedLines(diffText: string | null | undefined): Map<string, Set<number>> {
  const files = new Map<string, Set<number>>();
  let current: Set<number> | null = null;

  for (const line of String(diffText ?? '').split('\n')) {
    const header = /^\+\+\+ b\/(.+)$/.exec(line);
    if (header) {
      const file = (header[1] ?? '').trim();
      current = /\.(test|spec)\.[jt]sx?$/.test(file) ? null : new Set<number>();
      if (current) files.set(file, current);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk || !current) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    // A pure deletion is `+start,0`: nothing was added, so nothing to cover.
    for (let i = 0; i < count; i += 1) current.add(start + i);
  }

  return files;
}

const fileReportSchema = z.looseObject({
  statementMap: z.record(z.string(), z.looseObject({ start: z.looseObject({ line: z.number() }) })),
  s: z.record(z.string(), z.number()),
});
export type FileCoverage = z.infer<typeof fileReportSchema>;
const finalReportSchema = z.record(z.string(), fileReportSchema);

/**
 * How many times each line of one file ran. istanbul counts statements and each starts
 * on a line; two statements on one line collapse into it.
 */
export function hitsByLine(fileReport: FileCoverage): Map<number, number> {
  const hits = new Map<number, number>();
  for (const [id, loc] of Object.entries(fileReport.statementMap)) {
    const line = loc.start.line;
    hits.set(line, (hits.get(line) ?? 0) + (fileReport.s[id] ?? 0));
  }
  return hits;
}

export interface DiffCoverage {
  percentage: number;
  touched: number;
  executed: number;
  /** `file:line`, the first 20. */
  uncovered: string[];
  /** Coverable files the report has never heard of: no test ran them at all. */
  unreported: string[];
}

/**
 * The verdict for one diff against one report (keys repo-relative, forward slashes).
 * Null when the diff touched no coverable statement, the only case with no opinion. A
 * coverable file missing from the report counts as fully uncovered, not skipped: skipping
 * it is how a brand-new untested file passes the floor.
 */
export function evaluateChangedLines(changed: Map<string, Set<number>>, report: Map<string, FileCoverage>, exclude: readonly string[] = []): DiffCoverage | null {
  let touched = 0;
  let executed = 0;
  const uncovered: string[] = [];
  const unreported: string[] = [];

  for (const [file, lines] of changed) {
    if (!isCoverable(file, exclude)) continue;

    const fileReport = report.get(file);
    if (!fileReport) {
      touched += lines.size;
      unreported.push(file);
      for (const line of [...lines].sort((a, b) => a - b)) uncovered.push(`${file}:${line}`);
      continue;
    }

    const hits = hitsByLine(fileReport);
    for (const line of lines) {
      // Not a statement (blank line, comment, closing brace): not a coverage failure.
      const hit = hits.get(line);
      if (hit === undefined) continue;
      touched += 1;
      if (hit > 0) executed += 1;
      else uncovered.push(`${file}:${line}`);
    }
  }

  if (touched === 0) return null;

  return {
    percentage: Number(((executed / touched) * 100).toFixed(2)),
    touched,
    executed,
    uncovered: uncovered.slice(0, 20),
    unreported,
  };
}

/**
 * Diff coverage, or the reason there is no number. The reasons are not interchangeable:
 * `no-base` (no merge base; on CI, a shallow clone) and `no-report` (the per-statement
 * report is missing) block, and only `nothing` (no coverable line touched) passes.
 */
export type DiffCoverageResult =
  | { status: 'no-base'; tried: readonly string[] }
  | { status: 'no-report'; reportPath: string }
  | { status: 'nothing' }
  | ({ status: 'measured' } & DiffCoverage);

export interface DiffCoverageTarget {
  floor: number;
  base: readonly string[];
  reportPath: string;
  exclude: readonly string[];
}

/** The first of `refs` that has a merge base with HEAD. Arguments, never a shell string. */
export function findMergeBase(exec: Exec, root: string, refs: readonly string[]): string | null {
  for (const ref of refs) {
    const out = exec('git', ['merge-base', ref, 'HEAD'], { cwd: root, timeoutMs: 60_000 });
    if (out.error || out.status !== 0) continue;
    // Exit 0 with nothing on stdout is not a merge base; "" would make every diff empty.
    const base = out.stdout.trim();
    if (base) return base;
  }
  return null;
}

/**
 * Measures the lines this branch touched against `coverage-final.json`.
 *
 * Diffs the merge base against the WORKING TREE (two-dot, no `HEAD`), so work written but
 * not committed is judged too: the three-dot form reads an empty diff before the commit
 * and passes. On a CI runner the tree is clean and the two agree.
 */
export function measureDiffCoverage(exec: Exec, root: string, target: DiffCoverageTarget): DiffCoverageResult {
  const base = findMergeBase(exec, root, target.base);
  if (!base) return { status: 'no-base', tried: target.base };

  let reportText: string;
  try {
    reportText = readFileSync(path.join(root, target.reportPath), 'utf8');
  } catch {
    return { status: 'no-report', reportPath: target.reportPath };
  }

  const diff = exec('git', ['diff', '--unified=0', base, '--', '*.ts', '*.tsx', '*.js', '*.jsx', '*.mjs', '*.cjs'], {
    cwd: root,
    timeoutMs: 120_000,
  });
  if (diff.error || diff.status !== 0) {
    throw new Error(`git diff failed: ${diff.error ?? diff.stderr.slice(0, 500)}`);
  }

  // Absolute in the report, repo-relative in the diff: normalised once, onto forward
  // slashes, so this does not read zero on Windows.
  const report = new Map<string, FileCoverage>();
  for (const [abs, data] of Object.entries(finalReportSchema.parse(JSON.parse(reportText)))) {
    report.set(path.relative(root, abs).split(path.sep).join('/'), data);
  }

  const result = evaluateChangedLines(parseChangedLines(diff.stdout), report, target.exclude);
  return result === null ? { status: 'nothing' } : { status: 'measured', ...result };
}

/** A fixed floor on the touched lines, not a ratchet: a ratchet would punish the branch after a well-tested one. */
export function evaluateDiffCoverage(result: DiffCoverageResult, floor: number): MetricResult {
  const row = { metric: METRIC, current: result.status === 'measured' ? `${result.percentage}% of ${result.touched} lines` : result.status, baseline: `floor ${floor}%` };
  switch (result.status) {
    case 'no-base':
      return {
        ...row,
        findings: [
          block(
            METRIC,
            `No merge base against ${result.tried.join(' or ')}, so the floor was not applied. On a CI runner this is a ` +
              'shallow clone: set `fetch-depth: 0` on actions/checkout. Locally, fetch the base branch, or set `coverage.diff.base`.',
          ),
        ],
      };
    case 'no-report':
      return {
        ...row,
        findings: [
          block(
            METRIC,
            `${result.reportPath} is missing, so the floor was not applied. Add the \`json\` reporter to the coverage ` +
              'config next to `json-summary`: only the per-statement report knows which lines ran.',
          ),
        ],
      };
    case 'nothing':
      return { ...row, findings: [pass(METRIC, 'Diff coverage: no coverable line touched in this diff')] };
    case 'measured': {
      if (result.percentage + 1e-9 >= floor) {
        return { ...row, findings: [pass(METRIC, `Diff coverage: ${result.percentage}% of ${result.touched} lines touched (floor ${floor}%)`)] };
      }
      const findings: Finding[] = [
        block(METRIC, `Diff coverage: ${result.percentage}% of the ${result.touched} lines this branch touched are covered, below the ${floor}% floor`),
      ];
      if (result.unreported.length > 0) {
        findings.push(block(METRIC, `  no test executes these files at all: ${result.unreported.slice(0, 10).join(', ')}`));
      }
      for (const line of result.uncovered) findings.push(block(METRIC, `  uncovered: ${line}`));
      return { ...row, findings };
    }
  }
}
