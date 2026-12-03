export { parseArgs } from './args.js';
export { BASELINE_FILE, readBaseline, writeBaseline, mergeBaseline } from './baseline.js';
export { CONFIG_FILE, PRESETS, loadConfig, resolveConfig } from './config.js';
export { realExec, resolvePackageBin } from './exec.js';
export { exitCodeFor } from './findings.js';
export { evaluateOutdated } from './metrics/deps.js';
export { evaluateAudit } from './metrics/audit.js';
export { stripCode } from './metrics/type-escapes.js';
export { renderSummary } from './report.js';
export { run, check, freeze, SUMMARY_FILE } from './run.js';
//# sourceMappingURL=index.js.map