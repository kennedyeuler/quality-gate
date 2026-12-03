import type { LintNumbers } from '../baseline.js';
import { type Exec } from '../exec.js';
import { type MetricResult } from '../findings.js';
/**
 * Runs the repo's own ESLint over `paths` and counts errors and warnings.
 *
 * Paths that do not exist are dropped first: ESLint 9 exits 2 on a pattern that matches
 * nothing, and a preset path a repo happens not to have is not a broken linter. Exit 1
 * means "found violations" and still carries the JSON. Any other exit, or output that is
 * not the report, throws: a linter that cannot run must not read as zero violations.
 */
export declare function measureLint(exec: Exec, root: string, paths: readonly string[]): LintNumbers;
/**
 * `ratchet`: violations may not grow past the baseline, for repos with old debt. The error
 * count is ratcheted on its own as well: fixing a warning while adding an error lowers the
 * total and would otherwise pass, trading a cosmetic finding for a real one.
 * `zero`: any violation blocks, which is stricter; meant for a repo that is already clean.
 */
export declare function evaluateLint(mode: 'ratchet' | 'zero', current: LintNumbers, baseline: LintNumbers | null | undefined): MetricResult;
