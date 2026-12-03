import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Exec } from '../exec.js';
import { block, pass, type Finding, type MetricResult } from '../findings.js';
import { readSource } from '../source-files.js';

const METRIC = 'TS strictness';

/*
 * Whether the compiler is still being asked to check. Every other metric counts
 * something that has to be written; `"strict": false` needs no spelling and turns off
 * `noImplicitAny` for the whole tree while the lint rule truthfully reports zero
 * explicit `any`. So this is a hard check, not a ratchet: strict is on, or the run fails.
 */

/** The checks `strict: true` turns on, so a config cannot switch one back off underneath. */
export const STRICT_FAMILY = [
  'noImplicitAny',
  'strictNullChecks',
  'strictFunctionTypes',
  'strictBindCallApply',
  'strictPropertyInitialization',
  'noImplicitThis',
  'useUnknownInCatchVariables',
  'alwaysStrict',
] as const;

/**
 * Flags outside `strict` that hide errors just as well. `skipLibCheck` is deliberately
 * absent: it only silences other people's `.d.ts` files, which mixed lib setups need.
 */
export const CHECK_SUPPRESSORS = ['ignoreDeprecations'] as const;

const tsconfigSchema = z.looseObject({
  compilerOptions: z.record(z.string(), z.unknown()).optional(),
  include: z.array(z.string()).optional(),
});
export type TsConfig = z.infer<typeof tsconfigSchema>;

/**
 * Evaluates one tsconfig on its own, without following `extends`. Sound because a child
 * may not set any of these to a permissive value, and some config must set strict on.
 */
export function evaluateConfig(name: string, config: TsConfig): string[] {
  const opts = config.compilerOptions ?? {};
  const problems: string[] = [];
  if (opts['strict'] === false) problems.push(`${name}: "strict": false, so the compiler is not checking this program`);
  for (const flag of STRICT_FAMILY) {
    if (opts[flag] === false) problems.push(`${name}: "${flag}": false, switched off underneath \`strict\``);
  }
  for (const flag of CHECK_SUPPRESSORS) {
    if (opts[flag] === true || typeof opts[flag] === 'string') problems.push(`${name}: "${flag}" is set; it suppresses errors rather than fixing them`);
  }
  return problems;
}

/**
 * The scanned dirs no config's `include` reaches. Matched by leading path segment, not
 * real glob semantics: a wrong answer here is a named directory someone then checks.
 */
export function uncoveredDirs(dirs: readonly string[], configs: ReadonlyArray<readonly [string, TsConfig]>): string[] {
  const covered = new Set<string>();
  for (const [, config] of configs) {
    for (const pattern of config.include ?? []) {
      const head = pattern.split('/')[0];
      if (head && head !== '**') covered.add(head);
    }
  }
  return dirs.filter((d) => !covered.has(d.split('/')[0] ?? d));
}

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
export function evaluateStrictness(
  configs: ReadonlyArray<readonly [string, TsConfig]>,
  dirs: readonly string[],
  uncheckedByDesign: Readonly<Record<string, string>>,
): StrictnessResult {
  const problems: string[] = [];
  let strictOn = false;
  for (const [name, config] of configs) {
    problems.push(...evaluateConfig(name, config));
    if (config.compilerOptions?.['strict'] === true) strictOn = true;
  }
  if (configs.length === 0) problems.push('no tsconfig found; this check cannot pass by finding nothing');
  else if (!strictOn) problems.push('no tsconfig sets "strict": true; the absence of `false` is not the same as on');

  const unchecked: string[] = [];
  for (const dir of uncoveredDirs(dirs, configs)) {
    const reason = uncheckedByDesign[dir.split('/')[0] ?? dir] ?? uncheckedByDesign[dir];
    if (reason) unchecked.push(`${dir} (${reason})`);
    else problems.push(`${dir}/ is in no tsconfig \`include\`, so it is not type-checked at all`);
  }
  return { problems, strictOn, unchecked, count: configs.length };
}

/**
 * Parses tsconfig's JSON-with-comments: drops `//` and block comments outside strings,
 * then trailing commas. Throws on anything still invalid, since a config this cannot read
 * is one whose strictness it cannot vouch for.
 */
export function parseJsonc(text: string): unknown {
  let out = '';
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const c = text[i] ?? '';
    const n = text[i + 1];
    if (inString) {
      out += c;
      if (c === '\\') { out += n ?? ''; i += 2; continue; }
      if (c === '"') inString = false;
      i += 1;
      continue;
    }
    if (c === '"') { inString = true; out += c; i += 1; continue; }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i += 1; continue; }
    if (c === '/' && n === '*') {
      const end = text.indexOf('*'.concat('/'), i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    out += c;
    i += 1;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

const TSCONFIG_NAME = /(^|\/)tsconfig(\.[^/]+)?\.json$/;
const SKIPPED = /(^|\/)(node_modules|dist|coverage|public)\/|(^|\/)\./;

export interface StrictnessTarget {
  dirs: readonly string[];
  uncheckedByDesign: Readonly<Record<string, string>>;
}

/**
 * Every tsconfig in the repo, parsed and evaluated. Listed with git (tracked plus new),
 * so dependencies and dot-folders such as stale worktree copies are not this repo's
 * source. An unreadable config is a problem, never a skip.
 */
export function measureStrictness(exec: Exec, root: string, target: StrictnessTarget): StrictnessResult {
  const run = exec('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, timeoutMs: 60_000 });
  if (run.error || run.status !== 0) throw new Error(`git ls-files failed: ${run.error ?? run.stderr.slice(0, 500)}`);
  const names = [...new Set(run.stdout.split('\0').filter((f) => TSCONFIG_NAME.test(f) && !SKIPPED.test(f)))].sort();

  const configs: Array<[string, TsConfig]> = [];
  const unreadable: string[] = [];
  for (const name of names) {
    const text = readSource(root, name);
    if (text === null) continue;
    try {
      configs.push([name, tsconfigSchema.parse(parseJsonc(text))]);
    } catch (err) {
      unreadable.push(`${name}: ${err instanceof Error ? err.message.split('\n')[0] : 'unparseable'}`);
    }
  }
  const dirs = target.dirs.filter((d) => existsSync(path.join(root, d)));
  const result = evaluateStrictness(configs, dirs, target.uncheckedByDesign);
  return { ...result, problems: [...unreadable, ...result.problems], count: names.length };
}

/** Each problem blocks; dirs unchecked by design are printed with their reason. */
export function evaluateStrictnessMetric(result: StrictnessResult): MetricResult {
  const row = { metric: METRIC, current: result.problems.length === 0 ? 'strict' : `${result.problems.length} problem(s)`, baseline: 'strict' };
  const findings: Finding[] =
    result.problems.length === 0
      ? [pass(METRIC, `TypeScript strictness: strict on across ${result.count} tsconfig(s)`)]
      : [
          block(METRIC, `TypeScript strictness: ${result.problems.length} problem(s) across ${result.count} tsconfig(s)`),
          ...result.problems.map((p) => block(METRIC, `  ${p}`)),
        ];
  for (const dir of result.unchecked) findings.push(pass(METRIC, `Not type-checked by design: ${dir}`));
  return { ...row, findings };
}
