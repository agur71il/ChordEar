# Copilot instructions – ChordEar

## Testing policy (always)

Testing must always be parallelized to keep the feedback loop fast:

- **Use multiple agents for verification.** When validating a change, split independent test work across
  several agents running at the same time (for example: one agent per area – `core`, `functions`, `web`
  unit tests, live smoke tests, and the Playwright e2e projects), instead of running everything in one sequence.
  Each agent must report pass/fail with the failing output.
- **Run independent checks concurrently.** `npm run verify` runs typecheck, lint, unit tests, build and the
  e2e suite at the same time (`tools/check-parallel.mjs`). Use `npm run check` when e2e is not needed.
- **Agents must not share build output.** The e2e suite builds into `web/dist-e2e` and serves it on its own
  port, so it can run while `npm run build` (→ `web/dist`) runs elsewhere. Don't point two concurrent runs at
  the same output folder or port.
- **CI mirrors this:** unit checks and one e2e job per device project run as parallel GitHub Actions jobs.
- Never commit or deploy unless every parallel check passed.
