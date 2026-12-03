import { z } from 'zod';
/** Where every repo keeps its frozen numbers. */
export declare const BASELINE_FILE: string;
declare const coverageSchema: z.ZodObject<{
    lines: z.ZodNumber;
    statements: z.ZodNumber;
    functions: z.ZodNumber;
    branches: z.ZodNumber;
}, z.core.$strip>;
declare const lintSchema: z.ZodObject<{
    errors: z.ZodNumber;
    warnings: z.ZodNumber;
    total: z.ZodNumber;
}, z.core.$strip>;
declare const duplicationSchema: z.ZodObject<{
    percentage: z.ZodNumber;
    clones: z.ZodNumber;
}, z.core.$strip>;
declare const fileSizeSchema: z.ZodObject<{
    limit: z.ZodNumber;
    grandfathered: z.ZodRecord<z.ZodString, z.ZodNumber>;
}, z.core.$strip>;
declare const docsSchema: z.ZodObject<{
    undocumented: z.ZodNumber;
    maxLines: z.ZodOptional<z.ZodNumber>;
    oversized: z.ZodOptional<z.ZodNumber>;
}, z.core.$strip>;
declare const typeEscapesSchema: z.ZodObject<{
    total: z.ZodNumber;
    suppressions: z.ZodNumber;
    counts: z.ZodRecord<z.ZodString, z.ZodNumber>;
}, z.core.$strip>;
/**
 * The baseline file. Loose on purpose: keys this package does not measure (`scanDirs`,
 * or anything a repo added) must survive a `--update-baseline` instead of being dropped.
 * `coverage` and `lint` may be null (a repo with no tests or no linter froze them that
 * way). `docs` and `typeEscapes` keep the shape the per-repo gates already wrote.
 */
export declare const baselineSchema: z.ZodObject<{
    generatedAt: z.ZodOptional<z.ZodString>;
    coverage: z.ZodOptional<z.ZodNullable<z.ZodObject<{
        lines: z.ZodNumber;
        statements: z.ZodNumber;
        functions: z.ZodNumber;
        branches: z.ZodNumber;
    }, z.core.$strip>>>;
    lint: z.ZodOptional<z.ZodNullable<z.ZodObject<{
        errors: z.ZodNumber;
        warnings: z.ZodNumber;
        total: z.ZodNumber;
    }, z.core.$strip>>>;
    duplication: z.ZodOptional<z.ZodObject<{
        percentage: z.ZodNumber;
        clones: z.ZodNumber;
    }, z.core.$strip>>;
    fileSize: z.ZodOptional<z.ZodObject<{
        limit: z.ZodNumber;
        grandfathered: z.ZodRecord<z.ZodString, z.ZodNumber>;
    }, z.core.$strip>>;
    docs: z.ZodOptional<z.ZodObject<{
        undocumented: z.ZodNumber;
        maxLines: z.ZodOptional<z.ZodNumber>;
        oversized: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strip>>;
    typeEscapes: z.ZodOptional<z.ZodObject<{
        total: z.ZodNumber;
        suppressions: z.ZodNumber;
        counts: z.ZodRecord<z.ZodString, z.ZodNumber>;
    }, z.core.$strip>>;
}, z.core.$loose>;
export type Baseline = z.infer<typeof baselineSchema>;
export type CoverageNumbers = z.infer<typeof coverageSchema>;
export type LintNumbers = z.infer<typeof lintSchema>;
export type DuplicationNumbers = z.infer<typeof duplicationSchema>;
export type FileSizeBaseline = z.infer<typeof fileSizeSchema>;
export type DocsBaseline = z.infer<typeof docsSchema>;
export type TypeEscapesBaseline = z.infer<typeof typeEscapesSchema>;
/** Reads `.quality/baseline.json`, or null when the repo has none yet. */
export declare function readBaseline(root: string): Baseline | null;
/**
 * Freezes freshly measured numbers on top of the previous baseline.
 *
 * Keys this package does not measure are carried over unchanged (see `baselineSchema`).
 * A metric that is turned off in the config keeps its old frozen value rather than
 * disappearing, so turning it back on later still has something to compare against.
 */
export declare function mergeBaseline(previous: Baseline | null, measured: Partial<Baseline>, now: Date): Baseline;
/** Writes the baseline with a trailing newline, creating `.quality/` if needed. */
export declare function writeBaseline(root: string, baseline: Baseline): void;
export {};
