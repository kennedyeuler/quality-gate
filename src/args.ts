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

const MODES: readonly Mode[] = ['pr', 'scheduled'];

/**
 * Parses the gate's flags. Every surprise is a hard error: an unknown flag or a typo in
 * `--mode` silently falling back to a default is how a gate quietly stops gating. The
 * mode is a flag and never an environment variable, so it is visible in the workflow
 * file instead of something anyone can export to dodge a check.
 */
export function parseArgs(argv: readonly string[]): CliArgs {
  let updateBaseline = false;
  let mode: Mode | null = null;
  for (const arg of argv) {
    if (arg === '--update-baseline') {
      updateBaseline = true;
      continue;
    }
    if (arg.startsWith('--mode=')) {
      if (mode !== null) throw new Error('--mode passed more than once; pass it exactly once.');
      const value = arg.slice('--mode='.length);
      const known = MODES.find((m) => m === value);
      if (!known) throw new Error(`Invalid --mode ${JSON.stringify(value)}: must be one of ${MODES.map((m) => `--mode=${m}`).join(', ')}.`);
      mode = known;
      continue;
    }
    throw new Error(`Unknown argument ${JSON.stringify(arg)}. Known: --update-baseline, --mode=pr, --mode=scheduled.`);
  }
  return { updateBaseline, mode: mode ?? 'pr' };
}
