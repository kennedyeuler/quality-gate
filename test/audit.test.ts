import { describe, expect, it } from 'vitest';
import { evaluateAudit, evaluateAuditMetric, measureAudit } from '../src/metrics/audit.js';
import { fakeExec, ok } from './helpers.js';

const report = {
  vulnerabilities: {
    picomatch: {
      severity: 'high',
      nodes: ['node_modules/picomatch', 'node_modules/vite/node_modules/picomatch'],
      via: [{ name: 'picomatch', title: 'ReDoS', url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc', severity: 'high' }],
    },
    vite: { severity: 'high', nodes: ['node_modules/vite'], via: ['picomatch'] },
    lodash: { severity: 'moderate', via: [{ name: 'lodash', url: 'https://github.com/advisories/GHSA-mod', severity: 'moderate' }] },
    nourl: { severity: 'critical', via: [{ name: 'nourl', severity: 'critical' }] },
  },
};
const npmEnv = { npm_execpath: '/npm/bin/npm-cli.js' };

describe('evaluateAudit', () => {
  it('counts root high and critical advisories once, and fails closed without a url', () => {
    const { counted } = evaluateAudit(report, {});
    expect(counted.map((a) => a.id).sort()).toEqual(['GHSA-aaaa-bbbb-cccc', 'unidentified:nourl']);
  });

  it('accepts an id-only allowlist entry', () => {
    const { accepted, counted } = evaluateAudit(report, { 'GHSA-aaaa-bbbb-cccc': { why: 'dev only' } });
    expect(accepted.map((a) => a.id)).toEqual(['GHSA-aaaa-bbbb-cccc']);
    expect(counted.map((a) => a.id)).toEqual(['unidentified:nourl']);
  });

  it('accepts a scoped entry only when every install path is listed', () => {
    const partial = evaluateAudit(report, { 'GHSA-aaaa-bbbb-cccc': { why: 'one copy', nodes: ['node_modules/picomatch'] } });
    expect(partial.accepted).toEqual([]);
    const full = evaluateAudit(report, {
      'GHSA-aaaa-bbbb-cccc': { why: 'both', nodes: ['node_modules/picomatch', 'node_modules/vite/node_modules/picomatch'] },
    });
    expect(full.accepted.map((a) => a.id)).toEqual(['GHSA-aaaa-bbbb-cccc']);
  });

  it('merges the install paths of one advisory found on two packages', () => {
    const twice = {
      vulnerabilities: {
        a: { nodes: ['node_modules/a'], via: [{ name: 'x', url: 'GHSA-same', severity: 'high' }] },
        b: { nodes: ['node_modules/b'], via: [{ name: 'x', url: 'GHSA-same', severity: 'high' }] },
      },
    };
    expect(evaluateAudit(twice, {}).counted[0]?.nodes).toEqual(['node_modules/a', 'node_modules/b']);
  });
});

describe('measureAudit', () => {
  it('parses npm audit output even when npm exits non-zero', () => {
    const { exec } = fakeExec({ audit: () => ok(JSON.stringify(report), 1) });
    expect(measureAudit(exec, '/r', npmEnv)?.vulnerabilities).toBeDefined();
  });

  it('returns null for the error object npm prints when it cannot audit, instead of a clean report', () => {
    const enolock = JSON.stringify({ error: { code: 'ENOLOCK', summary: 'This command requires an existing lockfile.' } });
    expect(measureAudit(fakeExec({ audit: () => ok(enolock, 0) }).exec, '/r', npmEnv)).toBeNull();
    expect(evaluateAuditMetric(null, {}, true).findings[0]?.level).toBe('blocking');
  });

  it('returns null without a usable answer or without a shell-free npm', () => {
    expect(measureAudit(fakeExec({ audit: () => ok('', 1) }).exec, '/r', npmEnv)).toBeNull();
    expect(measureAudit(fakeExec({ audit: () => ok('{', 1) }).exec, '/r', npmEnv)).toBeNull();
  });
});

describe('evaluateAuditMetric', () => {
  it('warns on a pull request and blocks on the scheduled run', () => {
    expect(evaluateAuditMetric(report, {}, false).findings[0]?.level).toBe('advisory');
    expect(evaluateAuditMetric(report, {}, true).findings[0]?.level).toBe('blocking');
  });

  it('passes when everything counted is allowlisted, and flags entries that matched nothing', () => {
    const clean = { vulnerabilities: {} };
    expect(evaluateAuditMetric(clean, {}, true).findings[0]?.level).toBe('pass');
    const result = evaluateAuditMetric(report, { 'GHSA-old': { why: 'x' } }, false);
    expect(result.findings.at(-1)?.message).toContain('GHSA-old');
  });

  it('blocks the scheduled run when the audit could not run', () => {
    expect(evaluateAuditMetric(null, {}, true).findings[0]?.level).toBe('blocking');
    expect(evaluateAuditMetric(null, {}, false).findings[0]?.level).toBe('advisory');
  });
});
