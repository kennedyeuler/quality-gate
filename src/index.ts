export { parseArgs, type CliArgs, type Mode } from './args.js';
export { BASELINE_FILE, readBaseline, writeBaseline, mergeBaseline, type Baseline } from './baseline.js';
export { CONFIG_FILE, PRESETS, loadConfig, resolveConfig, type Preset, type ResolvedConfig, type RawConfig } from './config.js';
export { realExec, resolvePackageBin, type Exec, type ExecResult } from './exec.js';
export { exitCodeFor, type Finding, type Level, type MetricResult } from './findings.js';
export { evaluateOutdated } from './metrics/deps.js';
export { evaluateAudit } from './metrics/audit.js';
export { renderSummary } from './report.js';
export { run, check, freeze, SUMMARY_FILE, type RunInput } from './run.js';
