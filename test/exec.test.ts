import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { npmInvocation, realExec, resolvePackageBin } from '../src/exec.js';
import { runExtraCheck } from '../src/metrics/extra.js';
import { fakeExec, fakePackage, ok, tempRepo } from './helpers.js';

describe('realExec', () => {
  it('runs a command without a shell and captures its output', () => {
    const result = realExec(process.execPath, ['-e', 'process.stdout.write("hi"); process.exit(3)'], { cwd: process.cwd(), timeoutMs: 10_000 });
    expect(result).toMatchObject({ status: 3, stdout: 'hi' });
  });

  it('reports a binary that does not exist as an error', () => {
    const result = realExec('definitely-not-a-binary-qg', [], { cwd: process.cwd(), timeoutMs: 10_000 });
    expect(result.error).toBeDefined();
  });
});

describe('resolvePackageBin', () => {
  it('finds a string bin and a named bin', () => {
    const root = tempRepo({ 'package.json': '{}' });
    fakePackage(root, 'one', 'cli.js');
    fakePackage(root, 'two', { two: 'bin/two.js' });
    expect(resolvePackageBin(root, 'one')).toBe(path.join(root, 'node_modules', 'one', 'cli.js'));
    expect(resolvePackageBin(root, 'two')).toBe(path.join(root, 'node_modules', 'two', 'bin', 'two.js'));
  });

  it('finds the bin of a package whose exports map hides package.json (jscpd 4.3 does this)', () => {
    const root = tempRepo({ 'package.json': '{}' });
    const dir = path.join(root, 'node_modules', 'hidden');
    mkdirSync(path.join(dir, 'dist'), { recursive: true });
    writeFileSync(path.join(dir, 'dist', 'index.js'), 'module.exports = {};');
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'hidden', version: '1.0.0', main: 'dist/index.js', exports: { '.': './dist/index.js' }, bin: { hidden: './bin/hidden' } }),
    );
    expect(resolvePackageBin(root, 'hidden')).toBe(path.join(dir, 'bin', 'hidden'));
  });

  it('finds a package installed in a parent node_modules, as hoisting leaves it', () => {
    const parent = tempRepo({ 'package.json': '{}' });
    fakePackage(parent, 'hoisted', 'cli.js');
    const child = path.join(parent, 'packages', 'app');
    mkdirSync(child, { recursive: true });
    writeFileSync(path.join(child, 'package.json'), '{}');
    expect(resolvePackageBin(child, 'hoisted')).toBe(path.join(parent, 'node_modules', 'hoisted', 'cli.js'));
  });

  it('returns null for a package that is missing or has no such bin', () => {
    const root = tempRepo({ 'package.json': '{}' });
    fakePackage(root, 'two', { other: 'x.js' });
    expect(resolvePackageBin(root, 'missing')).toBeNull();
    expect(resolvePackageBin(root, 'two')).toBeNull();
  });
});

describe('npmInvocation', () => {
  it('uses the npm that started this process, with no shell', () => {
    expect(npmInvocation({ npm_execpath: '/x/npm-cli.js' }, 'win32')).toEqual({ command: process.execPath, prefix: ['/x/npm-cli.js'] });
  });

  it("ignores pnpm's and yarn's npm_execpath, which would answer in another shape", () => {
    expect(npmInvocation({ npm_execpath: 'C:\\pnpm\\bin\\pnpm.cjs' }, 'win32')).toBeNull();
    expect(npmInvocation({ npm_execpath: '/yarn/bin/yarn.js' }, 'linux')).toEqual({ command: 'npm', prefix: [] });
    expect(npmInvocation({ npm_execpath: 'C:\\nodejs\\node_modules\\npm\\bin\\npm-cli.js' }, 'win32')?.prefix).toEqual([
      'C:\\nodejs\\node_modules\\npm\\bin\\npm-cli.js',
    ]);
  });

  it('falls back to npm on POSIX and gives up on Windows', () => {
    expect(npmInvocation({}, 'linux')).toEqual({ command: 'npm', prefix: [] });
    expect(npmInvocation({}, 'win32')).toBeNull();
    expect(npmInvocation({ npm_execpath: '/x/pnpm' }, 'win32')).toBeNull();
    expect(npmInvocation({ npm_execpath: '/x/not-npm-cli.js' }, 'win32')).toBeNull();
  });
});

describe('runExtraCheck', () => {
  it('passes on exit 0 and runs `node` as this Node binary', () => {
    const { exec, calls } = fakeExec({ 'check.mjs': () => ok('fine') });
    const result = runExtraCheck(exec, '/r', { name: 'Error codes', command: ['node', 'check.mjs'], blocking: true });
    expect(result.findings[0]?.level).toBe('pass');
    expect(calls[0]?.command).toBe(process.execPath);
  });

  it('fails with the last lines of output, at the weight the config sets', () => {
    const { exec } = fakeExec({ 'check.sh': () => ({ status: 1, stdout: 'a\nb', stderr: '' }) });
    const blocking = runExtraCheck(exec, '/r', { name: 'X', command: ['check.sh'], blocking: true });
    expect(blocking.findings[0]).toMatchObject({ level: 'blocking', message: 'X failed: a | b' });
    const advisory = runExtraCheck(exec, '/r', { name: 'X', command: ['check.sh'], blocking: false });
    expect(advisory.findings[0]?.level).toBe('advisory');
  });
});
