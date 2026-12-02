import type { FileSizeBaseline } from '../baseline.js';
import type { Exec } from '../exec.js';
import { type MetricResult } from '../findings.js';
export interface FileSizeTarget {
    paths: readonly string[];
    extensions: readonly string[];
}
/** Test files, test folders and migrations are not production code and are never counted. */
export declare function isCounted(file: string, extensions: readonly string[]): boolean;
/**
 * Line count of every tracked production file under `paths`.
 *
 * `git ls-files` instead of a directory walk: only tracked files count, so build output
 * and generated files are excluded for free, and the call takes an argument array with no
 * shell, so it behaves the same on Windows. A line is what `split("\n")` yields.
 */
export declare function measureFileSizes(exec: Exec, root: string, target: FileSizeTarget): Record<string, number>;
/** The files over `limit`, which is what a baseline freezes as grandfathered. */
export declare function overLimit(counts: Record<string, number>, limit: number): Record<string, number>;
/**
 * No new file over the limit, and no grandfathered file may grow.
 *
 * Advisory by default (`blocking: false`): line count is a smell, not a defect, and a
 * blocking rule's first real hit tends to produce an exception instead of a split. A repo
 * that wants it blocking says so in its config.
 */
export declare function evaluateFileSize(counts: Record<string, number>, limit: number, blocking: boolean, baseline: FileSizeBaseline | undefined): MetricResult;
