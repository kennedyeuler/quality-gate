/** Shorthand constructors, so a check reads as its decision and not as object literals. */
export const pass = (metric, message) => ({ metric, level: 'pass', message });
export const block = (metric, message) => ({ metric, level: 'blocking', message });
export const advise = (metric, message) => ({ metric, level: 'advisory', message });
/** `block` or `advise`, for checks whose weight is a setting (file size, deps in a mode). */
export function regression(metric, message, blocking) {
    return blocking ? block(metric, message) : advise(metric, message);
}
/** Every finding across all metrics, in the order the metrics ran. */
export function allFindings(results) {
    return results.flatMap((r) => r.findings);
}
/** The process exit code: 1 when anything blocks, 0 otherwise. Advisory never counts. */
export function exitCodeFor(results) {
    return allFindings(results).some((f) => f.level === 'blocking') ? 1 : 0;
}
/**
 * The row for a metric whose measurement threw. A tool that cannot run is a blocking
 * finding, never a pass: reading a missing jscpd report as 0% duplication is a gate that
 * passes having measured nothing.
 */
export function unmeasured(metric, error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
        metric,
        current: 'could not measure',
        baseline: '-',
        findings: [block(metric, `${metric} could not be measured: ${reason}`)],
    };
}
//# sourceMappingURL=findings.js.map