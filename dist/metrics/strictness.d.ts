import { z } from 'zod';
import type { Exec } from '../exec.js';
import { type MetricResult } from '../findings.js';
/** The checks `strict: true` turns on, so a config cannot switch one back off underneath. */
export declare const STRICT_FAMILY: readonly ["noImplicitAny", "strictNullChecks", "strictFunctionTypes", "strictBindCallApply", "strictPropertyInitialization", "noImplicitThis", "useUnknownInCatchVariables", "alwaysStrict"];
/**
 * Flags outside `strict` that hide errors just as well. `skipLibCheck` is deliberately
 * absent: it only silences other people's `.d.ts` files, which mixed lib setups need.
 */
export declare const CHECK_SUPPRESSORS: readonly ["ignoreDeprecations"];
declare const tsconfigSchema: z.ZodObject<{
    compilerOptions: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    include: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$loose>;
export type TsConfig = z.infer<typeof tsconfigSchema>;
/**
 * Evaluates one tsconfig on its own, without following `extends`. Sound because a child
 * may not set any of these to a permissive value, and some config must set strict on.
 */
export declare function evaluateConfig(name: string, config: TsConfig): string[];
/**
 * The scanned dirs no config's `include` reaches. Matched by leading path segment, not
 * real glob semantics: a wrong answer here is a named directory someone then checks.
 */
export declare function uncoveredDirs(dirs: readonly string[], configs: ReadonlyArray<readonly [string, TsConfig]>): string[];
export interface StrictnessResult {
    problems: string[];
    strictOn: boolean;
    /** Dirs outside every program by design, each with its written reason. */
    unchecked: string[];
    count: number;
}
/**
 * Evaluates every tsconfig together. `strictOn` requires some config to assert
 * `strict: true`: a set that merely never says `false` does not pass by silence. A dir no
 * program includes is unchecked code, allowed only when `uncheckedByDesign` names it with
 * a reason.
 */
export declare function evaluateStrictness(configs: ReadonlyArray<readonly [string, TsConfig]>, dirs: readonly string[], uncheckedByDesign: Readonly<Record<string, string>>): StrictnessResult;
/**
 * Parses tsconfig's JSON-with-comments: drops `//` and block comments outside strings,
 * then trailing commas. Throws on anything still invalid, since a config this cannot read
 * is one whose strictness it cannot vouch for.
 */
export declare function parseJsonc(text: string): unknown;
export interface StrictnessTarget {
    dirs: readonly string[];
    uncheckedByDesign: Readonly<Record<string, string>>;
}
/**
 * Every tsconfig in the repo, parsed and evaluated. Listed with git (tracked plus new),
 * so dependencies and dot-folders such as stale worktree copies are not this repo's
 * source. An unreadable config is a problem, never a skip.
 */
export declare function measureStrictness(exec: Exec, root: string, target: StrictnessTarget): StrictnessResult;
/** Each problem blocks; dirs unchecked by design are printed with their reason. */
export declare function evaluateStrictnessMetric(result: StrictnessResult): MetricResult;
export {};
