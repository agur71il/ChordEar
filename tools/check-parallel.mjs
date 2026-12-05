// Runs the independent checks (typecheck, lint, unit tests, build) at the same time instead of one after another.
// Output of each task is buffered and printed as a block when it finishes, so logs don't interleave.
import { spawn } from 'node:child_process';

const tasks = [
  ['typecheck', 'npm run typecheck'],
  ['lint', 'npm run lint'],
  ['test', 'npm test'],
  ['build', 'npm run build'],
  // --e2e: also run the Playwright suite (it builds into web/dist-e2e, so it can't clash with the build above).
  ...(process.argv.includes('--e2e') ? [['e2e', 'npm run test:e2e']] : []),
];

const started = Date.now();
const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

function run([name, command]) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(command, { shell: true, env: { ...process.env, FORCE_COLOR: process.env.FORCE_COLOR ?? '1' } });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('close', (code) => {
      const ok = code === 0;
      const header = `${ok ? '✔' : '✖'} ${name} (${seconds(Date.now() - t0)})`;
      // Keep successful runs short; show everything for failures.
      const body = ok ? output.split(/\r?\n/).filter((l) => /Test Files|Tests |built in|\d+ (passed|skipped|flaky)/.test(l)).join('\n') : output;
      console.log(`\n━━ ${header} ━━\n${body.trim()}`);
      resolve({ name, ok });
    });
  });
}

const results = await Promise.all(tasks.map(run));
const failed = results.filter((r) => !r.ok).map((r) => r.name);
console.log(`\n${failed.length ? `✖ failed: ${failed.join(', ')}` : '✔ all checks passed'} in ${seconds(Date.now() - started)}`);
process.exit(failed.length ? 1 : 0);
