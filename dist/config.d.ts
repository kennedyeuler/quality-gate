import { z } from 'zod';
/** The config file every consuming repo keeps at its root. */
export declare const CONFIG_FILE = "quality-gate.config.json";
/**
 * Project types. A preset only decides WHERE to look; WHAT is measured and what blocks
 * is the same for every repo, which is the point of one shared gate.
 */
export declare const PRESETS: readonly ["worker", "web", "fullstack", "node-lib"];
export type Preset = (typeof PRESETS)[number];
/** The file as written by a person: everything but the preset is optional. */
declare const rawConfigSchema: z.ZodObject<{
    preset: z.ZodEnum<{
        worker: "worker";
        web: "web";
        fullstack: "fullstack";
        "node-lib": "node-lib";
    }>;
    sourceDirs: z.ZodOptional<z.ZodArray<z.ZodString>>;
    coverage: z.ZodOptional<z.ZodObject<{
        enabled: z.ZodOptional<z.ZodBoolean>;
        summaryPath: z.ZodOptional<z.ZodString>;
        ratchet: z.ZodOptional<z.ZodBoolean>;
        diff: z.ZodOptional<z.ZodObject<{
            floor: z.ZodNumber;
            base: z.ZodOptional<z.ZodArray<z.ZodString>>;
            reportPath: z.ZodOptional<z.ZodString>;
            exclude: z.ZodOptional<z.ZodArray<z.ZodString>>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    lint: z.ZodOptional<z.ZodObject<{
        enabled: z.ZodOptional<z.ZodBoolean>;
        mode: z.ZodOptional<z.ZodEnum<{
            ratchet: "ratchet";
            zero: "zero";
        }>>;
        paths: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    duplication: z.ZodOptional<z.ZodObject<{
        enabled: z.ZodOptional<z.ZodBoolean>;
        paths: z.ZodOptional<z.ZodArray<z.ZodString>>;
        pattern: z.ZodOptional<z.ZodString>;
        ignore: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    fileSize: z.ZodOptional<z.ZodObject<{
        enabled: z.ZodOptional<z.ZodBoolean>;
        paths: z.ZodOptional<z.ZodArray<z.ZodString>>;
        limit: z.ZodOptional<z.ZodNumber>;
        blocking: z.ZodOptional<z.ZodBoolean>;
        extensions: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    deps: z.ZodOptional<z.ZodObject<{
        enabled: z.ZodOptional<z.ZodBoolean>;
        cooldownDays: z.ZodOptional<z.ZodNumber>;
        hold: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    }, z.core.$strict>>;
    audit: z.ZodOptional<z.ZodObject<{
        enabled: z.ZodOptional<z.ZodBoolean>;
        allow: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodObject<{
            why: z.ZodString;
            nodes: z.ZodOptional<z.ZodArray<z.ZodString>>;
        }, z.core.$strict>>>;
    }, z.core.$strict>>;
    docs: z.ZodOptional<z.ZodObject<{
        enabled: z.ZodOptional<z.ZodBoolean>;
        paths: z.ZodOptional<z.ZodArray<z.ZodString>>;
        extensions: z.ZodOptional<z.ZodArray<z.ZodString>>;
        maxLines: z.ZodOptional<z.ZodNumber>;
        size: z.ZodOptional<z.ZodObject<{
            enabled: z.ZodOptional<z.ZodBoolean>;
            paths: z.ZodOptional<z.ZodArray<z.ZodString>>;
            extensions: z.ZodOptional<z.ZodArray<z.ZodString>>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    typeEscapes: z.ZodOptional<z.ZodObject<{
        enabled: z.ZodOptional<z.ZodBoolean>;
        paths: z.ZodOptional<z.ZodArray<z.ZodString>>;
        extensions: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    strictness: z.ZodOptional<z.ZodObject<{
        enabled: z.ZodOptional<z.ZodBoolean>;
        dirs: z.ZodOptional<z.ZodArray<z.ZodString>>;
        uncheckedByDesign: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    }, z.core.$strict>>;
    extraChecks: z.ZodOptional<z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        command: z.ZodArray<z.ZodString>;
        blocking: z.ZodDefault<z.ZodBoolean>;
    }, z.core.$strict>>>;
}, z.core.$strict>;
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
        diff: {
            floor: number;
            base: string[];
            reportPath: string;
            exclude: string[];
        } | null;
    };
    lint: {
        enabled: boolean;
        mode: 'ratchet' | 'zero';
        paths: string[];
    };
    duplication: {
        enabled: boolean;
        paths: string[];
        pattern: string;
        ignore: string[];
    };
    fileSize: {
        enabled: boolean;
        paths: string[];
        limit: number;
        blocking: boolean;
        extensions: string[];
    };
    deps: {
        enabled: boolean;
        cooldownDays: number;
        hold: Record<string, string>;
    };
    audit: {
        enabled: boolean;
        allow: Record<string, AllowEntry>;
    };
    docs: {
        enabled: boolean;
        paths: string[];
        extensions: string[];
        maxLines: number;
        size: {
            enabled: boolean;
            paths: string[];
            extensions: string[];
        };
    };
    typeEscapes: {
        enabled: boolean;
        paths: string[];
        extensions: string[];
    };
    strictness: {
        enabled: boolean;
        dirs: string[];
        uncheckedByDesign: Record<string, string>;
    };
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
export declare function resolveConfig(input: unknown): ResolvedConfig;
/**
 * Reads and resolves `quality-gate.config.json` from `root`.
 *
 * A missing file is an error, not a default: guessing the preset would measure the
 * wrong directories and report a clean run having checked nothing.
 */
export declare function loadConfig(root: string): ResolvedConfig;
export {};
