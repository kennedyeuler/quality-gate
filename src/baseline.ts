import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

/** Where every repo keeps its frozen numbers. */
export const BASELINE_FILE = path.join('.quality', 'baseline.json');

const coverageSchema = z.object({
  lines: z.number(),
  statements: z.number(),
  functions: z.number(),
  branches: z.number(),
});
const lintSchema = z.object({ errors: z.number(), warnings: z.number(), total: z.number() });
const duplicationSchema = z.object({ percentage: z.number(), clones: z.number() });
const fileSizeSchema = z.object({ limit: z.number(), grandfathered: z.record(z.string(), z.number()) });
const docsSchema = z.object({ undocumented: z.number(), maxLines: z.number().optional(), oversized: z.number().optional() });
const typeEscapesSchema = z.object({ total: z.number(), suppressions: z.number(), counts: z.record(z.string(), z.number()) });

/**
 * The baseline file. Loose on purpose: keys this package does not measure (`scanDirs`,
 * or anything a repo added) must survive a `--update-baseline` instead of being dropped.
 * `coverage` and `lint` may be null (a repo with no tests or no linter froze them that
 * way). `docs` and `typeEscapes` keep the shape the per-repo gates already wrote.
 */
export const baselineSchema = z.looseObject({
  generatedAt: z.string().optional(),
  coverage: coverageSchema.nullable().optional(),
  lint: lintSchema.nullable().optional(),
  duplication: duplicationSchema.optional(),
  fileSize: fileSizeSchema.optional(),
  docs: docsSchema.optional(),
  typeEscapes: typeEscapesSchema.optional(),
});

export type Baseline = z.infer<typeof baselineSchema>;
export type CoverageNumbers = z.infer<typeof coverageSchema>;
export type LintNumbers = z.infer<typeof lintSchema>;
export type DuplicationNumbers = z.infer<typeof duplicationSchema>;
export type FileSizeBaseline = z.infer<typeof fileSizeSchema>;
export type DocsBaseline = z.infer<typeof docsSchema>;
export type TypeEscapesBaseline = z.infer<typeof typeEscapesSchema>;

/** Reads `.quality/baseline.json`, or null when the repo has none yet. */
export function readBaseline(root: string): Baseline | null {
  let text: string;
  try {
    text = readFileSync(path.join(root, BASELINE_FILE), 'utf8');
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null;
    throw err;
  }
  return baselineSchema.parse(JSON.parse(text));
}

/**
 * Freezes freshly measured numbers on top of the previous baseline.
 *
 * Keys this package does not measure are carried over unchanged (see `baselineSchema`).
 * A metric that is turned off in the config keeps its old frozen value rather than
 * disappearing, so turning it back on later still has something to compare against.
 */
export function mergeBaseline(previous: Baseline | null, measured: Partial<Baseline>, now: Date): Baseline {
  const merged: Baseline = { ...(previous ?? {}) };
  for (const [key, value] of Object.entries(measured)) {
    if (value !== undefined) merged[key] = value;
  }
  merged.generatedAt = now.toISOString();
  return merged;
}

/** Writes the baseline with a trailing newline, creating `.quality/` if needed. */
export function writeBaseline(root: string, baseline: Baseline): void {
  const file = path.join(root, BASELINE_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(baseline, null, 2)}\n`);
}
