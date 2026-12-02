import { z } from 'zod';
import { npmInvocation } from '../exec.js';
import { advise, pass, regression } from '../findings.js';
const METRIC = 'Dependencies';
const outdatedEntry = z.looseObject({ current: z.string().optional(), wanted: z.string().optional(), latest: z.string().optional() });
const outdatedSchema = z.record(z.string(), outdatedEntry);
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
export function evaluateOutdated(report, hold, cooldown) {
    const names = Object.keys(report);
    const inRangeNames = names.filter((n) => report[n]?.current !== report[n]?.wanted);
    const heldNames = Object.keys(hold);
    const activeHold = inRangeNames.filter((n) => heldNames.includes(n));
    const staleHold = heldNames.filter((n) => !inRangeNames.includes(n));
    const gateable = inRangeNames.filter((n) => !heldNames.includes(n));
    const cooling = [];
    const unknownPublishDate = [];
    if (cooldown) {
        const windowMs = cooldown.days * 24 * 60 * 60 * 1000;
        for (const name of gateable) {
            const publishedMs = new Date(cooldown.publishedAt[name] ?? '').getTime();
            if (Number.isNaN(publishedMs)) {
                unknownPublishDate.push(name);
                continue;
            }
            const gatesOnMs = publishedMs + windowMs;
            if (cooldown.now.getTime() < gatesOnMs) {
                cooling.push({ name, publishedAt: new Date(publishedMs).toISOString(), gatesOn: new Date(gatesOnMs).toISOString() });
            }
        }
    }
    const coolingNames = new Set(cooling.map((c) => c.name));
    return {
        total: names.length,
        inRange: inRangeNames.length,
        gatedNames: gateable.filter((n) => !coolingNames.has(n)),
        activeHold,
        staleHold,
        cooling,
        unknownPublishDate,
    };
}
const PACKAGE_NAME = /^(@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*$/;
const timeSchema = z.record(z.string(), z.string());
/**
 * Runs `npm outdated --json` and, for the packages that would count, `npm view <pkg>
 * time --json` to apply the cooldown. Returns null when npm cannot give a real answer
 * (offline, timeout, unparseable, or no shell-free npm on this machine): the caller
 * reports that as skipped, never as a failure, because a check that goes red when the
 * registry blips is worse than no check.
 */
export function measureOutdated(exec, root, env, hold, cooldown) {
    const npm = npmInvocation(env, process.platform);
    if (!npm)
        return null;
    const run = exec(npm.command, [...npm.prefix, 'outdated', '--json'], { cwd: root, timeoutMs: 60_000 });
    if (run.error || !run.stdout.trim())
        return run.status === 0 && !run.error ? evaluateOutdated({}, hold) : null;
    let report;
    try {
        report = outdatedSchema.parse(JSON.parse(run.stdout));
    }
    catch {
        return null;
    }
    const first = evaluateOutdated(report, hold);
    if (first.gatedNames.length === 0)
        return first;
    const publishedAt = {};
    for (const name of first.gatedNames) {
        const version = report[name]?.wanted;
        if (!version || !PACKAGE_NAME.test(name))
            continue;
        const view = exec(npm.command, [...npm.prefix, 'view', name, 'time', '--json'], { cwd: root, timeoutMs: 10_000 });
        try {
            const time = timeSchema.parse(JSON.parse(view.stdout));
            const at = time[version];
            if (at)
                publishedAt[name] = at;
        }
        catch {
            // Left out on purpose: evaluateOutdated counts a package with no date.
        }
    }
    return evaluateOutdated(report, hold, { ...cooldown, publishedAt });
}
/**
 * Pending in-range updates past the cooldown. Advisory on a pull request, blocking on the
 * scheduled run: a release published by somebody else must not turn
 * a pull request red that touched no dependency.
 */
export function evaluateDeps(verdict, blocking, cooldownDays) {
    if (verdict === null) {
        return {
            metric: METRIC,
            current: 'n/a',
            baseline: '0',
            findings: [advise(METRIC, 'Dependencies: check skipped (npm unreachable or offline); not counted.')],
        };
    }
    const findings = [];
    if (verdict.gatedNames.length > 0) {
        const listed = verdict.gatedNames.slice(0, 10).join(', ') + (verdict.gatedNames.length > 10 ? `, +${verdict.gatedNames.length - 10} more` : '');
        const unknown = verdict.unknownPublishDate.length > 0 ? ` (${verdict.unknownPublishDate.join(', ')}: publish date unknown, counted)` : '';
        findings.push(regression(METRIC, `${verdict.gatedNames.length} pending in-range update(s) past the ${cooldownDays}-day cooldown: ${listed}${unknown}. Run npm update, check, and commit the lockfile, or add a justified hold to the config.`, blocking));
    }
    else {
        const cooling = verdict.cooling.length > 0 ? ` (${verdict.cooling.length} within the cooldown)` : '';
        findings.push(pass(METRIC, `No pending in-range update past the cooldown${cooling}`));
    }
    if (verdict.staleHold.length > 0) {
        findings.push(advise(METRIC, `Stale hold entries with nothing pending, remove them: ${verdict.staleHold.join(', ')}`));
    }
    return {
        metric: METRIC,
        current: `${verdict.gatedNames.length} pending (${verdict.cooling.length} cooling, ${verdict.activeHold.length} held)`,
        baseline: '0',
        findings,
    };
}
//# sourceMappingURL=deps.js.map