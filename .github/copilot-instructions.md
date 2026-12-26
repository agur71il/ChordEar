# Copilot instructions – ChordEar

## All platforms (always)

- **Every change must work on all platforms unless the user says otherwise:** desktop browsers (Chrome, Edge,
  Firefox, Safari), Android (Chrome, Samsung Internet), iPhone / iPad (Safari), and the installed app (PWA) on each.
  Check platform-specific behaviour (install, service worker, audio, YouTube player, layout) on Chromium, WebKit and
  Firefox – the e2e device projects plus a targeted Playwright check where needed – and say which platforms were
  verified.

## How to answer the user (always, every chat)

The user writes Hebrew; answer in Hebrew.

- **The final answer is the big item:** put the full answer – findings, numbers and tables – in the final completion
  message, never a one-line summary. Keep the text before it short, so the final item is the main, complete answer.
- **Full answers with tables** when there are numbers, comparisons or several items.
- **Explain simply, step by step**, with a small example or analogy and a table when it helps. When the user asks
  again, explain again from the start in a different, clearer way – never repeat the same sentence.

## Testing policy (always)

Testing must always be parallelized to keep the feedback loop fast:

- **Use multiple agents for verification.** When validating a change, split independent test work across
  several agents running at the same time (for example: one agent per area – `core`, `functions`, `web`
  unit tests and the Playwright e2e projects; never the live smoke tests, see below), instead of running everything in one sequence.
  Each agent must report pass/fail with the failing output.
- **Run independent checks concurrently.** `npm run verify` runs typecheck, lint, unit tests, build and the
  e2e suite at the same time (`tools/check-parallel.mjs`). Use `npm run check` when e2e is not needed.
- **Agents must not share build output.** The e2e suite builds into `web/dist-e2e` and serves it on its own
  port, so it can run while `npm run build` (→ `web/dist`) runs elsewhere. Don't point two concurrent runs at
  the same output folder or port.
- **CI mirrors this:** unit checks and one e2e job per device project run as parallel GitHub Actions jobs.
- Never commit or deploy unless every parallel check passed.

## External sites and the live server (always)

ChordEar uses free sites (Tab4U, Ultimate Guitar, Nagnu, Tavim Lekulam, Unichord, Tabs4Acoustic, LRCLIB, iTunes, YouTube, Wikidata; E-Chords was removed on 2026-12-26 because it blocks the server). All traffic
leaves from our server, so every site sees all users, tests and scripts as **one** client. A burst gets the server
throttled or blocked for everyone (this happened: an 80-song check against the live API got Tab4U to block the
server for hours).

- **Unit and e2e tests never touch the network**: they use fixtures / mocked `fetch` and the demo API. Keep it so.
- **Any check against live sites or APIs needs the user's explicit approval first** - including the live API
  (`chordear.web.app/api/*`), the external sites and `npm run test:smoke`. Not part of the routine checks of every
  version: ask, say what will be called and how many requests, and wait for a yes.
- **No bulk or load checks** against the live API (`chordear.web.app/api/*`) or any external site - not in
  parallel, not in loops over many songs. To evaluate many songs, use saved fixtures, or ask the user first and
  run at most 10 songs, one at a time, at least 10 s apart.
- **Live smoke tests** (`npm run test:smoke`) only when a site adapter changed, one file at a time, never in
  parallel with other live checks, and not in CI.
- **Never run Vitest on a bare path that includes the smoke files** (e.g. `npx vitest run functions/src`): the path
  filter also selects the `smoke` project and calls the live sites. Use `--project functions` (or `npm test`, which
  excludes them). This happened once by mistake (2026-12-12).
- **Outbound requests are rate limited per host** in `functions/src/hostLimiter.ts` (every `getText` /
  `postJson` call). New external sites get a modest entry in `HOST_LIMITS_PER_MINUTE`; never raise limits to
  make a test pass. Chord sites also have a circuit breaker (`adapters/chords/breaker.ts`).
- **Automated / background requests** (scheduled jobs, scripts that pull songs): at most **0.5 requests a minute per
  site on average, never two within 60 s** (`PacedLimiter` in `hostLimiter.ts`). User-facing requests keep the
  per-host limits above. The "Surprise me" pool check (`surpriseJob.ts`, every 30 minutes) asks **each chord site
  for at most one song per round**; lyrics hosts (LRCLIB, iTunes) may be asked a bit more (10–20 s apart), only as
  much as the chord lookups need (user's rule, 2026-12-10).
- **Sites that block us are marked and not requested any more.** A chord site that keeps refusing (HTTP 403/429 /
  block page) is marked in Firestore `blockedSites/{id}` by the breaker – first **temporarily**: the scheduled job
  re-checks it once 10 minutes, 12, 24 and 48 hours later; an answer removes the mark, four failures make it permanent
  (user's rule, 2026-12-26). Timeouts, network errors and failures that never reached the site (`NotSentError`) only
  pause a site (5 → 15 → 60 minutes) and never mark it; nor does anything while several sites fail at once. A
  permanent mark, or one set by hand, is removed only by the user (delete the document). Report the sites table
  (`npm run sites:status`: songs per site, blocked or active) in every status report.
- **The "Surprise me" seed check runs again** (2026-12-10, `checkSurpriseSongs`) at the pace above; don't make it
  faster without the user's approval. Songs users play still join the pool, from the data they were served
  (`addPlayed`): never send extra requests to any site for them.
- Prefer caching (Firestore song cache, memory caches) over repeated lookups of the same thing.

## Costs (always)

ChordEar is a family app and the user's target is **$0 a month** (see "Costs ($0 target)" in README.md).

- Every server change must stay inside the free tiers. Cloud Run bills the whole request, **waiting included**:
  never wait (sleep, pacing) inside a request or a scheduled run on a full vCPU; the pool check runs on a sixth of a
  vCPU (`cpu: 'gcf_gen1'`, 256 MiB) for this reason.
- No Firestore read or write per request beyond what's needed; no collection scans in loops; statistics go to the
  log only.
- YouTube: each song is searched once ever (the `videos` cache never expires, and the app keeps the video on the
  device). Proactive searches only in the last hour before the daily quota resets, and **never past 90% of the
  free 10,000 units** for the day, users' searches included (user's rule, 2026-12-11).
- No automatic billing stop (user's decision, 2026-12-11); the budget alerts stay (₪3.50 ≈ $1).
- After a server change, check the Costs tab of `npm run stats:dashboard` (reads Cloud Monitoring, no Firestore).