/**
 * Tests for the tsconfig strictness check. Every other metric counts something that
 * has to be written; `strict: false` needs no spelling and turns `noImplicitAny` off
 * for the whole tree while the lint rule truthfully reports zero explicit `any`. The
 * shapes that matter: the flag off outright, and a family member switched off
 * underneath a `strict: true` that reads fine at a glance.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  STRICT_FAMILY,
  evaluateConfig,
  evaluateStrictness,
  evaluateStrictnessMetric,
  measureStrictness,
  parseJsonc,
  uncoveredDirs,
  type TsConfig,
} from '../src/metrics/strictness.js';
import { fakeExec, ok, tempRepo } from './helpers.js';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('evaluating one config', () => {
  it('passes a config that turns strict on', () => {
    expect(evaluateConfig('tsconfig.json', { compilerOptions: { strict: true } })).toEqual([]);
  });

  it('fails strict: false, saying what it means rather than naming the flag', () => {
    const problems = evaluateConfig('tsconfig.json', { compilerOptions: { strict: false } });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('the compiler is not checking');
  });

  it.each(STRICT_FAMILY)('fails %s: false, even under strict: true', (flag) => {
    const problems = evaluateConfig('tsconfig.json', { compilerOptions: { strict: true, [flag]: false } });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('underneath');
  });

  it('allows a family flag set to true redundantly', () => {
    expect(evaluateConfig('tsconfig.json', { compilerOptions: { strict: true, strictNullChecks: true } })).toEqual([]);
  });

  it('does not object to skipLibCheck, which only silences other people\'s .d.ts files', () => {
    expect(evaluateConfig('tsconfig.json', { compilerOptions: { strict: true, skipLibCheck: true } })).toEqual([]);
  });

  it('fails ignoreDeprecations, which suppresses errors rather than fixing them', () => {
    expect(evaluateConfig('tsconfig.json', { compilerOptions: { strict: true, ignoreDeprecations: '5.0' } })).toHaveLength(1);
  });

  it('names several problems in one config rather than stopping at the first', () => {
    const problems = evaluateConfig('tsconfig.json', { compilerOptions: { strict: false, noImplicitAny: false, noImplicitThis: false } });
    expect(problems).toHaveLength(3);
  });

  it('treats a config with no compilerOptions as fine, since inheriting is the normal case', () => {
    expect(evaluateConfig('tsconfig.build.json', { include: ['src'] })).toEqual([]);
  });
});

describe('evaluating the whole set', () => {
  it('passes when the root turns strict on and the child only extends it', () => {
    const { problems, strictOn } = evaluateStrictness(
      [
        ['tsconfig.json', { compilerOptions: { strict: true } }],
        ['tsconfig.dom.json', { extends: './tsconfig.json', compilerOptions: { lib: ['DOM'] } }],
      ],
      [],
      {},
    );
    expect(problems).toEqual([]);
    expect(strictOn).toBe(true);
  });

  it('fails when nothing asserts strict, rather than passing by silence', () => {
    // `strict` defaults to off in tsc, so a config that never mentions it is not strict.
    const { problems } = evaluateStrictness([['tsconfig.json', { compilerOptions: { target: 'ES2022' } }]], [], {});
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('absence of');
  });

  it('fails when there is no tsconfig at all', () => {
    expect(evaluateStrictness([], [], {}).problems[0]).toContain('no tsconfig found');
  });

  it('catches a child that overrides a strict root permissively', () => {
    const { problems } = evaluateStrictness(
      [
        ['tsconfig.json', { compilerOptions: { strict: true } }],
        ['tsconfig.dom.json', { compilerOptions: { noImplicitAny: false } }],
      ],
      [],
      {},
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('tsconfig.dom.json');
  });
});

describe('directories no program includes', () => {
  // Checking the flags says nothing about whether the files are in a program at all:
  // a test folder outside every `include` is type-checked only where src imports it.
  const strict: Array<[string, TsConfig]> = [['tsconfig.json', { compilerOptions: { strict: true }, include: ['src/**/*', 'test/**/*'] }]];

  it('reports a scanned dir that no include reaches', () => {
    const { problems } = evaluateStrictness(strict, ['src', 'test', 'worker'], {});
    expect(problems).toEqual(['worker/ is in no tsconfig `include`, so it is not type-checked at all']);
  });

  it('passes the dirs that an include does reach', () => {
    expect(evaluateStrictness(strict, ['src', 'test'], {}).problems).toEqual([]);
  });

  it('treats a declared exemption as information, with its reason, not a failure', () => {
    const { problems, unchecked } = evaluateStrictness(strict, ['src', 'test', 'scripts'], { scripts: 'tooling in .mjs with JSDoc' });
    expect(problems).toEqual([]);
    expect(unchecked).toEqual(['scripts (tooling in .mjs with JSDoc)']);
  });

  it('reports the uncovered dirs directly, so the matching is testable alone', () => {
    expect(uncoveredDirs(['src', 'test', 'app'], [['tsconfig.json', { include: ['src/**'] }]])).toEqual(['test', 'app']);
  });

  it('counts nothing as covered when no config has an include, rather than guessing', () => {
    expect(uncoveredDirs(['src'], [['tsconfig.json', { compilerOptions: { strict: true } }]])).toEqual(['src']);
  });

  it('matches by leading segment, so a nested include still counts', () => {
    const configs: Array<[string, TsConfig]> = [['tsconfig.json', { compilerOptions: { strict: true }, include: ['frontend/src/**/*'] }]];
    expect(evaluateStrictness(configs, ['frontend/src'], {}).problems).toEqual([]);
  });
});

describe('parseJsonc', () => {
  it('reads the comments and trailing commas tsconfig allows', () => {
    const text = ['{', '  // line comment', '  "compilerOptions": { "strict": true, /* block */ },', '  "include": ["src/**/*",],', '}'].join('\n');
    expect(parseJsonc(text)).toEqual({ compilerOptions: { strict: true }, include: ['src/**/*'] });
  });

  it('keeps comment markers that sit inside strings', () => {
    expect(parseJsonc('{"include": ["src/**/*", "a//b"], "x": "\\"/*"}')).toEqual({ include: ['src/**/*', 'a//b'], x: '"/*' });
  });

  it('throws on text that is still not JSON', () => {
    expect(() => parseJsonc('{ strict: true }')).toThrow();
  });
});

describe('measureStrictness', () => {
  it('reads every tsconfig git lists, skipping dependencies and dot-folders', () => {
    const root = tempRepo({
      'tsconfig.json': '{ "compilerOptions": { "strict": true }, "include": ["src"] }',
      'app/tsconfig.json': '{ // inherits\n "compilerOptions": { "noImplicitAny": false } }',
      '.claude/worktrees/x/tsconfig.json': '{ "compilerOptions": { "strict": false } }',
      src: '',
    });
    const listed = 'tsconfig.json\0app/tsconfig.json\0.claude/worktrees/x/tsconfig.json\0node_modules/a/tsconfig.json\0src/a.ts\0';
    const { exec } = fakeExec({ 'ls-files': () => ok(listed) });
    const result = measureStrictness(exec, root, { dirs: ['src', 'missing'], uncheckedByDesign: {} });
    expect(result.count).toBe(2);
    expect(result.problems).toEqual(['app/tsconfig.json: "noImplicitAny": false, switched off underneath `strict`']);
  });

  it('treats an unparseable tsconfig as a problem, not a skip', () => {
    const root = tempRepo({ 'tsconfig.json': '{ "compilerOptions": { "strict": true } }', 'bad/tsconfig.json': '{ nope' });
    const { exec } = fakeExec({ 'ls-files': () => ok('tsconfig.json\0bad/tsconfig.json\0') });
    const { problems } = measureStrictness(exec, root, { dirs: [], uncheckedByDesign: {} });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^bad\/tsconfig\.json: /);
  });

  it("passes on this package's own config", () => {
    const { exec } = fakeExec({ 'ls-files': () => ok('tsconfig.json\0tsconfig.build.json\0') });
    expect(measureStrictness(exec, repo, { dirs: ['src', 'test'], uncheckedByDesign: {} }).problems).toEqual([]);
  });
});

describe('evaluateStrictnessMetric', () => {
  it('blocks on every problem, listing each, rather than ratcheting a count', () => {
    const r = evaluateStrictnessMetric({ problems: ['a', 'b'], strictOn: false, unchecked: [], count: 1 });
    expect(r.findings.map((f) => [f.level, f.message])).toEqual([
      ['blocking', 'TypeScript strictness: 2 problem(s) across 1 tsconfig(s)'],
      ['blocking', '  a'],
      ['blocking', '  b'],
    ]);
  });

  it('passes, and says out loud which dirs are unchecked by design', () => {
    const r = evaluateStrictnessMetric({ problems: [], strictOn: true, unchecked: ['scripts (tooling)'], count: 2 });
    expect(r.findings.map((f) => f.level)).toEqual(['pass', 'pass']);
    expect(r.findings[1]?.message).toBe('Not type-checked by design: scripts (tooling)');
  });
});

// The package's own tsconfig is read above through measureStrictness; reading it here
// too keeps the test honest if that config ever grows comments.
it('the package tsconfig parses as JSONC', () => {
  expect(parseJsonc(readFileSync(join(repo, 'tsconfig.json'), 'utf8'))).toMatchObject({ compilerOptions: { strict: true } });
});
