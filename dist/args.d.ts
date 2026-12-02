/**
 * `pr`: what a pull request runs. Dependencies and audit only warn.
 * `scheduled`: the weekly run on the default branch. Dependencies and audit block, since
 * that run exists to catch what no pull request caused.
 */
export type Mode = 'pr' | 'scheduled';
export interface CliArgs {
    updateBaseline: boolean;
    mode: Mode;
}
/**
 * Parses the gate's flags. Every surprise is a hard error: an unknown flag or a typo in
 * `--mode` silently falling back to a default is how a gate quietly stops gating. The
 * mode is a flag and never an environment variable, so it is visible in the workflow
 * file instead of something anyone can export to dodge a check.
 */
export declare function parseArgs(argv: readonly string[]): CliArgs;
