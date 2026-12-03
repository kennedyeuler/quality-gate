import type { DocsBaseline } from '../baseline.js';
import type { Exec } from '../exec.js';
import { block, pass, type Finding, type MetricResult } from '../findings.js';
import { isProductionFile, listSourceFiles, readSource } from '../source-files.js';

const METRIC = 'Docs';

/** Written the long way so this file's own comments do not close early. */
const CLOSE = '*'.concat('/');

/**
 * An exported function, class or arrow-function const: the forms with a body worth
 * explaining. Re-exports, types, interfaces and plain constants are skipped, since a
 * comment demanded above `export const LIMIT = 4` would only say "the limit".
 */
const EXPORTED =
  /^export\s+(?:async\s+)?(?:function\s+(\w+)|class\s+(\w+)|const\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]*)?=>)/;

/**
 * Any function-like declaration, exported or not, at any indent. Wider than `EXPORTED` on
 * purpose: a size limit on exported functions only would move the essay onto the helper.
 */
const FUNCTION_LIKE =
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?\s*(\w+)|class\s+(\w+)|const\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]*)?=>)/;

/**
 * The default size limit for a doc comment, in text lines. Measured over 2,333 comments
 * in four codebases: median 4, p75 7, p90 10. Eight fits purpose, invariant, error path
 * and why; anything longer is a design note.
 */
export const DOC_COMMENT_MAX_LINES = 8;

/**
 * Is there a comment directly above this line? Walks back over blank lines and
 * decorators. A line ending a block comment, starting with `//`, or starting with `*`
 * counts. It cannot judge the sentence, only that somebody wrote one.
 */
function hasCommentAbove(lines: readonly string[], index: number): boolean {
  let i = index - 1;
  while (i >= 0 && ((lines[i] ?? '').trim() === '' || (lines[i] ?? '').trim().startsWith('@'))) i -= 1;
  if (i < 0) return false;
  const above = (lines[i] ?? '').trim();
  return above.endsWith(CLOSE) || above.startsWith('//') || above.startsWith('*');
}

/** Exported functions in one file with nothing above them, as `file:line name`. */
export function undocumentedInFile(source: string | null | undefined, file: string): string[] {
  const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n');
  const found: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = (lines[i] ?? '').match(EXPORTED);
    if (!m) continue;
    if (hasCommentAbove(lines, i)) continue;
    found.push(`${file}:${i + 1} ${m[1] ?? m[2] ?? m[3] ?? ''}`);
  }
  return found;
}

/**
 * The text lines of the doc block directly above `index`, or null when there is none.
 * Delimiters and the leading star are stripped and blank lines dropped, so a one-line
 * block counts as 1.
 */
function docTextAbove(lines: readonly string[], index: number): string[] | null {
  let end = index - 1;
  while (end >= 0 && ((lines[end] ?? '').trim() === '' || (lines[end] ?? '').trim().startsWith('@'))) end -= 1;
  if (end < 0 || !(lines[end] ?? '').trim().endsWith(CLOSE)) return null;

  let start = end;
  while (start >= 0 && !(lines[start] ?? '').includes('/**')) {
    // Walked off the block without finding its opener: not a doc comment.
    if (start !== end && !(lines[start] ?? '').trim().startsWith('*')) return null;
    start -= 1;
  }
  if (start < 0) return null;

  return lines
    .slice(start, end + 1)
    .map((l) => l.replace('/**', '').replace(CLOSE, '').trim().replace(/^\*\s?/, '').trim())
    .filter((l) => l !== '');
}

/** Functions whose doc comment runs past `max` text lines, as `file:line name (N lines)`. */
export function oversizedDocsInFile(source: string | null | undefined, file: string, max = DOC_COMMENT_MAX_LINES): string[] {
  const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n');
  const found: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = (lines[i] ?? '').match(FUNCTION_LIKE);
    if (!m) continue;
    const text = docTextAbove(lines, i);
    if (text && text.length > max) found.push(`${file}:${i + 1} ${m[1] ?? m[2] ?? m[3] ?? ''} (${text.length} lines)`);
  }
  return found;
}

export interface DocsTarget {
  paths: readonly string[];
  extensions: readonly string[];
  maxLines: number;
  size: { enabled: boolean; paths: readonly string[]; extensions: readonly string[] };
}

export interface DocsMeasurement {
  undocumented: string[];
  /** Null when the size check is off. */
  oversized: string[] | null;
}

/** Reads every production file in scope; tests and migrations describe themselves. */
function scan(exec: Exec, root: string, paths: readonly string[], extensions: readonly string[], each: (source: string, file: string) => string[]): string[] {
  const found: string[] = [];
  for (const file of listSourceFiles(exec, root, paths, extensions)) {
    if (!isProductionFile(file)) continue;
    const source = readSource(root, file);
    if (source !== null) found.push(...each(source, file));
  }
  return found;
}

/** Undocumented exports, and doc comments over the size limit when that check is on. */
export function measureDocs(exec: Exec, root: string, target: DocsTarget): DocsMeasurement {
  return {
    undocumented: scan(exec, root, target.paths, target.extensions, undocumentedInFile),
    oversized: target.size.enabled
      ? scan(exec, root, target.size.paths, target.size.extensions, (s, f) => oversizedDocsInFile(s, f, target.maxLines))
      : null,
  };
}

/** The part of a measurement the baseline freezes. */
export function docsBaselineEntry(current: DocsMeasurement, maxLines: number): DocsBaseline {
  return current.oversized === null
    ? { undocumented: current.undocumented.length }
    : { undocumented: current.undocumented.length, maxLines, oversized: current.oversized.length };
}

/**
 * Two ratchets: undocumented exports and oversized doc comments may only shrink. A missing
 * baseline blocks: the metric is opt-in, so turning it on comes with freezing it, and reading
 * "nothing recorded" as zero would switch the check off.
 */
export function evaluateDocs(current: DocsMeasurement, maxLines: number, baseline: DocsBaseline | undefined): MetricResult {
  const sizePart = (n: number | undefined): string => (n === undefined ? '' : `, ${n} over ${maxLines} lines`);
  const row = {
    metric: METRIC,
    current: `${current.undocumented.length} undocumented${sizePart(current.oversized?.length)}`,
    baseline: baseline ? `${baseline.undocumented} undocumented${sizePart(baseline.oversized)}` : 'none',
  };
  if (!baseline) {
    return { ...row, findings: [block(METRIC, 'No docs baseline: run with --update-baseline and commit it.')] };
  }
  const findings: Finding[] = [];
  if (current.undocumented.length > baseline.undocumented) {
    findings.push(block(METRIC, `Undocumented exports increased: ${current.undocumented.length} > baseline ${baseline.undocumented}`));
    for (const line of current.undocumented.slice(0, 10)) findings.push(block(METRIC, `  undocumented: ${line}`));
  }
  if (current.oversized !== null) {
    if (baseline.oversized === undefined) {
      findings.push(block(METRIC, 'No baseline for doc-comment size: run with --update-baseline and commit it.'));
    } else if (current.oversized.length > baseline.oversized) {
      findings.push(block(METRIC, `Doc comments over ${maxLines} lines increased: ${current.oversized.length} > baseline ${baseline.oversized}`));
      for (const line of current.oversized.slice(0, 10)) findings.push(block(METRIC, `  too long: ${line}`));
    }
  }
  if (!findings.some((f) => f.level === 'blocking')) {
    findings.unshift(pass(METRIC, `Undocumented exports ${current.undocumented.length} <= baseline ${baseline.undocumented}${current.oversized === null || baseline.oversized === undefined ? '' : `, oversized doc comments ${current.oversized.length} <= ${baseline.oversized}`}`));
  }
  return { ...row, findings };
}
