import { describe, expect, it } from 'vitest';
import { evaluateCoverage, readCoverage } from '../src/metrics/coverage.js';
import { tempRepo } from './helpers.js';

const summary = (lines: number) =>
  JSON.stringify({ total: { lines: { pct: lines }, statements: { pct: 1 }, functions: { pct: 2 }, branches: { pct: 3 } } });
const base = { lines: 50, statements: 50, functions: 50, branches: 50 };

describe('readCoverage', () => {
  it('reads the json-summary totals', () => {
    const root = tempRepo({ 'coverage/coverage-summary.json': summary(61.5) });
    expect(readCoverage(root, 'coverage/coverage-summary.json')).toEqual({ lines: 61.5, statements: 1, functions: 2, branches: 3 });
  });

  it('returns null when the report is not there', () => {
    expect(readCoverage(tempRepo(), 'coverage/coverage-summary.json')).toBeNull();
  });
});

describe('evaluateCoverage', () => {
  it('passes when line coverage holds or rises', () => {
    expect(evaluateCoverage({ ...base, lines: 50 }, base).findings[0]?.level).toBe('pass');
    expect(evaluateCoverage({ ...base, lines: 51 }, base).findings[0]?.level).toBe('pass');
  });

  it('blocks when line coverage drops', () => {
    const result = evaluateCoverage({ ...base, lines: 49.9 }, base);
    expect(result.findings[0]).toMatchObject({ level: 'blocking', message: expect.stringContaining('dropped') });
  });

  it('blocks when the report is missing, since the coverage step did not run', () => {
    expect(evaluateCoverage(null, base).findings[0]?.level).toBe('blocking');
    expect(evaluateCoverage(null, base, false).findings[0]?.level).toBe('blocking');
  });

  it('only records the repo figure, all four of them, when the diff floor decides', () => {
    const result = evaluateCoverage({ ...base, lines: 10 }, base, false);
    expect(result.findings.map((f) => f.level)).toEqual(['pass']);
    expect(result.findings[0]?.message).toContain('lines 10%, statements');
    expect(result.findings[0]?.message).toContain('informational');
  });

  it('only advises when there is no baseline to compare against', () => {
    expect(evaluateCoverage(base, null).findings[0]?.level).toBe('advisory');
    expect(evaluateCoverage(base, undefined).baseline).toBe('none');
  });
});
