import { z } from 'zod';
import { type Exec } from '../exec.js';
import { type MetricResult } from '../findings.js';
declare const outdatedSchema: z.ZodRecord<z.ZodString, z.ZodObject<{
    current: z.ZodOptional<z.ZodString>;
    wanted: z.ZodOptional<z.ZodString>;
    latest: z.ZodOptional<z.ZodString>;
}, z.core.$loose>>;
export type OutdatedReport = z.infer<typeof outdatedSchema>;
/** A pending update still inside its cooldown, and the day it starts to count. */
export interface Cooling {
    name: string;
    publishedAt: string;
    gatesOn: string;
}
export interface OutdatedVerdict {
    total: number;
    inRange: number;
    gatedNames: string[];
    activeHold: string[];
    staleHold: string[];
    cooling: Cooling[];
    unknownPublishDate: string[];
}
export interface CooldownInput {
    now: Date;
    days: number;
    publishedAt: Record<string, string>;
}
/**
 * Interprets `npm outdated --json`.
 *
 * Counts IN-RANGE updates only (current !== wanted: what `npm update` would apply).
 * Out-of-range majors need a migration and a person, so they never count. `hold` is the
 * reviewed escape hatch for a release that is not safe yet; a hold with nothing pending is
 * reported back as stale. With a cooldown, a release only counts once it has been public
 * for `days`, and a package whose publish date is unknown counts: unknown age never buys
 * a pass, or a registry outage would switch the check off.
 */
export declare function evaluateOutdated(report: OutdatedReport, hold: Record<string, string>, cooldown?: CooldownInput): OutdatedVerdict;
/**
 * Runs `npm outdated --json` and, for the packages that would count, `npm view <pkg>
 * time --json` to apply the cooldown. Returns null when npm cannot give a real answer
 * (offline, timeout, unparseable, or no shell-free npm on this machine): the caller
 * reports that as skipped, never as a failure, because a check that goes red when the
 * registry blips is worse than no check.
 */
export declare function measureOutdated(exec: Exec, root: string, env: Record<string, string | undefined>, hold: Record<string, string>, cooldown: {
    now: Date;
    days: number;
}): OutdatedVerdict | null;
/**
 * Pending in-range updates past the cooldown. Advisory on a pull request, blocking on the
 * scheduled run: a release published by somebody else must not turn
 * a pull request red that touched no dependency.
 */
export declare function evaluateDeps(verdict: OutdatedVerdict | null, blocking: boolean, cooldownDays: number): MetricResult;
export {};
