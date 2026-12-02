import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateDuplication, measureDuplication } from '../src/metrics/duplication.js';
import { fakeExec, fakePackage, ok, tempRepo, type Call } from './helpers.js';

const target = { paths: ['src', 'app'], pattern: '**/*.ts', ignore: ['**/*.test.ts'] };

function repoWithJscpd(): string {
  const root = tempRepo({ 'package.json': '{}', 'src/a.ts': 'x' });
  fakePackage(root, 'jscpd', { jscpd: 'bin/jscpd' });
  return root;
}

/** Plays jscpd: writes a report where the --output flag points. */
function writesReport(percentage: number, clones: number) {
  return (call: Call) => {
    const out = call.args[call.args.indexOf('--output') + 1] ?? '';
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, 'jscpd-report.json'), JSON.stringify({ statistics: { total: { percentage, clones } } }));
    return ok();
  };
}

describe('measureDuplication', () => {
  it('runs jscpd over the existing paths and reads percentage and clones', () => {
    const root = repoWithJscpd();
    const { exec, calls } = fakeExec({ jscpd: writesReport(1.2345, 7) });
    expect(measureDuplication(exec, root, target)).toEqual({ percentage: 1.23, clones: 7 });
    const args = calls[0]?.args ?? [];
    expect(args.slice(1, 2)).toEqual(['src']);
    expect(args).toContain('--threshold');
    expect(args[args.indexOf('--ignore') + 1]).toBe('**/*.test.ts');
  });

  it('deletes a stale report first, so an old run is never read as this one', () => {
    const root = repoWithJscpd();
    mkdirSync(path.join(root, '.jscpd'));
    writeFileSync(path.join(root, '.jscpd', 'jscpd-report.json'), JSON.stringify({ statistics: { total: { percentage: 0, clones: 0 } } }));
    const { exec } = fakeExec({ jscpd: () => ok('', 1) });
    expect(() => measureDuplication(exec, root, target)).toThrow(/no report/);
    expect(existsSync(path.join(root, '.jscpd', 'jscpd-report.json'))).toBe(false);
  });

  it('throws instead of reporting 0% when jscpd is missing, cannot start, or no path exists', () => {
    const bare = tempRepo({ 'package.json': '{}', 'src/a.ts': 'x' });
    expect(() => measureDuplication(fakeExec({}).exec, bare, target)).toThrow(/not installed/);
    const root = repoWithJscpd();
    const broken = fakeExec({ jscpd: () => ({ status: null, stdout: '', stderr: '', error: 'ENOENT' }) });
    expect(() => measureDuplication(broken.exec, root, target)).toThrow(/did not run/);
    expect(() => measureDuplication(fakeExec({}).exec, root, { ...target, paths: ['nope'] })).toThrow(/none of the duplication paths/);
  });

  it('omits --ignore when there is nothing to ignore', () => {
    const root = repoWithJscpd();
    const { exec, calls } = fakeExec({ jscpd: writesReport(0, 0) });
    measureDuplication(exec, root, { ...target, ignore: [] });
    expect(calls[0]?.args).not.toContain('--ignore');
  });
});

describe('evaluateDuplication', () => {
  const base = { percentage: 2, clones: 10 };

  it('passes when neither number grows', () => {
    expect(evaluateDuplication({ percentage: 2, clones: 10 }, base).findings.map((f) => f.level)).toEqual(['pass']);
  });

  it('blocks a new clone even when the percentage went down', () => {
    const result = evaluateDuplication({ percentage: 1.5, clones: 11 }, base);
    expect(result.findings).toEqual([expect.objectContaining({ level: 'blocking', message: expect.stringContaining('Clone count') })]);
  });

  it('blocks a higher percentage', () => {
    expect(evaluateDuplication({ percentage: 2.01, clones: 10 }, base).findings[0]?.level).toBe('blocking');
  });

  it('only advises without a baseline', () => {
    expect(evaluateDuplication({ percentage: 9, clones: 99 }, undefined).findings[0]?.level).toBe('advisory');
  });
});
