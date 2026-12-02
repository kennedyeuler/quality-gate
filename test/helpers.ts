import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Exec, ExecOptions, ExecResult } from '../src/exec.js';

/** A throwaway directory with the given files, paths relative to it. */
export function tempRepo(files: Record<string, string> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'qg-'));
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

/** Installs a fake package with a CLI entry, so resolvePackageBin finds it. */
export function fakePackage(root: string, name: string, bin: string | Record<string, string> = 'bin/cli.js'): void {
  const dir = path.join(root, 'node_modules', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', bin }));
}

export interface Call {
  command: string;
  args: readonly string[];
  options: ExecOptions;
}

export const ok = (stdout = '', status: number | null = 0): ExecResult => ({ status, stdout, stderr: '' });

/**
 * A fake Exec that answers by the first argument that matches a key (e.g. "outdated",
 * "ls-files"), records every call, and fails the test loudly on anything unexpected.
 */
export function fakeExec(answers: Record<string, (call: Call) => ExecResult>): { exec: Exec; calls: Call[] } {
  const calls: Call[] = [];
  const exec: Exec = (command, args, options) => {
    const call = { command, args, options };
    calls.push(call);
    const words = [command, ...args];
    const key = Object.keys(answers).find((k) => words.some((w) => w === k || w.endsWith(`/${k}`) || w.endsWith(`\\${k}`)));
    const answer = key === undefined ? undefined : answers[key];
    if (!answer) throw new Error(`unexpected command: ${words.join(' ')}`);
    return answer(call);
  };
  return { exec, calls };
}
