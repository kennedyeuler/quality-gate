import type { ExtraCheck } from '../config.js';
import type { Exec } from '../exec.js';
import { type MetricResult } from '../findings.js';
/**
 * Runs one repo-specific check from the config, such as a scan that every emitted error
 * code has copy to render it. Exit 0 passes; anything else is a finding whose weight
 * the config sets. `node` as the first word runs under this same Node binary, so the check
 * needs no PATH lookup and no shell.
 */
export declare function runExtraCheck(exec: Exec, root: string, check: ExtraCheck): MetricResult;
