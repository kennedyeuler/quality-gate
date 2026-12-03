import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateLint, measureLint } from '../src/metrics/lint.js';
import { fakeExec, fakePackage, ok, tempRepo } from './helpers.js';

const report = JSON.stringify([
  { errorCount: 2, warningCount: 1 },
  { errorCount: 0, warningCount: 3 },
]);

function repoWithEslint(): string {
  const root = tempRepo({ 'package.json': '{}', 'src/a.ts': 'x' });
  fakePackage(root, 'eslint', { eslint: 'bin/eslint.js' });
  return root;
}

describe('measureLint', () => {
  it("runs the repo's own eslint over the paths that exist and sums the report", () => {
    const root = repoWithEslint();
    const { exec, calls } = fakeExec({ 'eslint.js': () => ok(report, 1) });
    expect(measureLint(exec, root, ['src', 'app'])).toEqual({ errors: 2, warnings: 4, total: 6 });
    expect(calls[0]?.command).toBe(process.execPath);
    expect(calls[0]?.args.slice(1)).toEqual(['src', '-f', 'json']);
  });

  it('throws when eslint crashes instead of reading it as zero violations', () => {
    const root = repoWithEslint();
    expect(() => measureLint(fakeExec({ 'eslint.js': () => ok('', 2) }).exec, root, ['src'])).toThrow(/exited 2/);
    expect(() => measureLint(fakeExec({ 'eslint.js': () => ok('not json', 1) }).exec, root, ['src'])).toThrow(/JSON report/);
    const killed = fakeExec({ 'eslint.js': () => ({ status: null, stdout: '', stderr: '', error: 'timed out' }) });
    expect(() => measureLint(killed.exec, root, ['src'])).toThrow(/did not run/);
  });

  it('throws when eslint is not installed or no path exists', () => {
    const bare = tempRepo({ 'package.json': '{}', 'src/a.ts': 'x' });
    expect(() => measureLint(fakeExec({}).exec, bare, ['src'])).toThrow(/not installed/);
    const root = repoWithEslint();
    expect(() => measureLint(fakeExec({}).exec, root, ['nope'])).toThrow(/none of the lint paths/);
  });

  it('accepts a directory path as well as a file path', () => {
    const root = repoWithEslint();
    mkdirSync(path.join(root, 'app'));
    const { exec, calls } = fakeExec({ 'eslint.js': () => ok('[]', 0) });
    expect(measureLint(exec, root, ['src', 'app'])).toEqual({ errors: 0, warnings: 0, total: 0 });
    expect(calls[0]?.args.slice(1, 3)).toEqual(['src', 'app']);
  });
});

describe('evaluateLint', () => {
  const base = { errors: 1, warnings: 4, total: 5 };

  it('ratchet: passes at or under the baseline, blocks above it', () => {
    expect(evaluateLint('ratchet', { errors: 0, warnings: 5, total: 5 }, base).findings[0]?.level).toBe('pass');
    expect(evaluateLint('ratchet', { errors: 2, warnings: 4, total: 6 }, base).findings[0]?.level).toBe('blocking');
  });

  it('ratchet: blocks when errors grow even though the total went down', () => {
    // A warning fixed and another turned into an error: the total drops, the errors grow.
    const result = evaluateLint('ratchet', { errors: 2, warnings: 2, total: 4 }, base);
    expect(result.findings.map((f) => f.level)).toEqual(['blocking']);
    expect(result.findings[0]?.message).toContain('errors increased: 2 > baseline 1');
  });

  it('ratchet: blocks once when both the total and the errors grow', () => {
    const result = evaluateLint('ratchet', { errors: 3, warnings: 4, total: 7 }, base);
    expect(result.findings.map((f) => f.level)).toEqual(['blocking']);
    expect(result.findings[0]?.message).toContain('7 > baseline 5');
    expect(result.findings[0]?.message).toContain('errors 3 > baseline 1');
  });

  it('ratchet: only advises without a baseline', () => {
    expect(evaluateLint('ratchet', base, null).findings[0]?.level).toBe('advisory');
  });

  it('zero: any violation blocks, whatever the baseline says', () => {
    expect(evaluateLint('zero', { errors: 0, warnings: 1, total: 1 }, { errors: 9, warnings: 9, total: 18 }).findings[0]?.level).toBe('blocking');
    expect(evaluateLint('zero', { errors: 0, warnings: 0, total: 0 }, undefined).findings[0]?.level).toBe('pass');
  });
});
