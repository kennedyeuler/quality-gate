import { describe, expect, it } from 'vitest';
import { evaluateFileSize, isCounted, measureFileSizes, overLimit } from '../src/metrics/file-size.js';
import { fakeExec, ok, tempRepo } from './helpers.js';

const lines = (n: number) => Array.from({ length: n }, () => 'x').join('\n');

describe('isCounted', () => {
  it('counts production files with a listed extension only', () => {
    expect(isCounted('src/a.ts', ['.ts'])).toBe(true);
    expect(isCounted('src/a.tsx', ['.ts'])).toBe(false);
    expect(isCounted('src/a.test.ts', ['.ts'])).toBe(false);
    expect(isCounted('src/a.spec.ts', ['.ts'])).toBe(false);
    expect(isCounted('test/a.ts', ['.ts'])).toBe(false);
    expect(isCounted('src/__tests__/a.ts', ['.ts'])).toBe(false);
    expect(isCounted('src/migrations/0001.ts', ['.ts'])).toBe(false);
  });
});

describe('measureFileSizes', () => {
  it('counts the tracked files git lists under the paths', () => {
    const root = tempRepo({ 'src/a.ts': lines(3), 'src/a.test.ts': lines(9) });
    const { exec, calls } = fakeExec({ 'ls-files': () => ok('src/a.ts\0src/a.test.ts\0') });
    expect(measureFileSizes(exec, root, { paths: ['src'], extensions: ['.ts'] })).toEqual({ 'src/a.ts': 3 });
    expect(calls[0]?.args).toEqual(['ls-files', '-z', '--', 'src']);
  });

  it('throws when git fails, instead of reporting no files', () => {
    const { exec } = fakeExec({ 'ls-files': () => ({ status: 128, stdout: '', stderr: 'not a git repository' }) });
    expect(() => measureFileSizes(exec, tempRepo(), { paths: ['src'], extensions: ['.ts'] })).toThrow(/not a git repository/);
  });
});

describe('evaluateFileSize', () => {
  const baseline = { limit: 1000, grandfathered: { 'src/big.ts': 1200 } };

  it('passes when only grandfathered files are over, at or under their frozen size', () => {
    const result = evaluateFileSize({ 'src/big.ts': 1200, 'src/ok.ts': 10 }, 1000, false, baseline);
    expect(result.findings.map((f) => f.level)).toEqual(['pass']);
  });

  it('warns, without blocking, about a new big file and a grandfathered one that grew', () => {
    const result = evaluateFileSize({ 'src/big.ts': 1300, 'src/new.ts': 1001 }, 1000, false, baseline);
    expect(result.findings.map((f) => f.level)).toEqual(['advisory', 'advisory']);
  });

  it('blocks the same findings when the repo opted into blocking', () => {
    const result = evaluateFileSize({ 'src/new.ts': 1001 }, 1000, true, baseline);
    expect(result.findings[0]?.level).toBe('blocking');
  });

  it('advises freezing a baseline when there is none', () => {
    const result = evaluateFileSize({ 'src/a.ts': 1 }, 1000, true, undefined);
    expect(result.findings.map((f) => f.level)).toEqual(['advisory']);
  });

  it('overLimit keeps only the files past the limit', () => {
    expect(overLimit({ a: 10, b: 11 }, 10)).toEqual({ b: 11 });
  });
});
