import type { CoverageNumbers } from '../baseline.js';
import { type MetricResult } from '../findings.js';
/**
 * Reads the `json-summary` coverage report the repo's own test script wrote.
 *
 * The gate never runs the tests itself: which script produces coverage differs per repo
 * (`test:cov`, `test:coverage`) and the CI runs it as its own step before the gate.
 * Returns null when the file is not there.
 */
export declare function readCoverage(root: string, summaryPath: string): CoverageNumbers | null;
/**
 * Line coverage may not drop below the baseline. A missing report blocks: it means the
 * coverage step did not run, and passing then would hide every coverage drop.
 *
 * With `ratchet` off the repo figure is only recorded and printed, and the diff floor
 * decides. Deleting a well-tested file lowers the repo figure without anything getting worse.
 */
export declare function evaluateCoverage(current: CoverageNumbers | null, baseline: CoverageNumbers | null | undefined, ratchet?: boolean): MetricResult;
