import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BASELINE_FILE, mergeBaseline, readBaseline, writeBaseline } from '../src/baseline.js';
import { tempRepo } from './helpers.js';

const EXISTING = {
  generatedAt: '2026-11-01T00:00:00.000Z',
  scanDirs: ['src', 'app', 'test'],
  coverage: { lines: 79.4, statements: 78.96, functions: 83.59, branches: 75.13 },
  lint: { errors: 0, warnings: 7, total: 7 },
  duplication: { percentage: 0.24, clones: 8 },
  fileSize: { limit: 500, grandfathered: { 'src/a.ts': 600 } },
  docs: { undocumented: 1 },
  typeEscapes: { total: 0, suppressions: 0, counts: {} },
};

describe('readBaseline', () => {
  it('returns null when the repo has no baseline yet', () => {
    expect(readBaseline(tempRepo())).toBeNull();
  });

  it('reads an existing baseline, extra keys included', () => {
    const root = tempRepo({ [BASELINE_FILE]: JSON.stringify(EXISTING) });
    const baseline = readBaseline(root);
    expect(baseline?.duplication).toEqual({ percentage: 0.24, clones: 8 });
    expect(baseline?.docs).toEqual({ undocumented: 1 });
    expect(baseline?.['scanDirs']).toEqual(['src', 'app', 'test']);
  });

  it('accepts null coverage and lint', () => {
    const root = tempRepo({ [BASELINE_FILE]: JSON.stringify({ coverage: null, lint: null }) });
    expect(readBaseline(root)).toEqual({ coverage: null, lint: null });
  });

  it('rejects a baseline whose numbers are not numbers', () => {
    const root = tempRepo({ [BASELINE_FILE]: JSON.stringify({ duplication: { percentage: '1%', clones: 2 } }) });
    expect(() => readBaseline(root)).toThrow();
  });
});

describe('mergeBaseline', () => {
  it('replaces measured metrics and keeps every key it does not measure', () => {
    const merged = mergeBaseline(EXISTING, { duplication: { percentage: 0.3, clones: 9 } }, new Date('2026-12-02T00:00:00Z'));
    expect(merged.duplication).toEqual({ percentage: 0.3, clones: 9 });
    expect(merged.lint).toEqual(EXISTING.lint);
    expect(merged.typeEscapes).toEqual({ total: 0, suppressions: 0, counts: {} });
    expect(merged['scanDirs']).toEqual(['src', 'app', 'test']);
    expect(merged.generatedAt).toBe('2026-12-02T00:00:00.000Z');
  });

  it('starts from nothing when there was no baseline', () => {
    expect(mergeBaseline(null, { lint: { errors: 1, warnings: 0, total: 1 } }, new Date(0))).toEqual({
      lint: { errors: 1, warnings: 0, total: 1 },
      generatedAt: '1970-01-01T00:00:00.000Z',
    });
  });
});

describe('writeBaseline', () => {
  it('creates .quality/ and writes JSON with a trailing newline', () => {
    const root = tempRepo();
    writeBaseline(root, { lint: { errors: 0, warnings: 0, total: 0 } });
    const text = readFileSync(path.join(root, BASELINE_FILE), 'utf8');
    expect(text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(text)).toEqual({ lint: { errors: 0, warnings: 0, total: 0 } });
  });
});
