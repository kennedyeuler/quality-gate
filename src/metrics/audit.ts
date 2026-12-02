import { z } from 'zod';
import type { AllowEntry } from '../config.js';
import { npmInvocation, type Exec } from '../exec.js';
import { advise, pass, regression, type MetricResult } from '../findings.js';

const METRIC = 'Audit';

const viaObject = z.looseObject({
  name: z.string().optional(),
  title: z.string().optional(),
  url: z.string().optional(),
  severity: z.string().optional(),
});
const vulnerability = z.looseObject({
  severity: z.string().optional(),
  via: z.array(z.union([z.string(), viaObject])).optional(),
  nodes: z.array(z.string()).optional(),
});
/**
 * `vulnerabilities` is required, not optional: when npm cannot audit (no lockfile, registry
 * down) it prints `{"error": {...}}` and exits 0. With an optional key that object parsed as
 * "no advisories" and the audit passed having measured nothing.
 */
const auditSchema = z.looseObject({ vulnerabilities: z.record(z.string(), vulnerability) });
export type AuditReport = z.infer<typeof auditSchema>;

export interface Advisory {
  id: string;
  name: string;
  title: string;
  severity: string;
  nodes: string[];
}

/**
 * Splits a parsed `npm audit --json` into accepted and counted high/critical advisories.
 *
 * Only root advisories (object entries in `via`) count; string entries are dependents of
 * an advisory reported on its own package. Deduplicated by GHSA id. An advisory with no
 * url counts under an id no allowlist can match: it fails closed instead of vanishing.
 */
export function evaluateAudit(report: AuditReport, allow: Record<string, AllowEntry>): { accepted: Advisory[]; counted: Advisory[] } {
  const advisories = new Map<string, Advisory>();
  for (const [name, v] of Object.entries(report.vulnerabilities)) {
    for (const via of v.via ?? []) {
      if (typeof via === 'string') continue;
      const severity = via.severity ?? v.severity ?? '';
      if (severity !== 'high' && severity !== 'critical') continue;
      const id = via.url ? (via.url.match(/GHSA-[\w-]+/)?.[0] ?? via.url) : `unidentified:${via.name ?? name}`;
      const nodes = v.nodes ?? [];
      const previous = advisories.get(id);
      if (previous) previous.nodes.push(...nodes);
      else advisories.set(id, { id, name: via.name ?? name, title: via.title ?? '', severity, nodes: [...nodes] });
    }
  }
  const accepted: Advisory[] = [];
  const counted: Advisory[] = [];
  for (const advisory of advisories.values()) (isCovered(advisory, allow[advisory.id]) ? accepted : counted).push(advisory);
  return { accepted, counted };
}

/**
 * An allowlist entry with `nodes` covers an advisory only when every install path it was
 * found at is listed: the reason is usually about one dev-only copy, and the same GHSA in a
 * copy that ships must still count. No paths in the report at all fails closed.
 */
function isCovered(advisory: Advisory, entry: AllowEntry | undefined): boolean {
  if (!entry) return false;
  if (!entry.nodes) return true;
  const listed = entry.nodes;
  return advisory.nodes.length > 0 && advisory.nodes.every((n) => listed.includes(n));
}

/** Runs `npm audit --json`. Returns null when npm gives no parseable answer. */
export function measureAudit(exec: Exec, root: string, env: Record<string, string | undefined>): AuditReport | null {
  const npm = npmInvocation(env, process.platform);
  if (!npm) return null;
  const run = exec(npm.command, [...npm.prefix, 'audit', '--json'], { cwd: root, timeoutMs: 120_000 });
  if (run.error || !run.stdout.trim()) return null;
  try {
    return auditSchema.parse(JSON.parse(run.stdout));
  } catch {
    return null;
  }
}

/**
 * High and critical advisories not in the allowlist. Advisory on a pull request, blocking
 * on the scheduled run: a new advisory against a package nobody touched must not block an unrelated pull request.
 *
 * An audit that could not run is advisory on a pull request but blocking on the scheduled
 * run, which exists to measure this and must not go green without doing so.
 */
export function evaluateAuditMetric(report: AuditReport | null, allow: Record<string, AllowEntry>, blocking: boolean): MetricResult {
  if (report === null) {
    return {
      metric: METRIC,
      current: 'n/a',
      baseline: '0',
      findings: [regression(METRIC, 'Audit could not run (npm unreachable or no parseable output).', blocking)],
    };
  }
  const { accepted, counted } = evaluateAudit(report, allow);
  const row = { metric: METRIC, current: `${counted.length} high/critical (${accepted.length} accepted)`, baseline: '0' };
  if (counted.length === 0) {
    return { ...row, findings: [pass(METRIC, `No high/critical advisory outside the allowlist (${accepted.length} accepted)`)] };
  }
  const list = counted.map((a) => `${a.severity.toUpperCase()} ${a.id} (${a.name}) ${a.title}`.trim()).join('; ');
  const findings = [regression(METRIC, `${counted.length} high/critical advisory(ies): ${list}`, blocking)];
  const unlisted = Object.keys(allow).filter((id) => !accepted.some((a) => a.id === id));
  if (unlisted.length > 0) findings.push(advise(METRIC, `Allowlist entries that matched nothing, remove them: ${unlisted.join(', ')}`));
  return { ...row, findings };
}
