import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { z } from 'zod';

/** What one external command returned. `status` is null when it never exited normally. */
export interface ExecResult {
  status: number | null;
  stdout: string;
  stderr: string;
  /** Set when the process could not start or was killed (timeout, missing binary). */
  error?: string;
}

/** Options every external call takes. A timeout is mandatory: an unbounded call can hang a CI run. */
export interface ExecOptions {
  cwd: string;
  timeoutMs: number;
}

/**
 * Runs one external command. Injected everywhere instead of called directly, so every
 * metric can be tested with a fake that returns canned output.
 */
export type Exec = (command: string, args: readonly string[], options: ExecOptions) => ExecResult;

/**
 * The real runner: `spawnSync` with an argument array and no shell, so nothing in an
 * argument is ever interpreted by `cmd.exe` or `sh`. That is a bug an earlier gate hit
 * on Windows (single quotes are not quotes in `cmd.exe`, git matched nothing,
 * and the baseline lost its grandfathered files).
 */
export const realExec: Exec = (command, args, options) => {
  const run = spawnSync(command, [...args], {
    cwd: options.cwd,
    encoding: 'utf8',
    timeout: options.timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  const result: ExecResult = {
    status: run.status,
    stdout: run.stdout ?? '',
    stderr: run.stderr ?? '',
  };
  if (run.error) result.error = run.error.message;
  else if (run.signal) result.error = `killed by ${run.signal}`;
  return result;
};

const binField = z.union([z.string(), z.record(z.string(), z.string())]);
const packageJsonWithBin = z.object({ bin: binField.optional() });

/**
 * Finds the JavaScript entry of a package's CLI as installed in the consuming repo.
 *
 * Resolved from `root` (the repo being measured), never from this package: eslint and
 * jscpd must be the versions and configs the repo itself pins. Run with `node <entry>`,
 * which avoids `npx` (a miss falls back to downloading a same-named package from the
 * public registry and running it) and the `.cmd` shims Windows cannot spawn without a
 * shell. Returns null when the package is not installed there.
 */
export function resolvePackageBin(root: string, pkg: string, binName: string = pkg): string | null {
  const manifestPath = findManifest(root, pkg);
  if (manifestPath === null) return null;
  const manifest = packageJsonWithBin.parse(JSON.parse(readFileSync(manifestPath, 'utf8')));
  const bin = manifest.bin;
  if (bin === undefined) return null;
  const relative = typeof bin === 'string' ? bin : bin[binName];
  if (relative === undefined) return null;
  return path.join(path.dirname(manifestPath), relative);
}

/**
 * The `package.json` of `pkg` as Node would find it from `root`: the first
 * `node_modules/<pkg>/package.json` up the directory tree, so hoisted installs work.
 *
 * It reads the file from disk instead of `require.resolve('<pkg>/package.json')`,
 * because a package whose `exports` map leaves out `./package.json` (jscpd 4.3 does)
 * makes that call throw ERR_PACKAGE_PATH_NOT_EXPORTED, which read as "not installed".
 */
function findManifest(root: string, pkg: string): string | null {
  const require = createRequire(path.join(root, 'package.json'));
  for (const dir of require.resolve.paths(pkg) ?? []) {
    const candidate = path.join(dir, pkg, 'package.json');
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * How to invoke npm: `node <npm-cli.js>` when this process was started by an npm
 * script (npm exports `npm_execpath`), which needs no shell anywhere. Outside npm, plain
 * `npm` on POSIX. On Windows outside npm there is no shell-free way to reach `npm.cmd`,
 * so the caller gets null and treats the npm-based checks as skipped.
 *
 * Only npm's own entry is accepted. pnpm and yarn also set `npm_execpath`, to their own
 * CLI, and running `pnpm outdated --json` would be read with npm's output shape.
 */
export function npmInvocation(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
): { command: string; prefix: readonly string[] } | null {
  const execPath = env['npm_execpath'];
  if (execPath && /(^|[\\/])npm-cli\.js$/.test(execPath)) return { command: process.execPath, prefix: [execPath] };
  if (platform === 'win32') return null;
  return { command: 'npm', prefix: [] };
}
