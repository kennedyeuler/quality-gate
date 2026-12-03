import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isProductionFile, listSourceFiles, readSource } from '../src/source-files.js';
import { fakeExec, ok, tempRepo } from './helpers.js';

describe('listSourceFiles', () => {
  it('asks git for tracked and new files, and keeps only the wanted extensions outside skipped dirs', () => {
    const { exec, calls } = fakeExec({
      'ls-files': () => ok('src/b.ts\0src/a.ts\0src/a.ts\0README.md\0src/migrations/1.ts\0app/public/x.ts\0'),
    });
    expect(listSourceFiles(exec, tempRepo(), ['src', 'app'], ['.ts'])).toEqual(['src/a.ts', 'src/b.ts']);
    expect(calls[0]?.args).toEqual(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'src', 'app']);
  });

  it('throws when git fails, instead of reporting no files', () => {
    const { exec } = fakeExec({ 'ls-files': () => ({ status: 128, stdout: '', stderr: 'not a git repository' }) });
    expect(() => listSourceFiles(exec, tempRepo(), ['src'], ['.ts'])).toThrow(/not a git repository/);
  });
});

describe('readSource', () => {
  it('returns null for a file deleted from the working tree', () => {
    expect(readSource(tempRepo(), 'gone.ts')).toBeNull();
  });

  it('throws any other read error', () => {
    const root = tempRepo();
    mkdirSync(path.join(root, 'dir.ts'));
    expect(() => readSource(root, 'dir.ts')).toThrow();
  });
});

describe('isProductionFile', () => {
  it.each([
    ['src/a.ts', true],
    ['src/a.test.tsx', false],
    ['src/a.spec.mjs', false],
    ['test/helpers/a.ts', false],
    ['src/__tests__/a.ts', false],
    ['src/db/migrations/1.ts', false],
  ])('%s -> %s', (file, expected) => {
    expect(isProductionFile(file)).toBe(expected);
  });
});
