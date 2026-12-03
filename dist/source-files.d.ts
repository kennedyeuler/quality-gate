import type { Exec } from './exec.js';
/** Test and spec files, by name. */
export declare const TEST_FILE: RegExp;
/** Production code: not a test file and not under a test or migrations folder. */
export declare function isProductionFile(file: string): boolean;
/**
 * Every file under `paths` with one of `extensions`, tracked or not yet added.
 *
 * Untracked files are included on purpose: a new file nobody has run `git add` on yet
 * must be counted on the machine that is about to open the pull request, or a fresh
 * `as any` passes locally. `--exclude-standard` keeps ignored files (build output,
 * dependencies) out. Paths come back with forward slashes, relative to `root`.
 */
export declare function listSourceFiles(exec: Exec, root: string, paths: readonly string[], extensions: readonly string[]): string[];
/**
 * The file's text, or null when it is gone from the working tree.
 *
 * `git ls-files --cached` still lists a file deleted but not yet committed. That file has
 * nothing left to measure, so it is skipped; any other read error is thrown.
 */
export declare function readSource(root: string, file: string): string | null;
