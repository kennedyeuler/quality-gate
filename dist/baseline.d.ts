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
/**
 * The baseline file. Loose on purpose: some baselines carry
 * metrics this package does not measure yet (`docs`, `typeEscapes`, `scanDirs`), and
 * those keys must survive a `--update-baseline` instead of being dropped. `coverage` and
 * `lint` may be null (a repo with no tests or no linter froze them that way).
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
}, z.core.$loose>;
export type Baseline = z.infer<typeof baselineSchema>;
export type CoverageNumbers = z.infer<typeof coverageSchema>;
export type LintNumbers = z.infer<typeof lintSchema>;
export type DuplicationNumbers = z.infer<typeof duplicationSchema>;
export type FileSizeBaseline = z.infer<typeof fileSizeSchema>;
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
