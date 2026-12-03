import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

/** The config file every consuming repo keeps at its root. */
export const CONFIG_FILE = 'quality-gate.config.json';

/**
 * Project types. A preset only decides WHERE to look; WHAT is measured and what blocks
 * is the same for every repo, which is the point of one shared gate.
 */
export const PRESETS = ['worker', 'web', 'fullstack', 'node-lib'] as const;
export type Preset = (typeof PRESETS)[number];

const DEFAULT_SOURCE_DIRS: Record<Preset, readonly string[]> = {
  worker: ['src'],
  web: ['src'],
  fullstack: ['src', 'app'],
  'node-lib': ['src'],
};

/**
 * Spelled out, never as `**\/*.{test,spec}.{ts,tsx}`: jscpd splits `--ignore` on commas,
 * so a brace list breaks into fragments that match nothing and the tests are counted.
 * On one real repo the brace form reported 1.31% and 241 clones, and spelled out 0.68% and
 * 79 clones: 111 of the 190 files in the report were tests.
 */
const TEST_AND_MIGRATION_GLOBS = ['**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts', '**/*.spec.tsx', '**/migrations/**'];

/** A jscpd ignore glob: no comma, since jscpd splits the flag on commas (see above). */
const ignoreGlob = z.string().min(1).refine((g) => !g.includes(','), {
  message: 'jscpd splits --ignore on commas, so a glob with a comma (like a {a,b} brace list) silently matches nothing; list each glob separately',
});

const extension = z.string().regex(/^\.[a-z0-9]+$/);

const holdEntry = z.string().min(1, 'a HOLD entry needs a written reason');
const allowEntry = z
  .object({
    why: z.string().min(1, 'an audit allowlist entry needs a written reason'),
    nodes: z.array(z.string()).min(1).optional(),
  })
  .strict();

const extraCheck = z
  .object({
    name: z.string().min(1),
    command: z.array(z.string()).min(1),
    blocking: z.boolean().default(true),
  })
  .strict();

/** The file as written by a person: everything but the preset is optional. */
const rawConfigSchema = z
  .object({
    preset: z.enum(PRESETS),
    sourceDirs: z.array(z.string()).min(1).optional(),
    coverage: z
      .object({
        enabled: z.boolean().optional(),
        summaryPath: z.string().optional(),
        ratchet: z.boolean().optional(),
        diff: z
          .object({
            floor: z.number().min(0).max(100),
            base: z.array(z.string().min(1)).min(1).optional(),
            reportPath: z.string().optional(),
            exclude: z.array(z.string().min(1)).optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .refine((c) => c.ratchet !== false || c.diff !== undefined, {
        message: 'coverage.ratchet false needs coverage.diff, or nothing would gate coverage',
      })
      .optional(),
    lint: z
      .object({
        enabled: z.boolean().optional(),
        mode: z.enum(['ratchet', 'zero']).optional(),
        paths: z.array(z.string()).min(1).optional(),
      })
      .strict()
      .optional(),
    duplication: z
      .object({
        enabled: z.boolean().optional(),
        paths: z.array(z.string()).min(1).optional(),
        pattern: z.string().optional(),
        ignore: z.array(ignoreGlob).optional(),
      })
      .strict()
      .optional(),
    fileSize: z
      .object({
        enabled: z.boolean().optional(),
        paths: z.array(z.string()).min(1).optional(),
        limit: z.number().int().positive().optional(),
        blocking: z.boolean().optional(),
        extensions: z.array(extension).min(1).optional(),
      })
      .strict()
      .optional(),
    deps: z
      .object({
        enabled: z.boolean().optional(),
        cooldownDays: z.number().int().min(0).optional(),
        hold: z.record(z.string(), holdEntry).optional(),
      })
      .strict()
      .optional(),
    audit: z
      .object({
        enabled: z.boolean().optional(),
        allow: z.record(z.string(), allowEntry).optional(),
      })
      .strict()
      .optional(),
    docs: z
      .object({
        enabled: z.boolean().optional(),
        paths: z.array(z.string()).min(1).optional(),
        extensions: z.array(extension).min(1).optional(),
        maxLines: z.number().int().positive().optional(),
        size: z
          .object({
            enabled: z.boolean().optional(),
            paths: z.array(z.string()).min(1).optional(),
            extensions: z.array(extension).min(1).optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    typeEscapes: z
      .object({
        enabled: z.boolean().optional(),
        paths: z.array(z.string()).min(1).optional(),
        extensions: z.array(extension).min(1).optional(),
      })
      .strict()
      .optional(),
    strictness: z
      .object({
        enabled: z.boolean().optional(),
        dirs: z.array(z.string()).min(1).optional(),
        uncheckedByDesign: z.record(z.string(), z.string().min(1, 'an unchecked dir needs a written reason')).optional(),
      })
      .strict()
      .optional(),
    extraChecks: z.array(extraCheck).optional(),
  })
  .strict();

export type RawConfig = z.input<typeof rawConfigSchema>;

/** One audit allowlist entry: why it is accepted, and optionally which install paths. */
export interface AllowEntry {
  why: string;
  nodes?: string[];
}

/** A repo-specific check the gate runs as-is, e.g. a scan that every error code has copy. */
export interface ExtraCheck {
  name: string;
  command: string[];
  blocking: boolean;
}

/** The config after the preset filled every gap. Nothing here is optional. */
export interface ResolvedConfig {
  preset: Preset;
  coverage: {
    enabled: boolean;
    summaryPath: string;
    ratchet: boolean;
    diff: { floor: number; base: string[]; reportPath: string; exclude: string[] } | null;
  };
  lint: { enabled: boolean; mode: 'ratchet' | 'zero'; paths: string[] };
  duplication: { enabled: boolean; paths: string[]; pattern: string; ignore: string[] };
  fileSize: { enabled: boolean; paths: string[]; limit: number; blocking: boolean; extensions: string[] };
  deps: { enabled: boolean; cooldownDays: number; hold: Record<string, string> };
  audit: { enabled: boolean; allow: Record<string, AllowEntry> };
  docs: {
    enabled: boolean;
    paths: string[];
    extensions: string[];
    maxLines: number;
    size: { enabled: boolean; paths: string[]; extensions: string[] };
  };
  typeEscapes: { enabled: boolean; paths: string[]; extensions: string[] };
  strictness: { enabled: boolean; dirs: string[]; uncheckedByDesign: Record<string, string> };
  extraChecks: ExtraCheck[];
}

/**
 * Validates a parsed config and fills it from its preset.
 *
 * Unknown keys are rejected (`strict`), so a typo like `fileSzie` is an error instead of
 * a setting that silently does nothing. Each metric has its own `paths` because the
 * repos disagree on them (one may lint `src app` but size-check `src app/src`);
 * `sourceDirs` is only the default for all three.
 *
 * File size defaults to 1000 lines and advisory: when it blocked at 500, its first real
 * hit produced an exception in the baseline, not a split file. A repo may still opt into
 * `blocking: true`.
 */
export function resolveConfig(input: unknown): ResolvedConfig {
  const raw = rawConfigSchema.parse(input);
  const sourceDirs = raw.sourceDirs ?? [...DEFAULT_SOURCE_DIRS[raw.preset]];
  const allow: Record<string, AllowEntry> = {};
  for (const [id, entry] of Object.entries(raw.audit?.allow ?? {})) {
    allow[id] = entry.nodes ? { why: entry.why, nodes: entry.nodes } : { why: entry.why };
  }
  return {
    preset: raw.preset,
    coverage: {
      enabled: raw.coverage?.enabled ?? true,
      summaryPath: raw.coverage?.summaryPath ?? 'coverage/coverage-summary.json',
      ratchet: raw.coverage?.ratchet ?? true,
      diff: raw.coverage?.diff
        ? {
            floor: raw.coverage.diff.floor,
            base: raw.coverage.diff.base ?? ['origin/main', 'main'],
            reportPath: raw.coverage.diff.reportPath ?? 'coverage/coverage-final.json',
            exclude: raw.coverage.diff.exclude ?? [],
          }
        : null,
    },
    lint: {
      enabled: raw.lint?.enabled ?? true,
      mode: raw.lint?.mode ?? 'ratchet',
      paths: raw.lint?.paths ?? sourceDirs,
    },
    duplication: {
      enabled: raw.duplication?.enabled ?? true,
      paths: raw.duplication?.paths ?? sourceDirs,
      pattern: raw.duplication?.pattern ?? '**/*.{ts,tsx}',
      ignore: raw.duplication?.ignore ?? TEST_AND_MIGRATION_GLOBS,
    },
    fileSize: {
      enabled: raw.fileSize?.enabled ?? true,
      paths: raw.fileSize?.paths ?? sourceDirs,
      limit: raw.fileSize?.limit ?? 1000,
      blocking: raw.fileSize?.blocking ?? false,
      extensions: raw.fileSize?.extensions ?? ['.ts', '.tsx'],
    },
    deps: {
      enabled: raw.deps?.enabled ?? true,
      cooldownDays: raw.deps?.cooldownDays ?? 14,
      hold: raw.deps?.hold ?? {},
    },
    audit: { enabled: raw.audit?.enabled ?? true, allow },
    docs: {
      enabled: raw.docs?.enabled ?? false,
      paths: raw.docs?.paths ?? ['src'],
      extensions: raw.docs?.extensions ?? ['.ts'],
      maxLines: raw.docs?.maxLines ?? 8,
      size: {
        enabled: raw.docs?.size?.enabled ?? true,
        paths: raw.docs?.size?.paths ?? sourceDirs,
        extensions: raw.docs?.size?.extensions ?? ['.ts', '.tsx'],
      },
    },
    typeEscapes: {
      enabled: raw.typeEscapes?.enabled ?? false,
      paths: raw.typeEscapes?.paths ?? [...new Set([...sourceDirs, 'test', 'scripts'])],
      extensions: raw.typeEscapes?.extensions ?? ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'],
    },
    strictness: {
      enabled: raw.strictness?.enabled ?? false,
      dirs: raw.strictness?.dirs ?? sourceDirs,
      uncheckedByDesign: raw.strictness?.uncheckedByDesign ?? {},
    },
    extraChecks: (raw.extraChecks ?? []).map((c) => ({ name: c.name, command: c.command, blocking: c.blocking ?? true })),
  };
}

/**
 * Reads and resolves `quality-gate.config.json` from `root`.
 *
 * A missing file is an error, not a default: guessing the preset would measure the
 * wrong directories and report a clean run having checked nothing.
 */
export function loadConfig(root: string): ResolvedConfig {
  const file = path.join(root, CONFIG_FILE);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new Error(`${CONFIG_FILE} not found in ${root}. Create it with at least {"preset": "worker"} (or web, fullstack, node-lib).`);
  }
  return resolveConfig(JSON.parse(text));
}
