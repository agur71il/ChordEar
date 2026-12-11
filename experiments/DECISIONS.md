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

- **Hebrew:** recognizer → LRCLIB (recognizer metadata, then Hebrew title/artist, e.g. taken from the Tab4U page) → Tab4U → Tavim Lekulam → Unichord → Nagnu.
- **English:** recognizer → LRCLIB → Ultimate Guitar → Tab4U → Tabs4Acoustic → E-Chords. E-Chords is last in the chain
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
| Hebrew / Latin / mixed names | An Israeli song may be listed in Hebrew, in Latin letters or mixed ("ירח" by "Shlomo Artzi"): all are the same song. LRCLIB hits are compared by sound across scripts, and a Hebrew song without synced lyrics gets one more LRCLIB search by title only (artist checked by sound). Chord sites already compare across scripts. A **title** may also be a translation ("Beautiful Days" = "ימים יפים" = "Yamim Yafim"); an artist name never is (only Hebrew or Latin letters), so the artist is always checked by sound. No name comparison can tell a translated title: a song recognized under a translated title gets its Hebrew names from the artist's LRCLIB songs whose **lyrics** match the words found (never by guessing). Store (iTunes) names, translated or not, are used as lyrics aliases. | Most Hebrew songs given up by the pool check were given up for their lyrics (53 of 60). |
| Song search | **iTunes Search API** (IL + US stores) + LRCLIB | Free, no key, good Hebrew catalogue. |
| Playback | **YouTube IFrame player**, video found by scraping results (Data API v3 when `YOUTUBE_API_KEY` is set) | Free; the player's time drives the sync. |
| Key / capo | Capo from the sheet + chroma-based key match in the browser (not Essentia) | Small, fast (~29 ms per 10 s clip in Node), no WASM download. |
| Feedback | 1–5 ratings + diagnostics in Firestore `feedback`, report via `npm run feedback:report` | Measure real-world quality per source before tuning. |
| More Hebrew chord sites (2026-12-06) | **Tavim Lekulam** (WordPress REST search, chords inside words) and **Unichord** (whole catalog from the home page, cached a day) – Go. negina (403), shironet (block page, robots disallow search), chordsil (terms forbid use), mustaki (one PDF) – No-Go | Checked lightly from one PC, then a live smoke of one song per site. |
| More English chord sites (2026-12-06) | **Tabs4Acoustic** – Go (checked from the server itself: no block). Chordify / JustinGuitar (403), GuitarTuna (terms forbid scraping), Songsterr (tabs only), ChordCafe / All-Guitar-Chords (≈20 songs), guitarPlayerBox, Worship Together, teaching sites, apps – No-Go | Real chord-over-lyrics sheets for well-known songs; anything else adds little. |
| Blocking sites | A chord site that keeps refusing (403 / block page) or timing out is **marked in Firestore `blockedSites`** and never requested again until the owner removes the mark (`npm run sites:status` shows the state). Nagnu and E-Chords are marked. | Repeated requests to a site that refuses us only make it worse; one mark is shared by every server instance. |
| Tab4U timeouts (2026-12-07) | Not a block: song pages take ~10 s from the server (search ~0.5 s). Song pages get **20 s**, search stays 8 s; the mark was removed. | One request from the old region (Belgium) returned normally, just slowly. |
| Request pace | User requests: per-host limits (`HOST_LIMITS_PER_MINUTE`). Automated requests: **0.5 a minute per site, never two within 60 s** (`PacedLimiter`). Pool check: each chord site at most one song per 30-minute round; lyrics looked up first, LRCLIB/iTunes 10–20 s apart (2026-12-10). | Every site sees the whole app as one client. |
| Surprise me | A server pool (`surprise`): ~1,480 seed songs (590 added 2026-12-10 to bring the pool to 1,500) checked in the background (one song per chord site every 30 minutes, lyrics first; a song tries its language's sites in order, one per round), plus songs users play (judged on what they were served – no extra request); low-rated songs leave it. Daily copy in git (`data/surprise-pool.json`). Each server instance reads the checked songs from one saved document (`surpriseMeta/songList`, 1 read; rebuilt from the pool at most once a day), keeps them in memory for 6 h and draws 5 truly at random from all of them; the last 5 draws stay on the device (a new one drops the oldest). | Offers only songs known to have synced lyrics and chords. Drawing from a random point in `rand` order gave the same neighbouring songs together. Firestore bills every document read and instances start cold often with little traffic, so reading the whole pool per instance (~600–1,500 reads) was replaced by one saved list: ~1 read per instance plus one full rebuild a day; each draw is one request. |
| Opening speed | A quick `lyricsOnly` request runs beside the full one; the lyrics play at once and the chords join when they arrive. | The chord sites (Tab4U ~10 s) no longer hold the whole song. |
| Chords from audio | When no site has chords: chroma + 24 triads + Viterbi in the browser, from the mic or the tab's sound (not Essentia). | Free, no download; basic chords, marked as automatic. |
| Problem reports | ⚠️ on every screen (optional comment + recent context) and automatic reports of songs served without lyrics / chords (one per song per day). | Debug real failures without asking the user for details. |
| Guitar tuner | YIN pitch detection in the browser on the live mic (AnalyserNode). | Accurate for guitar strings without octave errors; nothing leaves the device. Strings ringing along with the played one (high E → open low E and A at ÷4 / ÷3) made YIN pick their common period; the detector now prefers the shortest period that matches nearly as well (stricter values made the low strings jump an octave up in tests), and the tuner sets aside lone readings of another note (harmonic ratios need ~0.4 s) and the faded tail. Refining the period on the full-rate signal was tried and dropped: less accurate on real-like plucks (inharmonic upper partials). |

## Caveats

- This is a single run from one network location, with ~1.5 s between requests per host. Coverage can change as the sites change.
- "Store metadata" uses the iTunes IL search result as a proxy for what Shazam returns (both are Apple catalogue data). Confirm this in EXP-02.
- "Correct song" is an automatic title+artist check with 2 manual overrides (see `MANUAL_VERDICTS` in `coverage/run.ts`).
- The Tab4U English sample is only 8 songs, and E-Chords was probed only twice on purpose.
