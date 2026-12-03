import { z } from 'zod';
import type { Exec } from '../exec.js';
import { type MetricResult } from '../findings.js';
/**
 * Is this changed file one a test could have executed? Decided here, not by the caller's
 * git pathspec, so a README never counts as untested code. `exclude` adds repo-specific
 * path prefixes.
 */
export declare function isCoverable(file: string, exclude?: readonly string[]): boolean;
/**
 * The lines a diff added or changed, per file, from the text of `git diff --unified=0`.
 * Test files are dropped. Without `--unified=0` the context lines would count as touched.
 */
export declare function parseChangedLines(diffText: string | null | undefined): Map<string, Set<number>>;
declare const fileReportSchema: z.ZodObject<{
    statementMap: z.ZodRecord<z.ZodString, z.ZodObject<{
        start: z.ZodObject<{
            line: z.ZodNumber;
        }, z.core.$loose>;
    }, z.core.$loose>>;
    s: z.ZodRecord<z.ZodString, z.ZodNumber>;
}, z.core.$loose>;
export type FileCoverage = z.infer<typeof fileReportSchema>;
/**
 * How many times each line of one file ran. istanbul counts statements and each starts
 * on a line; two statements on one line collapse into it.
 */
export declare function hitsByLine(fileReport: FileCoverage): Map<number, number>;
export interface DiffCoverage {
    percentage: number;
    touched: number;
    executed: number;
    /** `file:line`, the first 20. */
    uncovered: string[];
    /** Coverable files the report has never heard of: no test ran them at all. */
    unreported: string[];
}
/**
 * The verdict for one diff against one report (keys repo-relative, forward slashes).
 * Null when the diff touched no coverable statement, the only case with no opinion. A
 * coverable file missing from the report counts as fully uncovered, not skipped: skipping
 * it is how a brand-new untested file passes the floor.
 */
export declare function evaluateChangedLines(changed: Map<string, Set<number>>, report: Map<string, FileCoverage>, exclude?: readonly string[]): DiffCoverage | null;
/**
 * Diff coverage, or the reason there is no number. The reasons are not interchangeable:
 * `no-base` (no merge base; on CI, a shallow clone) and `no-report` (the per-statement
 * report is missing) block, and only `nothing` (no coverable line touched) passes.
 */
export type DiffCoverageResult = {
    status: 'no-base';
    tried: readonly string[];
} | {
    status: 'no-report';
    reportPath: string;
} | {
    status: 'nothing';
} | ({
    status: 'measured';
} & DiffCoverage);
export interface DiffCoverageTarget {
    floor: number;
    base: readonly string[];
    reportPath: string;
    exclude: readonly string[];
}
/** The first of `refs` that has a merge base with HEAD. Arguments, never a shell string. */
export declare function findMergeBase(exec: Exec, root: string, refs: readonly string[]): string | null;
/**
 * Measures the lines this branch touched against `coverage-final.json`.
 *
 * Diffs the merge base against the WORKING TREE (two-dot, no `HEAD`), so work written but
 * not committed is judged too: the three-dot form reads an empty diff before the commit
 * and passes. On a CI runner the tree is clean and the two agree.
 */
export declare function measureDiffCoverage(exec: Exec, root: string, target: DiffCoverageTarget): DiffCoverageResult;
/** A fixed floor on the touched lines, not a ratchet: a ratchet would punish the branch after a well-tested one. */
export declare function evaluateDiffCoverage(result: DiffCoverageResult, floor: number): MetricResult;
export {};
