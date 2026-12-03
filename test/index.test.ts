/**
 * The public entry is a contract with repos that import from it, so what it
 * exports is pinned here and not only in the module that defines it.
 */
import { describe, expect, it } from 'vitest';
import { stripCode } from '../src/index.js';

describe('the public entry', () => {
  it('exports stripCode, which keeps the code and blanks comments and strings', () => {
    const code = stripCode('const a = "as unknown as"; // any\nconst b = 1;');
    expect(code).toContain('const b = 1;');
    expect(code).not.toContain('as unknown as');
    expect(code).not.toContain('any');
  });
});
