# Experiments (Phase 1 spikes)

| Folder | Experiments | Output |
|---|---|---|
| [`coverage/`](./coverage) | EXP-05 (LRCLIB), EXP-07 Tab4U, EXP-08 Nagnu, EXP-09 Ultimate Guitar, EXP-10 E-Chords | [`coverage/RESULTS.md`](./coverage/RESULTS.md), `coverage/results.json` |
| [`DECISIONS.md`](./DECISIONS.md) | Phase 1 decisions matrix | — |

## Coverage experiment

The scripts call the **real adapters** from `functions/src/adapters` and `@chordear/core` directly, without a server or
emulator. They use `tsx` through `npx`, so no dependencies are added to any `package.json`. Run them from the repo
root after `npm install`:

```powershell
# 1. (optional) refresh durations in tests/fixtures/songs.json from the iTunes Search API (only fills missing ones; --force for all)
npx tsx experiments/coverage/lookup-durations.ts

# 2. full run: 45 songs, ~215 requests, ~10 min (≥1.5 s between requests to the same host)
npx tsx experiments/coverage/run.ts

# re-run some songs and merge them into the existing results.json
npx tsx experiments/coverage/run.ts --only=he-13,en-04

# diagnostics for LRCLIB misses (LRCLIB API only)
npx tsx experiments/coverage/run.ts --backfill-relaxed      # title-only search: why did the adapter miss?
npx tsx experiments/coverage/run.ts --backfill-store-meta   # Hebrew songs queried with iTunes/Shazam-style Latin metadata

# rebuild RESULTS.md from results.json without any network access
npx tsx experiments/coverage/run.ts --report-only
```

Politeness and safety built into `run.ts`:

- At least 1.5 s between requests to the same host, a hard cap of 280 requests per run, and no retries.
- Chord sources are chosen per language: Hebrew → Tab4U + Nagnu. English → UG, plus Tab4U on 8 songs and E-Chords on 3
  (E-Chords was removed from the app on 2026-12-26: it blocks the server).
  (This was the December 4 coverage run. Sites added and blocked since then are listed in
  [`DECISIONS.md`](./DECISIONS.md#later-decisions-phases-24).)
- A source is disabled for the rest of the run after 2 consecutive 403/429 responses.
- Only booleans, counts, URLs and the matched title/artist are stored. No lyrics or chord text is written to disk.

To change the song set, edit `tests/fixtures/songs.json` (`id`, `title`, `artist`, `lang`, `durationMs`, `group`, and
optionally `edge` / `itunesMatch`). If you correct the auto "right song" check by hand, record it in `MANUAL_VERDICTS`
in `run.ts`.
