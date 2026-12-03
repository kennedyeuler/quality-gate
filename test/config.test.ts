import { describe, expect, it } from 'vitest';
import { CONFIG_FILE, loadConfig, resolveConfig } from '../src/config.js';
import { tempRepo } from './helpers.js';

describe('resolveConfig', () => {
  it('fills every setting from the preset', () => {
    const config = resolveConfig({ preset: 'worker' });
    expect(config.lint).toEqual({ enabled: true, mode: 'ratchet', paths: ['src'] });
    expect(config.duplication.paths).toEqual(['src']);
    expect(config.duplication.ignore).toContain('**/migrations/**');
    expect(config.fileSize).toEqual({ enabled: true, paths: ['src'], limit: 1000, blocking: false, extensions: ['.ts', '.tsx'] });
    expect(config.deps).toEqual({ enabled: true, cooldownDays: 14, hold: {} });
    expect(config.audit).toEqual({ enabled: true, allow: {} });
    expect(config.coverage).toEqual({ enabled: true, summaryPath: 'coverage/coverage-summary.json', ratchet: true, diff: null });
    expect(config.extraChecks).toEqual([]);
  });

  it('leaves the v0.2 metrics off unless a repo opts in, so a version bump changes nothing', () => {
    const config = resolveConfig({ preset: 'fullstack' });
    expect([config.docs.enabled, config.typeEscapes.enabled, config.strictness.enabled, config.coverage.diff]).toEqual([false, false, false, null]);
    expect(config.docs).toMatchObject({ paths: ['src'], extensions: ['.ts'], maxLines: 8 });
    expect(config.docs.size).toEqual({ enabled: true, paths: ['src', 'app'], extensions: ['.ts', '.tsx'] });
    expect(config.typeEscapes.paths).toEqual(['src', 'app', 'test', 'scripts']);
    expect(config.strictness).toEqual({ enabled: false, dirs: ['src', 'app'], uncheckedByDesign: {} });
  });

  it('fills the diff floor from its defaults', () => {
    const config = resolveConfig({ preset: 'worker', coverage: { ratchet: false, diff: { floor: 80 } } });
    expect(config.coverage).toMatchObject({
      ratchet: false,
      diff: { floor: 80, base: ['origin/main', 'main'], reportPath: 'coverage/coverage-final.json', exclude: [] },
    });
  });

  it('rejects turning the coverage ratchet off with no diff floor to replace it', () => {
    expect(() => resolveConfig({ preset: 'worker', coverage: { ratchet: false } })).toThrow(/nothing would gate coverage/);
  });

  it('wants a written reason for a dir left unchecked by design', () => {
    expect(() => resolveConfig({ preset: 'worker', strictness: { uncheckedByDesign: { scripts: '' } } })).toThrow(/reason/);
  });

  it('gives fullstack both the worker and the app folder', () => {
    expect(resolveConfig({ preset: 'fullstack' }).lint.paths).toEqual(['src', 'app']);
  });

  it('lets each metric keep its own paths, as the repos already do', () => {
    const config = resolveConfig({
      preset: 'fullstack',
      sourceDirs: ['src', 'app'],
      fileSize: { paths: ['src', 'app/src'], limit: 500, blocking: true },
      lint: { mode: 'zero' },
    });
    expect(config.lint).toEqual({ enabled: true, mode: 'zero', paths: ['src', 'app'] });
    expect(config.fileSize.paths).toEqual(['src', 'app/src']);
    expect(config.fileSize.limit).toBe(500);
    expect(config.fileSize.blocking).toBe(true);
  });

  it('keeps audit allowlist entries with and without install paths', () => {
    const config = resolveConfig({
      preset: 'worker',
      audit: { allow: { 'GHSA-1': { why: 'dev only' }, 'GHSA-2': { why: 'one copy', nodes: ['node_modules/x'] } } },
      extraChecks: [{ name: 'Error codes', command: ['node', 'scripts/check.mjs'] }],
    });
    expect(config.audit.allow).toEqual({ 'GHSA-1': { why: 'dev only' }, 'GHSA-2': { why: 'one copy', nodes: ['node_modules/x'] } });
    expect(config.extraChecks).toEqual([{ name: 'Error codes', command: ['node', 'scripts/check.mjs'], blocking: true }]);
  });

  it('rejects a typo in a key instead of ignoring it', () => {
    expect(() => resolveConfig({ preset: 'worker', fileSzie: { limit: 10 } })).toThrow();
    expect(() => resolveConfig({ preset: 'worker', lint: { mod: 'zero' } })).toThrow();
  });

  it('spells out the test globs, since jscpd splits a brace list on its commas', () => {
    const { ignore } = resolveConfig({ preset: 'worker' }).duplication;
    expect(ignore.every((g) => !g.includes(','))).toBe(true);
    expect(ignore).toEqual(expect.arrayContaining(['**/*.test.ts', '**/*.spec.tsx']));
  });

  it('rejects an ignore glob with a comma, which jscpd would split into nothing', () => {
    expect(() => resolveConfig({ preset: 'worker', duplication: { ignore: ['**/*.{test,spec}.ts'] } })).toThrow(/commas/);
  });

  it('rejects an unknown preset and a hold without a reason', () => {
    expect(() => resolveConfig({ preset: 'mobile' })).toThrow();
    expect(() => resolveConfig({ preset: 'worker', deps: { hold: { zod: '' } } })).toThrow();
  });
});

describe('loadConfig', () => {
  it('reads the config file at the repo root', () => {
    const root = tempRepo({ [CONFIG_FILE]: JSON.stringify({ preset: 'web' }) });
    expect(loadConfig(root).preset).toBe('web');
  });

  it('fails when the file is missing instead of guessing a preset', () => {
    expect(() => loadConfig(tempRepo())).toThrow(/not found/);
  });
});
