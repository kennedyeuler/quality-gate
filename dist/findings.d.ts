/**
 * How every check reports. Three levels, and only one of them touches the exit code:
 *
 * - `pass`: measured, and no worse than the baseline.
 * - `blocking`: a regression or a measurement that could not be made. Fails the run.
 * - `advisory`: printed in its own block at the end and in the run page summary, never
 *   in the exit code, because a warning that scrolls past mid-log gets ignored within
 *   weeks.
 */
export type Level = 'pass' | 'blocking' | 'advisory';
export interface Finding {
    metric: string;
    level: Level;
    message: string;
}
/** One metric's row in the summary table, plus what it found. */
export interface MetricResult {
    metric: string;
    current: string;
    baseline: string;
    findings: Finding[];
}
/** Shorthand constructors, so a check reads as its decision and not as object literals. */
export declare const pass: (metric: string, message: string) => Finding;
export declare const block: (metric: string, message: string) => Finding;
export declare const advise: (metric: string, message: string) => Finding;
/** `block` or `advise`, for checks whose weight is a setting (file size, deps in a mode). */
export declare function regression(metric: string, message: string, blocking: boolean): Finding;
/** Every finding across all metrics, in the order the metrics ran. */
export declare function allFindings(results: readonly MetricResult[]): Finding[];
/** The process exit code: 1 when anything blocks, 0 otherwise. Advisory never counts. */
export declare function exitCodeFor(results: readonly MetricResult[]): 0 | 1;
/**
 * The row for a metric whose measurement threw. A tool that cannot run is a blocking
 * finding, never a pass: reading a missing jscpd report as 0% duplication is a gate that
 * passes having measured nothing.
 */
export declare function unmeasured(metric: string, error: unknown): MetricResult;
