import { describe, expect, it } from 'vitest';
import { evaluateDeps, evaluateOutdated, measureOutdated } from '../src/metrics/deps.js';
import { fakeExec, ok } from './helpers.js';

const report = {
  zod: { current: '4.1.0', wanted: '4.2.0', latest: '4.2.0' },
  vitest: { current: '2.1.0', wanted: '2.1.0', latest: '3.0.0' },
  held: { current: '1.0.0', wanted: '1.1.0', latest: '1.1.0' },
};
const now = new Date('2026-12-02T00:00:00Z');
const npmEnv = { npm_execpath: '/usr/lib/node_modules/npm/bin/npm-cli.js' };

describe('evaluateOutdated', () => {
  it('counts in-range updates, never majors, and excludes held packages', () => {
    const verdict = evaluateOutdated(report, { held: 'breaks X', gone: 'nothing pending' });
    expect(verdict.inRange).toBe(2);
    expect(verdict.gatedNames).toEqual(['zod']);
    expect(verdict.activeHold).toEqual(['held']);
    expect(verdict.staleHold).toEqual(['gone']);
  });

  it('lets a release cool before it counts, and counts one with no publish date', () => {
    const fresh = evaluateOutdated(report, {}, { now, days: 14, publishedAt: { zod: '2026-11-30T00:00:00Z' } });
    expect(fresh.cooling.map((c) => c.name)).toEqual(['zod']);
    expect(fresh.gatedNames).toEqual(['held']);
    expect(fresh.unknownPublishDate).toEqual(['held']);
    const old = evaluateOutdated(report, {}, { now, days: 14, publishedAt: { zod: '2026-10-01T00:00:00Z', held: '2026-10-01T00:00:00Z' } });
    expect(old.gatedNames).toEqual(['zod', 'held']);
  });
});

describe('measureOutdated', () => {
  it('asks npm outdated, then npm view only for the packages that would count', () => {
    const { exec, calls } = fakeExec({
      outdated: () => ok(JSON.stringify(report), 1),
      view: (call) => ok(JSON.stringify({ [call.args.includes('zod') ? '4.2.0' : '1.1.0']: '2026-10-01T00:00:00Z' })),
    });
    const verdict = measureOutdated(exec, '/repo', npmEnv, {}, { now, days: 14 });
    expect(verdict?.gatedNames).toEqual(['zod', 'held']);
    expect(calls.filter((c) => c.args.includes('view'))).toHaveLength(2);
    expect(calls[0]?.args[0]).toBe(npmEnv.npm_execpath);
  });

  it('reports nothing pending when npm prints nothing and exits 0', () => {
    const { exec } = fakeExec({ outdated: () => ok('', 0) });
    expect(measureOutdated(exec, '/repo', npmEnv, {}, { now, days: 14 })?.inRange).toBe(0);
  });

  it('returns null (skipped) when npm gives no real answer', () => {
    expect(measureOutdated(fakeExec({ outdated: () => ok('', 1) }).exec, '/r', npmEnv, {}, { now, days: 14 })).toBeNull();
    expect(measureOutdated(fakeExec({ outdated: () => ok('oops', 1) }).exec, '/r', npmEnv, {}, { now, days: 14 })).toBeNull();
  });

  it('counts a package whose publish date cannot be read', () => {
    const { exec } = fakeExec({ outdated: () => ok(JSON.stringify({ zod: report.zod }), 1), view: () => ok('not json') });
    const verdict = measureOutdated(exec, '/r', npmEnv, {}, { now, days: 14 });
    expect(verdict?.unknownPublishDate).toEqual(['zod']);
  });

  it('skips the publish-date lookup for a name that is not a valid package name', () => {
    const { exec, calls } = fakeExec({ outdated: () => ok(JSON.stringify({ 'bad name; rm': report.zod }), 1) });
    expect(measureOutdated(exec, '/r', npmEnv, {}, { now, days: 14 })?.gatedNames).toEqual(['bad name; rm']);
    expect(calls).toHaveLength(1);
  });
});

describe('evaluateDeps', () => {
  const verdict = evaluateOutdated(report, { gone: 'x' });

  it('warns on a pull request and blocks on the scheduled run', () => {
    expect(evaluateDeps(verdict, false, 14).findings[0]?.level).toBe('advisory');
    expect(evaluateDeps(verdict, true, 14).findings[0]?.level).toBe('blocking');
  });

  it('passes with nothing pending and still flags stale holds', () => {
    const clean = evaluateOutdated({}, { gone: 'x' });
    expect(evaluateDeps(clean, true, 14).findings.map((f) => f.level)).toEqual(['pass', 'advisory']);
  });

  it('treats a skipped check as advisory in both modes', () => {
    expect(evaluateDeps(null, true, 14).findings[0]?.level).toBe('advisory');
  });

  it('lists at most ten packages', () => {
    const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, { current: '1.0.0', wanted: '1.0.1' }]));
    expect(evaluateDeps(evaluateOutdated(many, {}), false, 14).findings[0]?.message).toContain('+2 more');
  });
});
