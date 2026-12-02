import type { Mode } from './args.js';
import { type MetricResult } from './findings.js';
/**
 * The summary the CI posts on the pull request and prints in the log.
 *
 * Advisory findings go last, in their own section, after the verdict: a warning
 * interleaved mid-log is ignored within weeks. The mode is stated at the top so nobody reads a pull
 * request run as "dependencies are clean" when they were only warned about.
 */
export declare function renderSummary(results: readonly MetricResult[], mode: Mode): string;
