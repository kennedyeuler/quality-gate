import type { Mode } from './args.js';
import { allFindings, type Finding, type MetricResult } from './findings.js';

const ICON: Record<Finding['level'], string> = { pass: '✅', blocking: '❌', advisory: '⚠️' };

/**
 * The summary the CI posts on the pull request and prints in the log.
 *
 * Advisory findings go last, in their own section, after the verdict: a warning
 * interleaved mid-log is ignored within weeks. The mode is stated at the top so nobody reads a pull
 * request run as "dependencies are clean" when they were only warned about.
 */
export function renderSummary(results: readonly MetricResult[], mode: Mode): string {
  const findings = allFindings(results);
  const blocking = findings.filter((f) => f.level === 'blocking');
  const advisory = findings.filter((f) => f.level === 'advisory');
  const lines = [
    '## Quality Gate',
    '',
    blocking.length === 0 ? '✅ **PASS**: nothing blocking.' : `❌ **FAIL**: ${blocking.length} blocking finding(s).`,
    '',
    mode === 'pr'
      ? 'Mode: **pr**. Dependencies and audit are reported but do not block here; the scheduled run blocks on them.'
      : 'Mode: **scheduled**. Dependencies and audit block.',
    '',
    '| Metric | Current | Baseline |',
    '|---|---|---|',
    ...results.map((r) => `| ${r.metric} | ${r.current} | ${r.baseline} |`),
    '',
    ...findings.filter((f) => f.level !== 'advisory').map((f) => `${ICON[f.level]} ${f.message}`),
  ];
  if (advisory.length > 0) {
    lines.push('', `### ${advisory.length} advisory finding(s), not failing the build`, '');
    lines.push(...advisory.map((f) => `- ${ICON.advisory} ${f.message}`));
  }
  lines.push('');
  return lines.join('\n');
}
