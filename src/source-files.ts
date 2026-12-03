import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Exec } from './exec.js';

/** Directory names never scanned, wherever they sit in a path. */
const SKIPPED_SEGMENTS = new Set(['node_modules', 'dist', 'coverage', 'public', 'migrations']);

/** Test and spec files, by name. */
export const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

/** Folders that hold tests, fixtures or migrations rather than production code. */
const NON_PRODUCTION_DIR = /(^|\/)(test|tests|__tests__|migrations)\//;

/** Production code: not a test file and not under a test or migrations folder. */
export function isProductionFile(file: string): boolean {
  return !TEST_FILE.test(file) && !NON_PRODUCTION_DIR.test(file);
}

/**
 * Every file under `paths` with one of `extensions`, tracked or not yet added.
 *
 * Untracked files are included on purpose: a new file nobody has run `git add` on yet
 * must be counted on the machine that is about to open the pull request, or a fresh
 * `as any` passes locally. `--exclude-standard` keeps ignored files (build output,
 * dependencies) out. Paths come back with forward slashes, relative to `root`.
 */
export function listSourceFiles(exec: Exec, root: string, paths: readonly string[], extensions: readonly string[]): string[] {
  const run = exec('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths], {
    cwd: root,
    timeoutMs: 60_000,
  });
  if (run.error || run.status !== 0) {
    throw new Error(`git ls-files failed: ${run.error ?? run.stderr.slice(0, 500)}`);
  }
  const files = new Set<string>();
  for (const file of run.stdout.split('\0')) {
    if (!file || !extensions.some((ext) => file.endsWith(ext))) continue;
    if (file.split('/').some((segment) => SKIPPED_SEGMENTS.has(segment))) continue;
    files.add(file);
  }
  return [...files].sort();
}

/**
 * The file's text, or null when it is gone from the working tree.
 *
 * `git ls-files --cached` still lists a file deleted but not yet committed. That file has
 * nothing left to measure, so it is skipped; any other read error is thrown.
 */
export function readSource(root: string, file: string): string | null {
  try {
    return readFileSync(path.join(root, file), 'utf8');
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null;
    throw err;
  }
}
