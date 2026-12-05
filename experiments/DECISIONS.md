# Phase 1 – Decisions matrix

Source data: [`coverage/RESULTS.md`](./coverage/RESULTS.md) (EXP-05, EXP-07..EXP-10, run 2026-12-04 against the
real adapters in `functions/src/adapters`, 45 songs from `tests/fixtures/songs.json`, 272 requests in total).
Recognition: live checks by the recognition work stream (no 45-song microphone run yet – EXP-02 is still open).

| Interface | Primary | Fallback | Hebrew coverage | English coverage | Notes |
|---|---|---|---|---|---|
| Song recognition | **Shazam** (unofficial tag endpoint, `shazamio-core` fingerprint) – **Go** | AudD **only with a personal `AUDD_API_TOKEN`**; no fallback by default | Not measured on the set yet | Not measured on the set yet | Shazam was checked live with a Creative Commons track and returned the right song + offset. The AudD shared `test` token returns unreliable demo matches, so it is No-Go without our own token. Shazam doesn't return a duration, so it is looked up with the iTunes Lookup API. EXP-02 (45 clips from a mic, ±1 s offset) still has to be run. |
| Synced lyrics | **LRCLIB** – **Go** | Hebrew: query LRCLIB a second time with the other metadata (recognizer's Latin artist/title ↔ Hebrew artist/title), then plain lyrics + `estimateLineTimes` auto-scroll | Synced: **40%** with Hebrew artist/title, **75%** with store metadata (Latin artist, the way Shazam/iTunes return it), **90% with both queries**. Any lyrics: 90% | Synced: **100%** (20/20). Edge: live + cover synced; instrumental flagged `instrumental` | LRCLIB stores most Israeli songs under a Latin artist name (title search found the Hebrew titles, but 0 hits matched a Hebrew artist name). The two queries complement each other (Hebrew-only hits: 3, Latin-only hits: 10). Misses: כוורת – יו יה, ירושלים של זהב (only unsynced versions, Δ38 s), and the 3-day-old song. Median latency 110–220 ms. Shironet (EXP-06) not needed for the MVP. Only the remaining ~10% would need it. |
| Chords – Hebrew | **Tab4U** – **Go** | **Nagnu** – Go | Tab4U **100%** (20/20) right song; Nagnu **90%** (18/20: 1 miss, 1 wrong song); union **100%** | — | LRC alignment ratio (matched LRC lines / LRC lines): Tab4U 94%, Nagnu 91%. Both return wrong songs when only the title is similar (Nagnu: "שביל הבריחה" → "בשביל אל הבריכות"/חוה אלברשטיין; Tab4U: "עיר מדבר"/עדן בן זקן → "מדבר"/מוש בן ארי). **Fixed: the adapters now require an artist match.** Median latency ~0.6 s (Tab4U) / ~0.45 s (Nagnu) for 2 requests. No blocking at 1.5 s/request. |
| Chords – English | **Ultimate Guitar** – **Go** | **Tab4U** (has English songs) – Go | Israeli artist with an English song (Noa Kirel – Unicorn): UG ✅ + Tab4U ✅ | UG **100%** (20/20, incl. less-known songs; 4/4 edge cases incl. live/cover/instrumental). Tab4U 7/8 in the sample (1 network error) | Alignment ratio: UG 85% (range 59–100%; the lowest are Zombie 59% and Let It Be 60%), Tab4U-en 94%. UG listed "Shallow" under "Misc Soundtrack" (right song, but the artist check fails). UG median latency ~0.48 s. |
| Chords – English (2nd) | ~~E-Chords~~ – **No-Go** | — | — | 0/2 (HTTP 403) | Cloudflare managed challenge blocks every server-side request, so it was auto-disabled after 2 probes. The adapter stays as the last English fallback (auto-disabled on 403). |
| Chords ↔ lyrics alignment | `alignChordsToLyrics` (core) – **Go** | If the ratio is < 0.6, show the chord sheet unsynced next to the auto-scrolling lyrics | 91–94% | 85% | Measures how much of the text matches, not whether the chords are correct ("ground-truth" chords are still open in WORK_PLAN §1). |
| Tabs (EXP-11 Songsterr) | Not tested | External link | — | — | Deferred. Link out only. |

## Phase 2/3 routing decisions

- **Hebrew:** recognizer → LRCLIB (recognizer metadata, then Hebrew title/artist, e.g. taken from the Tab4U page) → Tab4U → Nagnu.
- **English:** recognizer → LRCLIB → Ultimate Guitar → Tab4U → E-Chords. E-Chords is last in the chain
  (`createDefaultChordSources` in `functions/src/songService.ts`); its HTTP 403 counts as rate-limited, so the
  router disables it for 10 minutes and it rarely answers in practice.
- **KPIs vs. WORK_PLAN §3.7:** chords ≥ 80% he / ≥ 85% en → measured **100% / 100%** (after the artist-check fix). Synced lyrics ≥ 70% en → **100%**. Hebrew synced is **90%** with the double query, otherwise 40%.

## Follow-ups from the coverage run (all done)

1. ✅ `lrclib`: Hebrew songs are also looked up under the chord site's names and their iTunes (Latin) aliases before falling back to plain lyrics.
2. ✅ `tab4u` / `nagnu`: a hit must also match the artist (`artistMatches`, cross-script names allowed).
3. ✅ `http`: the whole request (connect, headers and body) runs under one deadline (default 8 s).
4. ✅ The wrong-song cases (Nagnu "שביל הבריחה", Tab4U "עיר מדבר") are regression unit tests.

## Later decisions (phases 2–4)

| Topic | Decision | Why |
|---|---|---|
| Hosting / backend | **Firebase Blaze** (Functions v2 `europe-west1` + Firestore; moved to `me-west1` Tel Aviv on 2026-12-05 after Tab4U throttled the Belgian egress addresses), $1 budget alert | Stays in the free quota; same origin as Hosting. A Vercel backend mode is kept as a no-card alternative. |
| Audio upload | **16 kHz mono WAV recorded in the browser** (AudioWorklet) | Shazam's WASM reads it directly on every browser, so the function needs no ffmpeg. |
| Lyrics in Hebrew | **No Shironet** (EXP-06 not needed) | LRCLIB + alias retry reach 90% synced; the rest auto-scroll. |
| Song search | **iTunes Search API** (IL + US stores) + LRCLIB | Free, no key, good Hebrew catalogue. |
| Playback | **YouTube IFrame player**, video found by scraping results (Data API v3 when `YOUTUBE_API_KEY` is set) | Free; the player's time drives the sync. |
| Key / capo | Capo from the sheet + chroma-based key match in the browser (not Essentia) | Small, fast (~29 ms per 10 s clip in Node), no WASM download. |
| Feedback | 1–5 ratings + diagnostics in Firestore `feedback`, report via `npm run feedback:report` | Measure real-world quality per source before tuning. |

## Caveats

- This is a single run from one network location, with ~1.5 s between requests per host. Coverage can change as the sites change.
- "Store metadata" uses the iTunes IL search result as a proxy for what Shazam returns (both are Apple catalogue data). Confirm this in EXP-02.
- "Correct song" is an automatic title+artist check with 2 manual overrides (see `MANUAL_VERDICTS` in `coverage/run.ts`).
- The Tab4U English sample is only 8 songs, and E-Chords was probed only twice on purpose.
