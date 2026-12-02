import { z } from 'zod';
import type { AllowEntry } from '../config.js';
import { type Exec } from '../exec.js';
import { type MetricResult } from '../findings.js';
/**
 * `vulnerabilities` is required, not optional: when npm cannot audit (no lockfile, registry
 * down) it prints `{"error": {...}}` and exits 0. With an optional key that object parsed as
 * "no advisories" and the audit passed having measured nothing.
 */
declare const auditSchema: z.ZodObject<{
    vulnerabilities: z.ZodRecord<z.ZodString, z.ZodObject<{
        severity: z.ZodOptional<z.ZodString>;
        via: z.ZodOptional<z.ZodArray<z.ZodUnion<readonly [z.ZodString, z.ZodObject<{
            name: z.ZodOptional<z.ZodString>;
            title: z.ZodOptional<z.ZodString>;
            url: z.ZodOptional<z.ZodString>;
            severity: z.ZodOptional<z.ZodString>;
        }, z.core.$loose>]>>>;
        nodes: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$loose>>;
}, z.core.$loose>;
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
export declare function evaluateAudit(report: AuditReport, allow: Record<string, AllowEntry>): {
    accepted: Advisory[];
    counted: Advisory[];
};
/** Runs `npm audit --json`. Returns null when npm gives no parseable answer. */
export declare function measureAudit(exec: Exec, root: string, env: Record<string, string | undefined>): AuditReport | null;
/**
 * High and critical advisories not in the allowlist. Advisory on a pull request, blocking
 * on the scheduled run: a new advisory against a package nobody touched must not block an unrelated pull request.
 *
 * An audit that could not run is advisory on a pull request but blocking on the scheduled
 * run, which exists to measure this and must not go green without doing so.
 */
export declare function evaluateAuditMetric(report: AuditReport | null, allow: Record<string, AllowEntry>, blocking: boolean): MetricResult;
export {};
