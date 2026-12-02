import type { DuplicationNumbers } from '../baseline.js';
import { type Exec } from '../exec.js';
import { type MetricResult } from '../findings.js';
export interface DuplicationTarget {
    paths: readonly string[];
    pattern: string;
    ignore: readonly string[];
}
/**
 * Runs the repo's jscpd and reads its JSON report.
 *
 * The old report is deleted first, so a stale one from an earlier run can never be read
 * as this run's answer. A missing report afterwards throws instead of returning 0%, which
 * would pass having measured nothing. `--threshold 100` keeps jscpd from failing on clones itself; the ratchet
 * below is the judge.
 */
export declare function measureDuplication(exec: Exec, root: string, target: DuplicationTarget): DuplicationNumbers;
/**
 * Both the percentage and the clone count may not grow.
 *
 * The percentage is a ratio: a change that adds unique code lowers it and hands the next
 * change room to add real clones while still reading under the frozen figure. The clone
 * count has no such slack.
 */
export declare function evaluateDuplication(current: DuplicationNumbers, baseline: DuplicationNumbers | undefined): MetricResult;
