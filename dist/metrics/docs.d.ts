import type { DocsBaseline } from '../baseline.js';
import type { Exec } from '../exec.js';
import { type MetricResult } from '../findings.js';
/**
 * The default size limit for a doc comment, in text lines. Measured over 2,333 comments
 * in four codebases: median 4, p75 7, p90 10. Eight fits purpose, invariant, error path
 * and why; anything longer is a design note.
 */
export declare const DOC_COMMENT_MAX_LINES = 8;
/** Exported functions in one file with nothing above them, as `file:line name`. */
export declare function undocumentedInFile(source: string | null | undefined, file: string): string[];
/** Functions whose doc comment runs past `max` text lines, as `file:line name (N lines)`. */
export declare function oversizedDocsInFile(source: string | null | undefined, file: string, max?: number): string[];
export interface DocsTarget {
    paths: readonly string[];
    extensions: readonly string[];
    maxLines: number;
    size: {
        enabled: boolean;
        paths: readonly string[];
        extensions: readonly string[];
    };
}
export interface DocsMeasurement {
    undocumented: string[];
    /** Null when the size check is off. */
    oversized: string[] | null;
}
/** Undocumented exports, and doc comments over the size limit when that check is on. */
export declare function measureDocs(exec: Exec, root: string, target: DocsTarget): DocsMeasurement;
/** The part of a measurement the baseline freezes. */
export declare function docsBaselineEntry(current: DocsMeasurement, maxLines: number): DocsBaseline;
/**
 * Two ratchets: undocumented exports and oversized doc comments may only shrink. A missing
 * baseline blocks: the metric is opt-in, so turning it on comes with freezing it, and reading
 * "nothing recorded" as zero would switch the check off.
 */
export declare function evaluateDocs(current: DocsMeasurement, maxLines: number, baseline: DocsBaseline | undefined): MetricResult;
