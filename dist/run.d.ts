import { type Baseline } from './baseline.js';
import { type ResolvedConfig } from './config.js';
import type { Exec } from './exec.js';
import { type MetricResult } from './findings.js';
/** Where the summary is written for the CI step that comments it on the pull request. */
export declare const SUMMARY_FILE: string;
export interface RunInput {
    root: string;
    argv: readonly string[];
    env: Record<string, string | undefined>;
    exec: Exec;
    now: Date;
    log: (line: string) => void;
}
export interface RunOutput {
    exitCode: 0 | 1;
}
/**
 * Every enabled check, in the order a person would fix them: the cheap deterministic
 * ones first, the npm network calls last.
 */
export declare function check(input: RunInput, config: ResolvedConfig, baseline: Baseline, scheduled: boolean): MetricResult[];
/**
 * Measures the ratcheted metrics and freezes them. Unlike a check, a measurement that
 * fails here throws: freezing "could not measure" as a number would hand every later run
 * a fake baseline.
 */
export declare function freeze(input: RunInput, config: ResolvedConfig, previous: Baseline | null): Baseline;
/**
 * The whole gate: parse flags, load config and baseline, then either freeze a new
 * baseline or check against the current one, write the summary and return the exit code.
 * Takes its world as input (root, env, exec, clock, logger) so it runs in tests unchanged.
 */
export declare function run(input: RunInput): RunOutput;
