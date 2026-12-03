import type { TypeEscapesBaseline } from '../baseline.js';
import type { Exec } from '../exec.js';
import { type MetricResult } from '../findings.js';
/** Counts keyed by pattern name: the `CODE_ESCAPES` keys plus the suppression names. */
export type EscapeCounts = Record<string, number>;
export interface FileEscapes {
    counts: EscapeCounts;
    total: number;
    suppressions: number;
}
export interface EscapeReport extends FileEscapes {
    byFile: Record<string, number>;
}
/**
 * Splits source into code and comment bodies in one pass.
 *
 * Hand-rolled, because a regex eats the `//` in a URL. String and template contents are
 * dropped but their delimiters kept, so `x as"y"` cannot fuse into one token and a `/`
 * after a quote reads as division. Escapes are counted in the code half; suppression
 * directives are found in the comment half (see `directiveSuppressions`).
 */
export declare function splitSource(src: string | null | undefined): {
    code: string;
    comments: string[];
};
/** Just the code half of `splitSource`. */
export declare function stripCode(src: string | null | undefined): string;
/**
 * Escapes that are code, counted after comments, strings and regex bodies are removed.
 * Every key needs a sample in the tests, which fail on a key without one.
 */
export declare const CODE_ESCAPES: Readonly<Record<string, RegExp>>;
/**
 * Counts the suppression directives in comment bodies. Each line is stripped of the
 * leading `*` block comments carry, since a directive inside a JSDoc block still counts.
 */
export declare function directiveSuppressions(comments: readonly string[]): EscapeCounts;
/** Every escape in one file's source; `suppressions` is the subtotal that is a directive. */
export declare function countInSource(source: string | null | undefined): FileEscapes;
/** Sums per-file counts into one report; clean files are left out of `byFile`. */
export declare function countEscapes(entries: Iterable<readonly [string, string]>): EscapeReport;
/** Which patterns grew against the baseline, named, e.g. `asAny 1→3`. */
export declare function grewAgainst(counts: EscapeCounts, baselineCounts: EscapeCounts | undefined): string[];
export interface TypeEscapesTarget {
    paths: readonly string[];
    extensions: readonly string[];
}
/**
 * Counts escapes in every file under the paths, tests and scripts included: that is
 * where casts accumulate, and a ratchet over files without the problem reads zero.
 */
export declare function measureTypeEscapes(exec: Exec, root: string, target: TypeEscapesTarget): EscapeReport;
/** The part of a report the baseline freezes. */
export declare function escapeBaselineEntry(report: EscapeReport): TypeEscapesBaseline;
/**
 * A ceiling on suppressions and a ratchet on the rest.
 *
 * A cast is a backlog that comes down over time. A suppression comment is a decision to
 * stop being checked, so it may not rise above what the baseline froze, and the ratchet
 * is per pattern as well as on the total so one kind cannot be traded for another. A missing
 * baseline blocks, since the metric is opt-in and turning it on comes with freezing it.
 */
export declare function evaluateTypeEscapes(current: EscapeReport, baseline: TypeEscapesBaseline | undefined): MetricResult;
