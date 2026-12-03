import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from './args.js';
import { mergeBaseline, readBaseline, writeBaseline, type Baseline } from './baseline.js';
import { loadConfig, type ResolvedConfig } from './config.js';
import type { Exec } from './exec.js';
import { exitCodeFor, unmeasured, type MetricResult } from './findings.js';
import { evaluateAuditMetric, measureAudit } from './metrics/audit.js';
import { evaluateCoverage, readCoverage } from './metrics/coverage.js';
import { evaluateDeps, measureOutdated } from './metrics/deps.js';
import { evaluateDiffCoverage, measureDiffCoverage } from './metrics/diff-coverage.js';
import { docsBaselineEntry, evaluateDocs, measureDocs } from './metrics/docs.js';
import { evaluateDuplication, measureDuplication } from './metrics/duplication.js';
import { runExtraCheck } from './metrics/extra.js';
import { evaluateFileSize, measureFileSizes, overLimit } from './metrics/file-size.js';
import { evaluateLint, measureLint } from './metrics/lint.js';
import { evaluateStrictnessMetric, measureStrictness } from './metrics/strictness.js';
import { escapeBaselineEntry, evaluateTypeEscapes, measureTypeEscapes } from './metrics/type-escapes.js';
import { renderSummary } from './report.js';

/** Where the summary is written for the CI step that comments it on the pull request. */
export const SUMMARY_FILE = path.join('.quality', 'summary.md');

export interface RunInput {
  root: string;
  argv: readonly string[];
  env: Record<string, string | undefined>;
  exec: Exec;
  now: Date;
  log: (line: string) => void;
}

export interface RunOutput {
  exitCode: 0 | 1;
}

/** Runs one measurement, turning a thrown error into a blocking "could not measure" row. */
function guarded(metric: string, measure: () => MetricResult): MetricResult {
  try {
    return measure();
  } catch (err) {
    return unmeasured(metric, err);
  }
}

/**
 * Every enabled check, in the order a person would fix them: the cheap deterministic
 * ones first, the npm network calls last.
 */
export function check(input: RunInput, config: ResolvedConfig, baseline: Baseline, scheduled: boolean): MetricResult[] {
  const { root, exec, env, now } = input;
  const results: MetricResult[] = [];
  if (config.coverage.enabled) {
    results.push(
      guarded('Coverage', () =>
        evaluateCoverage(readCoverage(root, config.coverage.summaryPath), baseline.coverage, config.coverage.ratchet),
      ),
    );
    const diff = config.coverage.diff;
    if (diff) results.push(guarded('Diff coverage', () => evaluateDiffCoverage(measureDiffCoverage(exec, root, diff), diff.floor)));
  }
  if (config.lint.enabled) {
    results.push(guarded('Lint', () => evaluateLint(config.lint.mode, measureLint(exec, root, config.lint.paths), baseline.lint)));
  }
  if (config.duplication.enabled) {
    results.push(guarded('Duplication', () => evaluateDuplication(measureDuplication(exec, root, config.duplication), baseline.duplication)));
  }
  if (config.fileSize.enabled) {
    results.push(
      guarded('File size', () =>
        evaluateFileSize(measureFileSizes(exec, root, config.fileSize), config.fileSize.limit, config.fileSize.blocking, baseline.fileSize),
      ),
    );
  }
  if (config.docs.enabled) {
    results.push(guarded('Docs', () => evaluateDocs(measureDocs(exec, root, config.docs), config.docs.maxLines, baseline.docs)));
  }
  if (config.typeEscapes.enabled) {
    results.push(guarded('Type escapes', () => evaluateTypeEscapes(measureTypeEscapes(exec, root, config.typeEscapes), baseline.typeEscapes)));
  }
  if (config.strictness.enabled) {
    results.push(guarded('TS strictness', () => evaluateStrictnessMetric(measureStrictness(exec, root, config.strictness))));
  }
  for (const extra of config.extraChecks) results.push(guarded(extra.name, () => runExtraCheck(exec, root, extra)));
  if (config.deps.enabled) {
    results.push(
      guarded('Dependencies', () =>
        evaluateDeps(
          measureOutdated(exec, root, env, config.deps.hold, { now, days: config.deps.cooldownDays }),
          scheduled,
          config.deps.cooldownDays,
        ),
      ),
    );
  }
  if (config.audit.enabled) {
    results.push(guarded('Audit', () => evaluateAuditMetric(measureAudit(exec, root, env), config.audit.allow, scheduled)));
  }
  return results;
}

/**
 * Measures the ratcheted metrics and freezes them. Unlike a check, a measurement that
 * fails here throws: freezing "could not measure" as a number would hand every later run
 * a fake baseline.
 */
export function freeze(input: RunInput, config: ResolvedConfig, previous: Baseline | null): Baseline {
  const { root, exec } = input;
  const measured: Partial<Baseline> = {};
  if (config.coverage.enabled) {
    const coverage = readCoverage(root, config.coverage.summaryPath);
    if (coverage === null) throw new Error(`no coverage report at ${config.coverage.summaryPath}: run the coverage script first`);
    measured.coverage = coverage;
  }
  if (config.lint.enabled) measured.lint = measureLint(exec, root, config.lint.paths);
  if (config.duplication.enabled) measured.duplication = measureDuplication(exec, root, config.duplication);
  if (config.fileSize.enabled) {
    measured.fileSize = { limit: config.fileSize.limit, grandfathered: overLimit(measureFileSizes(exec, root, config.fileSize), config.fileSize.limit) };
  }
  if (config.docs.enabled) measured.docs = docsBaselineEntry(measureDocs(exec, root, config.docs), config.docs.maxLines);
  if (config.typeEscapes.enabled) measured.typeEscapes = escapeBaselineEntry(measureTypeEscapes(exec, root, config.typeEscapes));
  return mergeBaseline(previous, measured, input.now);
}

/**
 * The whole gate: parse flags, load config and baseline, then either freeze a new
 * baseline or check against the current one, write the summary and return the exit code.
 * Takes its world as input (root, env, exec, clock, logger) so it runs in tests unchanged.
 */
export function run(input: RunInput): RunOutput {
  const args = parseArgs(input.argv);
  const config = loadConfig(input.root);
  const previous = readBaseline(input.root);

  if (args.updateBaseline) {
    const baseline = freeze(input, config, previous);
    writeBaseline(input.root, baseline);
    input.log(`Baseline frozen at .quality/baseline.json\n${JSON.stringify(baseline, null, 2)}`);
    return { exitCode: 0 };
  }

  const results = check(input, config, previous ?? {}, args.mode === 'scheduled');
  const summary = renderSummary(results, args.mode);
  const summaryPath = path.join(input.root, SUMMARY_FILE);
  mkdirSync(path.dirname(summaryPath), { recursive: true });
  writeFileSync(summaryPath, summary);
  const stepSummary = input.env['GITHUB_STEP_SUMMARY'];
  if (stepSummary) appendFileSync(stepSummary, `${summary}\n`);
  input.log(summary);
  return { exitCode: exitCodeFor(results) };
}
