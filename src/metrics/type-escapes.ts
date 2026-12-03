import type { TypeEscapesBaseline } from '../baseline.js';
import type { Exec } from '../exec.js';
import { block, pass, type Finding, type MetricResult } from '../findings.js';
import { listSourceFiles, readSource } from '../source-files.js';

const METRIC = 'Type escapes';

/*
 * The ways past the type checker: `any` in its spellings, the double cast
 * `as unknown as`, and the suppression comments. Silencing the checker makes the
 * error go away and leaves the defect, so these are counted.
 *
 * Non-null assertions are not counted here: the lint rule
 * `no-non-null-assertion` already owns them, and one number with two homes drifts.
 * Text written ABOUT an escape (in a comment, string or regex) is not an escape;
 * see `splitSource`.
 */

/** Counts keyed by pattern name: the `CODE_ESCAPES` keys plus the suppression names. */
export type EscapeCounts = Record<string, number>;

export interface FileEscapes {
  counts: EscapeCounts;
  total: number;
  suppressions: number;
}

export interface EscapeReport extends FileEscapes {
  byFile: Record<string, number>;
}

/**
 * Whether a `/` here opens a regex literal rather than dividing.
 *
 * A regex may only start where a value may start, so the preceding token must be an
 * operator, a delimiter or a keyword operator. `<`, `>`, `}`, `)` and `]` count as
 * values so JSX survives (`<div />`). Reading a regex as division puts the scanner in
 * string state on a quote inside the pattern and loses code, which under-counts.
 */
function startsRegex(code: string): boolean {
  const trimmed = code.replace(/\s+$/, '');
  const prev = trimmed.slice(-1);
  if (!prev) return true;
  // `=>` first, because `>` is otherwise a value for JSX's sake.
  if (trimmed.endsWith('=>')) return true;
  if ('=(,:;!&|?+-*%^~[{'.includes(prev)) return true;
  return /\b(return|typeof|case|in|of|delete|void|yield|await|do|else)$/.test(trimmed);
}

/**
 * Splits source into code and comment bodies in one pass.
 *
 * Hand-rolled, because a regex eats the `//` in a URL. String and template contents are
 * dropped but their delimiters kept, so `x as"y"` cannot fuse into one token and a `/`
 * after a quote reads as division. Escapes are counted in the code half; suppression
 * directives are found in the comment half (see `directiveSuppressions`).
 */
export function splitSource(src: string | null | undefined): { code: string; comments: string[] } {
  const text = String(src ?? '');
  let code = '';
  let comment = '';
  const comments: string[] = [];
  let i = 0;
  let state = 'code';
  // Inside a regex, `/` between brackets is a literal, not the terminator.
  let inClass = false;
  // One brace-depth counter per open `${...}`, so an interpolation is scanned as the code
  // it is: `${ {a: 1}.a }` closes an inner brace before the interpolation ends.
  const interpolations: number[] = [];

  const endComment = (): void => {
    comments.push(comment);
    comment = '';
  };

  while (i < text.length) {
    const c = text[i] ?? '';
    const n = text[i + 1];

    if (state === 'code') {
      if (c === '/' && n === '/') { state = 'line'; i += 2; continue; }
      if (c === '/' && n === '*') { state = 'block'; i += 2; continue; }
      if (c === '/' && startsRegex(code)) { state = 'regex'; inClass = false; i += 1; code += '/'; continue; }
      const depth = interpolations.length - 1;
      if (c === '{' && depth >= 0) {
        interpolations[depth] = (interpolations[depth] ?? 0) + 1;
        code += c;
        i += 1;
        continue;
      }
      if (c === '}' && depth >= 0) {
        if (interpolations[depth] === 0) {
          interpolations.pop();
          state = '`';
        } else {
          interpolations[depth] = (interpolations[depth] ?? 1) - 1;
        }
        code += c;
        i += 1;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') { state = c; i += 1; code += c; continue; }
      code += c;
      i += 1;
      continue;
    }
    if (state === 'line') {
      if (c === '\n') { state = 'code'; code += '\n'; endComment(); } else comment += c;
      i += 1;
      continue;
    }
    if (state === 'block') {
      if (c === '*' && n === '/') { state = 'code'; i += 2; endComment(); } else { comment += c; i += 1; }
      continue;
    }
    if (state === 'regex') {
      if (c === '\\') { i += 2; continue; }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) { state = 'code'; code += '/'; }
      // An unterminated regex cannot outlive its line.
      else if (c === '\n') { state = 'code'; code += '\n'; }
      i += 1;
      continue;
    }
    // Inside a string or template literal. An interpolation re-enters code state.
    if (state === '`' && c === '$' && n === '{') {
      interpolations.push(0);
      state = 'code';
      code += '${';
      i += 2;
      continue;
    }
    if (c === '\\') { i += 2; continue; }
    if (c === state) { state = 'code'; code += c; i += 1; continue; }
    // A raw newline ends a quoted string (JavaScript allows none inside ' or "), so a
    // scanner mistake loses one line instead of the rest of the file. Templates may span
    // lines. The delimiter is appended before `state` is reassigned.
    if (c === '\n' && state !== '`') {
      code += state + c;
      state = 'code';
    }
    i += 1;
  }

  // A line comment that runs to EOF, or an unterminated block.
  if (comment) endComment();

  return { code, comments };
}

/** Just the code half of `splitSource`. */
export function stripCode(src: string | null | undefined): string {
  return splitSource(src).code;
}

/**
 * Escapes that are code, counted after comments, strings and regex bodies are removed.
 * Every key needs a sample in the tests, which fail on a key without one.
 */
export const CODE_ESCAPES: Readonly<Record<string, RegExp>> = {
  asAny: /\bas\s+any\b/g,
  asUnknownAs: /\bas\s+unknown\s+as\b/g,
  // The lookahead keeps `: any[]` from also counting as `anyArray`.
  explicitAny: /:\s*any\b(?!\s*\[\])/g,
  // The lookbehind keeps `as any[]` from also counting as `asAny`.
  anyArray: /(?<!\bas\s)\bany\[\]/g,
  // `Record<string, any>`, `Promise<any>`, `<any>x`. The closing delimiter is a
  // lookahead so `Map<any, any>` counts two, not one.
  genericAny: /[<,]\s*any\s*(?=[,>])/g,
  unionAny: /\|\s*any\b/g,
  // A type parameter defaulting to `any` unchecks every un-parameterised use.
  defaultAny: /=\s*any\b/g,
  extendsAny: /\bextends\s+any\b/g,
  satisfiesAny: /\bsatisfies\s+any\b/g,
  functionType: /:\s*Function\b/g,
  // `object` only in a type position: `? null : object.body` is a ternary, not a type.
  // `{}` is deliberately absent: without a parser it cannot be told from an empty
  // object value, and a check that cries wolf gets deleted.
  objectType: /:\s*object\s*(?=[)\],;=>|&{]|$)/gm,
};

/**
 * A suppression directive, anchored to the START of a comment line, so prose that
 * mentions `@ts-ignore` mid-sentence is not counted. `eslint-disable` also matches the
 * `-next-line` and `-line` forms. The inline config form (`eslint <rule>: "off"`) switches
 * a rule off just the same, so it counts too; it needs a severity or an options array.
 */
const DIRECTIVE =
  /^(@ts-ignore|@ts-nocheck|@ts-expect-error|eslint-disable|eslint\s+[@\w][\w@/-]*\s*:\s*(?:["']?(?:off|warn|error|[0-2])\b|\[))/;

const DIRECTIVE_NAMES: Readonly<Record<string, string>> = {
  '@ts-ignore': 'tsIgnore',
  '@ts-nocheck': 'tsNocheck',
  '@ts-expect-error': 'tsExpectError',
  'eslint-disable': 'eslintDisable',
};

/** The inline config form has no fixed spelling, so every variant reports under one name. */
const CONFIG_COMMENT = 'eslintConfigComment';

/**
 * Counts the suppression directives in comment bodies. Each line is stripped of the
 * leading `*` block comments carry, since a directive inside a JSDoc block still counts.
 */
export function directiveSuppressions(comments: readonly string[]): EscapeCounts {
  const counts: EscapeCounts = {};
  for (const body of comments) {
    for (const raw of String(body).split('\n')) {
      const line = raw.replace(/^[\s*]+/, '');
      const hit = DIRECTIVE.exec(line);
      if (!hit) continue;
      const name = DIRECTIVE_NAMES[hit[1] ?? ''] ?? CONFIG_COMMENT;
      counts[name] = (counts[name] ?? 0) + 1;
    }
  }
  return counts;
}

/** Every escape in one file's source; `suppressions` is the subtotal that is a directive. */
export function countInSource(source: string | null | undefined): FileEscapes {
  const { code, comments } = splitSource(source);
  const counts: EscapeCounts = {};
  let total = 0;
  let suppressions = 0;

  for (const [name, re] of Object.entries(CODE_ESCAPES)) {
    const n = (code.match(re) ?? []).length;
    if (!n) continue;
    counts[name] = n;
    total += n;
  }
  for (const [name, n] of Object.entries(directiveSuppressions(comments))) {
    counts[name] = n;
    total += n;
    suppressions += n;
  }

  return { counts, total, suppressions };
}

/** Sums per-file counts into one report; clean files are left out of `byFile`. */
export function countEscapes(entries: Iterable<readonly [string, string]>): EscapeReport {
  const counts: EscapeCounts = {};
  const byFile: Record<string, number> = {};
  let total = 0;
  let suppressions = 0;

  for (const [file, source] of entries) {
    const result = countInSource(source);
    if (!result.total) continue;
    byFile[file] = result.total;
    total += result.total;
    suppressions += result.suppressions;
    for (const [name, n] of Object.entries(result.counts)) {
      counts[name] = (counts[name] ?? 0) + n;
    }
  }

  return { counts, total, suppressions, byFile };
}

/** Which patterns grew against the baseline, named, e.g. `asAny 1→3`. */
export function grewAgainst(counts: EscapeCounts, baselineCounts: EscapeCounts | undefined): string[] {
  return Object.entries(counts)
    .filter(([name, n]) => n > (baselineCounts?.[name] ?? 0))
    .map(([name, n]) => `${name} ${baselineCounts?.[name] ?? 0}→${n}`);
}

export interface TypeEscapesTarget {
  paths: readonly string[];
  extensions: readonly string[];
}

/**
 * Counts escapes in every file under the paths, tests and scripts included: that is
 * where casts accumulate, and a ratchet over files without the problem reads zero.
 */
export function measureTypeEscapes(exec: Exec, root: string, target: TypeEscapesTarget): EscapeReport {
  const entries: Array<[string, string]> = [];
  for (const file of listSourceFiles(exec, root, target.paths, target.extensions)) {
    const source = readSource(root, file);
    if (source !== null) entries.push([file, source]);
  }
  return countEscapes(entries);
}

/** The part of a report the baseline freezes. */
export function escapeBaselineEntry(report: EscapeReport): TypeEscapesBaseline {
  return { total: report.total, suppressions: report.suppressions, counts: report.counts };
}

/**
 * A ceiling on suppressions and a ratchet on the rest.
 *
 * A cast is a backlog that comes down over time. A suppression comment is a decision to
 * stop being checked, so it may not rise above what the baseline froze, and the ratchet
 * is per pattern as well as on the total so one kind cannot be traded for another. A missing
 * baseline blocks, since the metric is opt-in and turning it on comes with freezing it.
 */
export function evaluateTypeEscapes(current: EscapeReport, baseline: TypeEscapesBaseline | undefined): MetricResult {
  const row = {
    metric: METRIC,
    current: `${current.total} (${current.suppressions} suppressions)`,
    baseline: baseline ? `${baseline.total} (${baseline.suppressions} suppressions)` : 'none',
  };
  if (!baseline) {
    return { ...row, findings: [block(METRIC, 'No type-escape baseline: run with --update-baseline and commit it.')] };
  }
  const findings: Finding[] = [];
  if (current.suppressions > baseline.suppressions) {
    findings.push(
      block(
        METRIC,
        `Suppression comments: ${current.suppressions}, ceiling ${baseline.suppressions}. A @ts-ignore or an ` +
          'eslint-disable is a decision to stop being checked, not a backlog item. Fix the type, or narrow the ' +
          'disable to one line and say why in the comment.',
      ),
    );
  }
  const grew = grewAgainst(current.counts, baseline.counts);
  if (current.total > baseline.total || grew.length > 0) {
    const detail = grew.length > 0 ? ` (${grew.join(', ')})` : '';
    findings.push(
      block(
        METRIC,
        `Type escapes: ${current.total} vs baseline ${baseline.total}${detail}. The way past a type you cannot ` +
          'express is `unknown` plus narrowing at the boundary; if the type does not exist yet, write it.',
      ),
    );
    const worst = Object.entries(current.byFile).sort((a, b) => b[1] - a[1]).slice(0, 10);
    for (const [file, n] of worst) findings.push(block(METRIC, `  ${n} in ${file}`));
  }
  if (findings.length === 0) {
    findings.push(
      pass(METRIC, `Type escapes ${current.total} <= baseline ${baseline.total}, suppressions ${current.suppressions} <= ${baseline.suppressions}`),
    );
  }
  return { ...row, findings };
}
