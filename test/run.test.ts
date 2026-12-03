import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BASELINE_FILE } from '../src/baseline.js';
import { CONFIG_FILE } from '../src/config.js';
import { renderSummary } from '../src/report.js';
import { SUMMARY_FILE, run } from '../src/run.js';
import { fakeExec, fakePackage, ok, tempRepo, type Call } from './helpers.js';

const coverage = (lines: number) =>
  JSON.stringify({ total: { lines: { pct: lines }, statements: { pct: lines }, functions: { pct: lines }, branches: { pct: lines } } });

function repo(extra: Record<string, string> = {}): string {
  const root = tempRepo({
    'package.json': '{}',
    [CONFIG_FILE]: JSON.stringify({ preset: 'worker', audit: { enabled: false } }),
    'src/a.ts': 'one\ntwo',
    'coverage/coverage-summary.json': coverage(80),
    ...extra,
  });
  fakePackage(root, 'eslint', { eslint: 'bin/eslint.js' });
  fakePackage(root, 'jscpd', { jscpd: 'bin/jscpd' });
  return root;
}

function jscpd(percentage: number, clones: number) {
  return (call: Call) => {
    const out = call.args[call.args.indexOf('--output') + 1] ?? '';
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, 'jscpd-report.json'), JSON.stringify({ statistics: { total: { percentage, clones } } }));
    return ok();
  };
}

const tools = (clones: number) =>
  fakeExec({
    'eslint.js': () => ok('[{"errorCount":0,"warningCount":1}]', 1),
    jscpd: jscpd(1, clones),
    'ls-files': () => ok('src/a.ts\0'),
    outdated: () => ok('{}', 0),
  });

function input(root: string, argv: string[], exec = tools(3).exec, env: Record<string, string> = { npm_execpath: '/npm-cli.js' }) {
  const logs: string[] = [];
  return { args: { root, argv, env, exec, now: new Date('2026-12-02T00:00:00Z'), log: (l: string) => logs.push(l) }, logs };
}

describe('run', () => {
  it('freezes a baseline, then passes against it and writes the summary', () => {
    const root = repo();
    expect(run(input(root, ['--update-baseline']).args).exitCode).toBe(0);
    const baseline = JSON.parse(readFileSync(path.join(root, BASELINE_FILE), 'utf8'));
    expect(baseline).toMatchObject({
      coverage: { lines: 80 },
      lint: { total: 1 },
      duplication: { percentage: 1, clones: 3 },
      fileSize: { limit: 1000, grandfathered: {} },
      generatedAt: '2026-12-02T00:00:00.000Z',
    });

    const { args, logs } = input(root, []);
    expect(run(args).exitCode).toBe(0);
    const summary = readFileSync(path.join(root, SUMMARY_FILE), 'utf8');
    expect(summary).toContain('**PASS**');
    expect(logs.join('\n')).toContain('| Duplication | 1% (3 clones) | 1% (3 clones) |');
  });

  it('fails on a new clone and appends the summary to the GitHub step summary', () => {
    const root = repo();
    run(input(root, ['--update-baseline']).args);
    const stepSummary = path.join(root, 'step.md');
    const { args } = input(root, [], tools(4).exec, { npm_execpath: '/npm-cli.js', GITHUB_STEP_SUMMARY: stepSummary });
    expect(run(args).exitCode).toBe(1);
    expect(readFileSync(stepSummary, 'utf8')).toContain('Clone count increased: 4 > baseline 3');
  });

  it('turns a tool that cannot run into a blocking row, not a crash or a pass', () => {
    const root = repo();
    run(input(root, ['--update-baseline']).args);
    const broken = fakeExec({
      'eslint.js': () => ok('', 2),
      jscpd: jscpd(1, 3),
      'ls-files': () => ok('src/a.ts\0'),
      outdated: () => ok('{}', 0),
    });
    const { args, logs } = input(root, [], broken.exec);
    expect(run(args).exitCode).toBe(1);
    expect(logs.join('\n')).toContain('Lint could not be measured');
  });

  it('refuses to freeze a baseline without a coverage report', () => {
    const root = tempRepo({ 'package.json': '{}', [CONFIG_FILE]: JSON.stringify({ preset: 'worker' }) });
    expect(() => run(input(root, ['--update-baseline']).args)).toThrow(/no coverage report/);
  });

  it('runs only what the config enables, with dependencies blocking in scheduled mode', () => {
    const root = tempRepo({
      'package.json': '{}',
      [CONFIG_FILE]: JSON.stringify({
        preset: 'worker',
        coverage: { enabled: false },
        lint: { enabled: false },
        duplication: { enabled: false },
        fileSize: { enabled: false },
        audit: { enabled: false },
      }),
    });
    const { exec } = fakeExec({ outdated: () => ok(JSON.stringify({ zod: { current: '1.0.0', wanted: '1.0.1' } }), 1), view: () => ok('{}') });
    expect(run(input(root, [], exec).args).exitCode).toBe(0);
    expect(run(input(root, ['--mode=scheduled'], exec).args).exitCode).toBe(1);
  });

  it('keeps a metric it does not measure when the baseline is refrozen', () => {
    const root = repo({ [BASELINE_FILE]: JSON.stringify({ docs: { undocumented: 4 } }) });
    run(input(root, ['--update-baseline']).args);
    expect(JSON.parse(readFileSync(path.join(root, BASELINE_FILE), 'utf8')).docs).toEqual({ undocumented: 4 });
  });

  it('runs extra checks and the audit from the config', () => {
    const root = repo({
      [CONFIG_FILE]: JSON.stringify({
        preset: 'worker',
        coverage: { enabled: false },
        lint: { enabled: false },
        duplication: { enabled: false },
        fileSize: { enabled: false },
        deps: { enabled: false },
        extraChecks: [{ name: 'Error codes', command: ['node', 'scripts/check.mjs'] }],
      }),
    });
    const { exec } = fakeExec({ 'check.mjs': () => ok(), audit: () => ok('{"vulnerabilities":{}}', 0) });
    const { args, logs } = input(root, [], exec);
    expect(run(args).exitCode).toBe(0);
    expect(logs.join('\n')).toContain('Error codes: ok');
  });

  it('freezes and checks the opt-in metrics: docs, type escapes, strictness and the diff floor', () => {
    const config = {
      preset: 'worker',
      lint: { enabled: false },
      duplication: { enabled: false },
      fileSize: { enabled: false },
      deps: { enabled: false },
      audit: { enabled: false },
      coverage: { ratchet: false, diff: { floor: 80 } },
      docs: { enabled: true },
      typeEscapes: { enabled: true, paths: ['src'] },
      strictness: { enabled: true },
    };
    const root = repo({
      [CONFIG_FILE]: JSON.stringify(config),
      'tsconfig.json': '{ "compilerOptions": { "strict": true }, "include": ["src"] }',
      'src/a.ts': '/** Adds. */\nexport function add(a: number) {\n  return a as unknown as number;\n}\n',
      'coverage/coverage-final.json': '{}',
    });
    const exec = (lsFiles: string) =>
      fakeExec({
        'ls-files': () => ok(lsFiles),
        'merge-base': () => ok('base1\n'),
        diff: () => ok(''),
      }).exec;

    expect(run(input(root, ['--update-baseline'], exec('src/a.ts\0tsconfig.json\0')).args).exitCode).toBe(0);
    const baseline = JSON.parse(readFileSync(path.join(root, BASELINE_FILE), 'utf8'));
    expect(baseline.docs).toEqual({ undocumented: 0, maxLines: 8, oversized: 0 });
    expect(baseline.typeEscapes).toEqual({ total: 1, suppressions: 0, counts: { asUnknownAs: 1 } });

    const clean = input(root, [], exec('src/a.ts\0tsconfig.json\0'));
    expect(run(clean.args).exitCode).toBe(0);
    const log = clean.logs.join('\n');
    expect(log).toContain('| Diff coverage | nothing | floor 80% |');
    expect(log).toContain('informational, the diff floor decides');
    expect(log).toContain('TypeScript strictness: strict on across 1 tsconfig(s)');

    writeFileSync(path.join(root, 'src', 'b.ts'), 'export function bad(x: unknown) {\n  return x as any;\n}\n');
    const dirty = input(root, [], exec('src/a.ts\0src/b.ts\0tsconfig.json\0'));
    expect(run(dirty.args).exitCode).toBe(1);
    expect(dirty.logs.join('\n')).toContain('Undocumented exports increased: 1 > baseline 0');
    expect(dirty.logs.join('\n')).toContain('asAny 0→1');
  });
});

describe('renderSummary', () => {
  it('puts advisory findings last, in their own section, and states the mode', () => {
    const text = renderSummary(
      [
        { metric: 'A', current: '1', baseline: '1', findings: [{ metric: 'A', level: 'advisory', message: 'watch out' }] },
        { metric: 'B', current: '1', baseline: '1', findings: [{ metric: 'B', level: 'pass', message: 'fine' }] },
      ],
      'scheduled',
    );
    expect(text).toContain('Mode: **scheduled**');
    expect(text.indexOf('fine')).toBeLessThan(text.indexOf('advisory finding'));
    expect(text.trimEnd().endsWith('watch out')).toBe(true);
  });
});
