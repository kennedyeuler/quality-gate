#!/usr/bin/env node
import { realExec } from './exec.js';
import { run } from './run.js';
try {
    const { exitCode } = run({
        root: process.cwd(),
        argv: process.argv.slice(2),
        env: process.env,
        exec: realExec,
        now: new Date(),
        log: (line) => console.log(line),
    });
    process.exitCode = exitCode;
}
catch (err) {
    console.error(`quality-gate: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
}
//# sourceMappingURL=cli.js.map