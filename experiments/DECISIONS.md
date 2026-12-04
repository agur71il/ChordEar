# Phase 1 – Decisions matrix

Source data: [`coverage/RESULTS.md`](./coverage/RESULTS.md) (EXP-05, EXP-07..EXP-10, run 2026-12-04 against the
real adapters in `functions/src/adapters`, 45 songs from `tests/fixtures/songs.json`, 272 requests in total).
Recognition: live checks by the recognition work stream (no 45-song microphone run yet – EXP-02 is still open).

| Interface | Primary | Fallback | Hebrew coverage | English coverage | Notes |
|---|---|---|---|---|---|
| Song recognition | **Shazam** (unofficial tag endpoint, `shazamio-core` fingerprint) – **Go** | AudD **only with a personal `AUDD_API_TOKEN`**; no fallback by default | Not measured on the set yet | Not measured on the set yet | Shazam was checked live with a Creative Commons track and returned the right song + offset. The AudD shared `test` token returns unreliable demo matches, so it is No-Go without our own token. Shazam doesn't return a duration, so it is looked up with the iTunes Lookup API. EXP-02 (45 clips from a mic, ±1 s offset) still has to be run. |
| Synced lyrics | **LRCLIB** – **Go** | Hebrew: query LRCLIB a second time with the other metadata (recognizer's Latin artist/title ↔ Hebrew artist/title), then plain lyrics + `estimateLineTimes` auto-scroll | Synced: **40%** with Hebrew artist/title, **75%** with store metadata (Latin artist, the way Shazam/iTunes return it), **90% with both queries**. Any lyrics: 90% | Synced: **100%** (20/20). Edge: live + cover synced; instrumental flagged `instrumental` | LRCLIB stores most Israeli songs under a Latin artist name (title search found the Hebrew titles, but 0 hits matched a Hebrew artist name). The two queries complement each other (Hebrew-only hits: 3, Latin-only hits: 10). Misses: כוורת – יו יה, ירושלים של זהב (only unsynced versions, Δ38 s), and the 3-day-old song. Median latency 110–220 ms. Shironet (EXP-06) not needed for the MVP. Only the remaining ~10% would need it. |
| Chords – Hebrew | **Tab4U** – **Go** | **Nagnu** – Go | Tab4U **100%** (20/20) right song; Nagnu **90%** (18/20: 1 miss, 1 wrong song); union **100%** | — | LRC alignment ratio (matched LRC lines / LRC lines): Tab4U 94%, Nagnu 91%. Both return wrong songs when only the title is similar (Nagnu: "שביל הבריחה" → "בשביל אל הבריכות"/חוה אלברשטיין; Tab4U: "עיר מדבר"/עדן בן זקן → "מדבר"/מוש בן ארי). **The adapters need an artist check.** Median latency ~0.6 s (Tab4U) / ~0.45 s (Nagnu) for 2 requests. No blocking at 1.5 s/request. |
| Chords – English | **Ultimate Guitar** – **Go** | **Tab4U** (has English songs) – Go | Israeli artist with an English song (Noa Kirel – Unicorn): UG ✅ + Tab4U ✅ | UG **100%** (20/20, incl. less-known songs; 4/4 edge cases incl. live/cover/instrumental). Tab4U 7/8 in the sample (1 network error) | Alignment ratio: UG 85% (range 59–100%; the lowest are Zombie 59% and Let It Be 60%), Tab4U-en 94%. UG listed "Shallow" under "Misc Soundtrack" (right song, but the artist check fails). UG median latency ~0.48 s. |
| Chords – English (2nd) | ~~E-Chords~~ – **No-Go** | — | — | 0/2 (HTTP 403) | Cloudflare managed challenge blocks every server-side request, so it was auto-disabled after 2 probes. Keep the adapter, but leave it out of the default chain. |
| Chords ↔ lyrics alignment | `alignChordsToLyrics` (core) – **Go** | If the ratio is < 0.6, show the chord sheet unsynced next to the auto-scrolling lyrics | 91–94% | 85% | Measures how much of the text matches, not whether the chords are correct ("ground-truth" chords are still open in WORK_PLAN §1). |
| Tabs (EXP-11 Songsterr) | Not tested | External link | — | — | Deferred. Link out only. |

## Phase 2/3 routing decisions

- **Hebrew:** recognizer → LRCLIB (recognizer metadata, then Hebrew title/artist, e.g. taken from the Tab4U page) → Tab4U → Nagnu.
- **English:** recognizer → LRCLIB → Ultimate Guitar → Tab4U. E-Chords stays disabled.
- **KPIs vs. WORK_PLAN §3.7:** chords ≥ 80% he / ≥ 85% en → measured **100% / 100%** (after the artist-check fix). Synced lyrics ≥ 70% en → **100%**. Hebrew synced is **90%** with the double query, otherwise 40%.

## Follow-ups for the adapter owners (`functions/`, not changed here)

1. `lrclib`: for Hebrew songs, also query with the alternate metadata (Latin ↔ Hebrew artist/title) before falling back to plain lyrics.
2. `tab4u` / `nagnu` `pickBestHit`: require artist similarity when both names use the same script. Today a title similarity ≥ 0.5 is enough, and that picks the wrong song. Cross-script (Noa Kirel / נועה קירל) has to stay allowed.
3. `http.getText`: one Tab4U request hung for ~19 min although `AbortSignal.timeout(15000)` was set (it may have been a host sleep/network stall during the run). Check that the timeout also covers reading the body.
4. Live smoke tests: add the wrong-song cases above (he-11 Nagnu, edge-new Tab4U) as regression fixtures.

## Caveats

- This is a single run from one network location, with ~1.5 s between requests per host. Coverage can change as the sites change.
- "Store metadata" uses the iTunes IL search result as a proxy for what Shazam returns (both are Apple catalogue data). Confirm this in EXP-02.
- "Correct song" is an automatic title+artist check with 2 manual overrides (see `MANUAL_VERDICTS` in `coverage/run.ts`).
- The Tab4U English sample is only 8 songs, and E-Chords was probed only twice on purpose.
