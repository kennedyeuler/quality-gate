import type { ExtraCheck } from '../config.js';
import type { Exec } from '../exec.js';
import { pass, regression, type MetricResult } from '../findings.js';

/**
 * Runs one repo-specific check from the config, such as a scan that every emitted error
 * code has copy to render it. Exit 0 passes; anything else is a finding whose weight
 * the config sets. `node` as the first word runs under this same Node binary, so the check
 * needs no PATH lookup and no shell.
 */
export function runExtraCheck(exec: Exec, root: string, check: ExtraCheck): MetricResult {
  const [first, ...rest] = check.command;
  const command = first === 'node' || first === undefined ? process.execPath : first;
  const run = exec(command, first === undefined ? [] : rest, { cwd: root, timeoutMs: 600_000 });
  const ok = !run.error && run.status === 0;
  const tail = (run.error ?? (run.stderr.trim() || run.stdout.trim())).split('\n').slice(-5).join(' | ');
  return {
    metric: check.name,
    current: ok ? 'ok' : `exit ${run.status ?? 'none'}`,
    baseline: 'exit 0',
    findings: [ok ? pass(check.name, `${check.name}: ok`) : regression(check.name, `${check.name} failed: ${tail}`, check.blocking)],
  };
}
