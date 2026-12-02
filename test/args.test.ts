import { describe, expect, it } from 'vitest';
import { parseArgs } from '../src/args.js';

describe('parseArgs', () => {
  it('defaults to a pull request check', () => {
    expect(parseArgs([])).toEqual({ updateBaseline: false, mode: 'pr' });
  });

  it('reads --update-baseline and both modes', () => {
    expect(parseArgs(['--update-baseline'])).toEqual({ updateBaseline: true, mode: 'pr' });
    expect(parseArgs(['--mode=scheduled'])).toEqual({ updateBaseline: false, mode: 'scheduled' });
    expect(parseArgs(['--mode=pr'])).toEqual({ updateBaseline: false, mode: 'pr' });
  });

  it('refuses a mode typo instead of falling back to a default', () => {
    expect(() => parseArgs(['--mode=schedule'])).toThrow(/Invalid --mode/);
    expect(() => parseArgs(['--mode='])).toThrow(/Invalid --mode/);
  });

  it('refuses a mode given twice and any unknown flag', () => {
    expect(() => parseArgs(['--mode=pr', '--mode=scheduled'])).toThrow(/more than once/);
    expect(() => parseArgs(['--deps=advisory'])).toThrow(/Unknown argument/);
  });
});
