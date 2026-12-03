/**
 * The diff-coverage floor: what it counts, and what it refuses to wave through.
 *
 * Two holes existed in the first version of this check, and each has a test here:
 *  1. a changed file absent from the coverage report was SKIPPED, so a new file with no
 *     test contributed nothing to the denominator and passed;
 *  2. every "no number" reason collapsed into one pass, including a forgotten coverage
 *     run and a CI clone one commit deep.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evaluateChangedLines,
  evaluateDiffCoverage,
  findMergeBase,
  hitsByLine,
  isCoverable,
  measureDiffCoverage,
  parseChangedLines,
  type FileCoverage,
} from '../src/metrics/diff-coverage.js';
import { fakeExec, ok, tempRepo } from './helpers.js';

/** An istanbul file report where the given lines exist, hit as stated. */
function report(lines: Record<number, number>): FileCoverage {
  const statementMap: FileCoverage['statementMap'] = {};
  const s: Record<string, number> = {};
  let id = 0;
  for (const [line, hits] of Object.entries(lines)) {
    statementMap[String(id)] = { start: { line: Number(line) } };
    s[String(id)] = hits;
    id += 1;
  }
  return { statementMap, s };
}

describe('reading the diff', () => {
  it('takes the added lines of each hunk', () => {
    const diff = ['+++ b/src/a.ts', '@@ -1,0 +5,3 @@', '+++ b/src/b.ts', '@@ -9,1 +9,1 @@'].join('\n');
    const changed = parseChangedLines(diff);
    expect([...(changed.get('src/a.ts') ?? [])]).toEqual([5, 6, 7]);
    expect([...(changed.get('src/b.ts') ?? [])]).toEqual([9]);
  });

  it('reads a hunk with no count as one line', () => {
    expect([...(parseChangedLines('+++ b/src/a.ts\n@@ -3 +7 @@').get('src/a.ts') ?? [])]).toEqual([7]);
  });

  it('counts nothing for a pure deletion', () => {
    // `+7,0` means nothing was added; a line that is gone is not a coverage question.
    expect([...(parseChangedLines('+++ b/src/a.ts\n@@ -7,3 +7,0 @@').get('src/a.ts') ?? [])]).toEqual([]);
  });

  it('leaves test files out, frontend ones included', () => {
    expect(parseChangedLines('+++ b/src/a.test.ts\n@@ -1,0 +1,5 @@').has('src/a.test.ts')).toBe(false);
    expect(parseChangedLines('+++ b/app/X.test.jsx\n@@ -1,0 +1,9 @@').has('app/X.test.jsx')).toBe(false);
  });

  it('survives an empty or absent diff', () => {
    expect(parseChangedLines('').size).toBe(0);
    expect(parseChangedLines(undefined).size).toBe(0);
  });
});

describe('collapsing statements onto lines', () => {
  it('adds the hits of two statements that start on one line', () => {
    // The question is "did a test run this line", not "how many statements".
    const hits = hitsByLine({ statementMap: { 0: { start: { line: 4 } }, 1: { start: { line: 4 } } }, s: { 0: 0, 1: 3 } });
    expect(hits.get(4)).toBe(3);
  });

  it('returns nothing for a report with no statements', () => {
    expect(hitsByLine({ statementMap: {}, s: {} }).size).toBe(0);
  });
});

describe('what counts as coverable', () => {
  it.each([
    ['src/routes/x.ts', true],
    ['app/src/pages/Page.jsx', true],
    ['app/src/lib/commands.js', true],
    ['src/index.mjs', true],
    ['src/types.d.ts', false],
    ['vitest.config.ts', false],
    ['app/vite.config.js', false],
    ['scripts/build.mjs', false],
    ['src/db/migrations/001_x.ts', false],
    ['test/helpers/fixture.ts', false],
    ['src/__tests__/helper.ts', false],
    ['README.md', false],
  ])('%s -> %s', (file, expected) => {
    expect(isCoverable(file)).toBe(expected);
  });

  it('takes repo-specific path prefixes to leave out', () => {
    expect(isCoverable('src/generated/client.ts', ['src/generated/'])).toBe(false);
    expect(isCoverable('src/other.ts', ['src/generated/'])).toBe(true);
  });
});

describe('the verdict over changed lines', () => {
  it('scores the changed lines a test executed', () => {
    const changed = new Map([['src/a.ts', new Set([1, 2, 3, 4])]]);
    const result = evaluateChangedLines(changed, new Map([['src/a.ts', report({ 1: 1, 2: 1, 3: 1, 4: 0 })]]));
    expect(result).toMatchObject({ touched: 4, executed: 3, percentage: 75 });
    expect(result?.uncovered).toEqual(['src/a.ts:4']);
  });

  it('ignores a changed line that is not a statement', () => {
    // A blank line, a comment, a closing brace: reformatting must not fail the floor.
    const changed = new Map([['src/a.ts', new Set([1, 2, 99])]]);
    const result = evaluateChangedLines(changed, new Map([['src/a.ts', report({ 1: 1, 2: 1 })]]));
    expect(result).toMatchObject({ touched: 2, executed: 2, percentage: 100 });
  });

  it('counts a file NO test executes as fully uncovered, rather than skipping it', () => {
    // Hole 1: skipping it let a brand-new untested file sail over the floor.
    const changed = new Map([
      ['src/covered.ts', new Set([1, 2, 3, 4, 5, 6, 7, 8, 9])],
      ['src/brand-new.ts', new Set([1, 2, 3])],
    ]);
    const result = evaluateChangedLines(
      changed,
      new Map([['src/covered.ts', report({ 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 1, 8: 1, 9: 1 })]]),
    );
    expect(result).toMatchObject({ touched: 12, executed: 9, percentage: 75, unreported: ['src/brand-new.ts'] });
  });

  it('does not punish an unreported file that nothing could cover', () => {
    const changed = new Map([
      ['src/a.ts', new Set([1])],
      ['vitest.config.ts', new Set([1, 2, 3])],
    ]);
    const result = evaluateChangedLines(changed, new Map([['src/a.ts', report({ 1: 1 })]]));
    expect(result).toMatchObject({ touched: 1, percentage: 100, unreported: [] });
  });

  it('returns null only when no coverable line was touched', () => {
    expect(evaluateChangedLines(new Map(), new Map())).toBeNull();
    expect(evaluateChangedLines(new Map([['README.md', new Set([1])]]), new Map())).toBeNull();
  });

  it('caps the list of uncovered lines, because a wall of them is not a message', () => {
    const lines = new Set(Array.from({ length: 50 }, (_, i) => i + 1));
    const result = evaluateChangedLines(
      new Map([['src/a.ts', lines]]),
      new Map([['src/a.ts', report(Object.fromEntries([...lines].map((l) => [l, 0])))]]),
    );
    expect(result?.touched).toBe(50);
    expect(result?.uncovered).toHaveLength(20);
  });
});

describe('finding the merge base', () => {
  it('takes the first ref that resolves', () => {
    const { exec, calls } = fakeExec({
      'merge-base': (c) => (c.args[1] === 'origin/main' ? ok('', 128) : ok('abc123\n')),
    });
    expect(findMergeBase(exec, tempRepo(), ['origin/main', 'main'])).toBe('abc123');
    expect(calls.map((c) => c.args)).toEqual([
      ['merge-base', 'origin/main', 'HEAD'],
      ['merge-base', 'main', 'HEAD'],
    ]);
  });

  it('treats exit 0 with nothing printed as no base, since "" would empty every diff', () => {
    const { exec } = fakeExec({ 'merge-base': () => ok('  \n') });
    expect(findMergeBase(exec, tempRepo(), ['main'])).toBeNull();
  });
});

describe('measuring a branch', () => {
  const target = { floor: 80, base: ['origin/main'], reportPath: 'coverage/coverage-final.json', exclude: [] };

  it('diffs the merge base against the working tree, so uncommitted work is judged too', () => {
    // `base...HEAD` judges commits only: run before committing and the diff is empty.
    const root = tempRepo();
    const finalReport = { [path.join(root, 'src', 'a.ts')]: report({ 1: 1, 2: 0 }) };
    const withReport = tempRepoWith(root, finalReport);
    const { exec, calls } = fakeExec({
      'merge-base': () => ok('base1\n'),
      diff: () => ok('+++ b/src/a.ts\n@@ -0,0 +1,2 @@\n'),
    });
    const result = measureDiffCoverage(exec, withReport, target);
    expect(result).toMatchObject({ status: 'measured', percentage: 50, touched: 2 });
    const diffArgs = calls.find((c) => c.args[0] === 'diff')?.args ?? [];
    expect(diffArgs.slice(0, 4)).toEqual(['diff', '--unified=0', 'base1', '--']);
    expect(diffArgs).not.toContain('base1...HEAD');
    for (const ext of ['*.ts', '*.tsx', '*.js', '*.jsx']) expect(diffArgs).toContain(ext);
  });

  it('reports no-base when no ref resolves, before reading anything else', () => {
    const { exec } = fakeExec({ 'merge-base': () => ok('', 128) });
    expect(measureDiffCoverage(exec, tempRepo(), target)).toEqual({ status: 'no-base', tried: ['origin/main'] });
  });

  it('reports no-report when the per-statement report is missing', () => {
    const { exec } = fakeExec({ 'merge-base': () => ok('base1\n') });
    expect(measureDiffCoverage(exec, tempRepo(), target)).toEqual({ status: 'no-report', reportPath: 'coverage/coverage-final.json' });
  });

  it('reports nothing when the diff touched no coverable line', () => {
    const root = tempRepoWith(tempRepo(), {});
    const { exec } = fakeExec({ 'merge-base': () => ok('base1\n'), diff: () => ok('') });
    expect(measureDiffCoverage(exec, root, target)).toEqual({ status: 'nothing' });
  });

  it('throws when git diff fails, instead of reading an empty diff', () => {
    const root = tempRepoWith(tempRepo(), {});
    const { exec } = fakeExec({ 'merge-base': () => ok('base1\n'), diff: () => ok('', 128) });
    expect(() => measureDiffCoverage(exec, root, target)).toThrow(/git diff failed/);
  });
});

/** Writes `coverage/coverage-final.json` into an existing temp repo. */
function tempRepoWith(root: string, finalReport: Record<string, FileCoverage>): string {
  mkdirSync(path.join(root, 'coverage'), { recursive: true });
  writeFileSync(path.join(root, 'coverage', 'coverage-final.json'), JSON.stringify(finalReport));
  return root;
}

describe('the verdict the gate reports', () => {
  const levels = (r: ReturnType<typeof evaluateDiffCoverage>) => r.findings.map((f) => f.level);

  it('blocks when there is no merge base, and names the shallow clone', () => {
    // Hole 2: passing here switched the floor off for every shallow CI run.
    const r = evaluateDiffCoverage({ status: 'no-base', tried: ['origin/main', 'main'] }, 80);
    expect(levels(r)).toEqual(['blocking']);
    expect(r.findings[0]?.message).toContain('fetch-depth: 0');
  });

  it('blocks when the report is missing, and names the reporter to add', () => {
    const r = evaluateDiffCoverage({ status: 'no-report', reportPath: 'coverage/coverage-final.json' }, 80);
    expect(levels(r)).toEqual(['blocking']);
    expect(r.findings[0]?.message).toMatch(/`json` reporter/);
  });

  it('puts the reason in the table cell, not n/a', () => {
    expect(evaluateDiffCoverage({ status: 'no-base', tried: [] }, 80).current).toBe('no-base');
  });

  it('passes only for the narrow case of nothing coverable touched', () => {
    expect(levels(evaluateDiffCoverage({ status: 'nothing' }, 80))).toEqual(['pass']);
  });

  it('passes at the floor and blocks below it, listing the lines', () => {
    const measured = { status: 'measured' as const, touched: 10, executed: 8, uncovered: ['src/a.ts:3', 'src/a.ts:4'], unreported: [] };
    expect(levels(evaluateDiffCoverage({ ...measured, percentage: 80 }, 80))).toEqual(['pass']);
    const below = evaluateDiffCoverage({ ...measured, percentage: 79.99 }, 80);
    expect(below.findings.map((f) => f.message)).toEqual([
      'Diff coverage: 79.99% of the 10 lines this branch touched are covered, below the 80% floor',
      '  uncovered: src/a.ts:3',
      '  uncovered: src/a.ts:4',
    ]);
  });

  it('names the files no test executes at all', () => {
    const r = evaluateDiffCoverage(
      { status: 'measured', percentage: 0, touched: 3, executed: 0, uncovered: [], unreported: ['src/new.ts'] },
      80,
    );
    expect(r.findings[1]?.message).toBe('  no test executes these files at all: src/new.ts');
  });
});
