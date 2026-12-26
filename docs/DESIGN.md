# ChordEar – Design

Live: **https://chordear.web.app** · Repo: https://github.com/agur71il/ChordEar

## Requirements
- Listen to a song (mic), identify it, show lyrics + guitar chords.
- Lyrics synced to the song (preferred).
- English and Hebrew (RTL).
- Works on Android (Chrome) and iPhone (Safari), in the browser and as an installed PWA.
- Hosted on Firebase. Everything free. Personal, non-profit project.

## Flow
```
🎤 Record (WAV, 16 kHz) ─► check at 4 s / 7 s / 10 s ─► Shazam match (title, artist, offset)
      │                                                    │ (second 10 s window if no match)
      ▼                                                    ▼
 "<song> – finding lyrics and chords…" ◄── two requests side by side:
      │      quick: lyrics only (LRCLIB, no chord site)   full: lyrics ∥ chords (Tab4U / UG / …) → align
      ├─► lyrics first → the song opens and plays at once, banner "looking for the chords…";
      │     the chords join the playing song (same sync) when the full request brings them
      ├─► full first / cached → the song opens complete (no confirmation, also with a part missing)
      └─► background: key detection from the same recording (0 ms added to opening)

🔍 Text search (song / artist, typed or spoken) ─► results (iTunes + LRCLIB + chord-site hits)
      └─► picked: overlay with the song's name, "finding lyrics and chords…" ─► song
      └─► optional: play the song (YouTube player) and sync chords to the player's time
🃏 Surprise me (home) ─► 5 random checked songs from the whole server pool (one request) ─► song
🛠 Helper search (no lyrics / no chords / wrong sheet) ─► pick another sheet or lyrics version, keep sync
🎚 No chords anywhere ─► create chords from the playing song (mic or tab audio, in the browser)
🎸 Guitar tuner (home) ─► live mic → YIN pitch → note, cents needle, drawn neck (in the browser only)
```

## Architecture (as built)
```
┌──────────────── PWA on Firebase Hosting (web/, Vite + React + TS) ────────────────┐
│ AudioWorklet mic capture → WAV · progressive recognition · SyncClock (core)       │
│ RTL/LTR chord renderer · transpose / capo · key detection (chroma + keymatch)     │
│ chords from audio (chroma + triads + Viterbi) · guitar tuner (YIN, AnalyserNode)  │
│ favorites / recent (localStorage, export/import) · rating · report a problem      │
│ help page · update banner · YouTube IFrame player ↔ SyncClock · Web Speech API     │
└──────────────────────────────────┬────────────────────────────────────────────────┘
                                   │ /api/** (Hosting rewrite, same origin)
┌──────────────────────────────────▼────────────────────────────────────────────────┐
│ Cloud Functions v2 `api` (me-west1, 512 MiB, max 3 instances) – functions/        │
│  /api/recognize  → Shazam (shazamio-core WASM) [→ AudD if token]                  │
│  /api/song       → LRCLIB (+ Hebrew/Latin aliases) ∥ chords router → align        │
│                    (`lyricsOnly`: no chord site – the app's quick first look)     │
│  /api/search     → iTunes Search + LRCLIB + chord-site hits (Tab4U, UG, Unichord) │
│  /api/candidates → all chord sources + LRCLIB versions (helper search)            │
│  /api/video      → YouTube (Data API v3 if key: embeddable + syndicated videos, no │
│                    SafeSearch; the results page only if the API fails)           │
│  /api/surprise   → 5 random checked songs from the `surprise` pool                │
│  /api/feedback   → ratings, comments, problem reports (validated) + metadata      │
│  /api/stats      → the app's anonymous usage report of a song view: log only      │
│ per-IP rate limits · SSRF-checked source URLs · per-host outbound limits ·        │
│ chord-site circuit breaker → `blockedSites` marks (a blocking site is skipped)    │
│ songs served without lyrics / chords → automatic `feedback` report                │
│ statistics → Cloud Logging only (`stat song` per lookup, `stat usage` per view)   │
└──────────────────────────────────┬────────────────────────────────────────────────┘
                                   ▼
   Firestore: `songs` (180-day cache) · `videos` (found videos, kept for good) · `feedback` (ratings, comments, reports, auto
   reports) · `surprise` + `surpriseMeta` (Surprise-me pool; `surpriseMeta/songList` = the checked songs in one document, rebuilt daily; `surpriseMeta/videoFill` = where the proactive video search is) · `blockedSites`. Clients: no access.
   `checkSurpriseSongs` (scheduled, every 30 min, a sixth of a vCPU and 256 MiB): checks waiting pool songs, one song
   lookup per chord site per round; in the last hour before the YouTube quota resets it also finds videos for checked
   songs, stopping before the day's total passes 90% of the free quota.

Optional (no Blaze): the same handlers bundled for Vercel (`functions/src/vercel.ts`), in-memory cache,
feedback only logged; the web app then calls it via `VITE_API_BASE` (CORS allow-list).
```
`packages/core` holds the pure logic shared by both sides: LRC/ChordPro parsing, transpose/capo, text direction,
`SyncClock`, chord↔lyric alignment, source router, key matching.

Deploy: every push to `main` → GitHub Actions (`ci.yml`: `npm run check` + one E2E job per device;
`deploy.yml`: check, then deploy with the `github-deployer` service account). Mode: `BACKEND_ENABLED=true` →
Firebase (in use); else `VERCEL_TOKEN` → Vercel backend; else demo-only site. Optional secrets
`YOUTUBE_API_KEY` / `AUDD_API_TOKEN` → `functions/.env.chordear` at deploy. Blaze plan, target **$0 a month**: everything
stays in the free tiers (see "Costs ($0 target)" in README.md), with a ₪3.50 (≈$1) budget alert and no automatic
billing stop.
`surprise-backup.yml` (daily) commits the Surprise-me pool to `data/surprise-pool.json` when it changes.

Statistics (developer only): `npm run stats:dashboard` reads the function's statistics log through the Logging API
(only the new entries, kept in the git-ignored `stats/events.jsonl`) and the pool backup from git, and writes
`stats/dashboard.html`, with tabs for overview, download & sources, usage, songs, the 1500 list and costs (usage against every free tier, from Cloud Monitoring and the price catalog), filtered by
period, language and list membership. It makes no Firestore reads.

## Sources (decided by `experiments/DECISIONS.md`)

| Interface | Primary | Fallbacks |
|---|---|---|
| Recognition | Shazam (shazamio-core WASM, unofficial, free) | AudD (only with own token) |
| Lyrics | LRCLIB (free, synced) | Hebrew/Latin alias retry (chord-site names, iTunes IL) |
| Chords – Hebrew | Tab4U (song pages slow: 20 s limit) | Tavim Lekulam (WordPress REST search), Unichord (⛔ marked: its catalog is gone from the home page), Nagnu (unmarked 2026-12-26 after a re-check) |
| Chords – English | Ultimate Guitar | Tab4U, Tabs4Acoustic (E-Chords removed 2026-12-26: Cloudflare 403, never served a song) |
| Chords – none found | Created from the audio in the browser (mic or tab sound) | — |
| Song search | iTunes Search API | LRCLIB search, chord-site hits |
| Playback | YouTube IFrame player | — (normal clock) |

Chord-site matches must agree on title **and** artist (same script). Sources without an API are scraped at low
volume and cached; acceptable only for personal, non-public use. A site that keeps refusing is marked in `blockedSites`
– temporarily first, re-checked after 10 minutes, 12, 24 and 48 hours, permanent only if all four fail; timeouts only
pause a site (`npm run sites:status`); only the owner removes a permanent mark. User
requests have per-host limits; automated requests are paced to 0.5 a minute per site (never two within 60 s), and
the pool check asks each chord site for at most one song per 30 minutes (lyrics first, LRCLIB a bit more often).
Sites checked and not used (Dec 2026): Chordify, JustinGuitar (403), GuitarTuna (terms forbid scraping),
Songsterr (tabs, no chords over lyrics), negina, shironet (blocked / disallowed), chordsil (terms), and small or
non-song sites.

## Sync
- Mic: `position = matchOffset + (now − recordingStart)`; the match can come from the 4 s, 7 s or 10 s snapshot
  (the offset is for the start of that clip, so the earlier snapshot needs no correction).
- Re-sync button (records 5 s, re-anchors if the same song matches) and **long-press a line** (600 ms) re-anchor
  the clock; the drift of each is recorded for feedback.
- Player mode (`PlayerClockBridge`): the clock follows the YouTube player's `getCurrentTime()` (re-anchor when
  the drift exceeds 150 ms twice in a row; pause/buffering mirrored; seeks go to the player).
- No synced lyrics → lines spread evenly over the song (auto-scroll).
- Follow mode: auto-scroll to the current line until the user scrolls; "Back to current line" restores it.

## Key / tone
1. **Capo from the sheet** (UG meta, "Capo 3" / "קאפו על שריג 3" text on Tab4U/Nagnu): the song opens at
   that capo with the chords as written.
2. **Key match from audio** (`packages/core/keymatch.ts` + `web/src/audio/chroma.ts`): 100 ms chroma frames of the
   recognition clip vs the sheet's chord at each moment; score shifts −6…+5. Confidence ≥ 0.25 → applied
   automatically with Undo; ≥ 0.15 → "Sounds like +2 · Apply". ~29 ms per 10 s clip in Node; runs after the song
   is shown, so opening is not delayed. Never overrides a manual key change. "🎤 Detect key" on demand.

## Data model
```
SongData   { title, artist, lang, synced, durationMs?, capo?, key?,
             lines: [{ timeMs, text, segments: [{ chord?, text }], matched }],
             sources: { lyrics?, chords?, chordsUrl?, lyricsId?, unavailable? } }
SongQuery  { title, artist, durationMs?, chordsSource?, chordsId?, lyricsId?, lyricsOnly? }
Recognition{ title, artist, durationMs?, offsetMs, provider? }
Feedback   kind 'song'    { ratings { detection, lyrics, sync, key, chords: 1–5 }, comment?, song, context }
           kind 'general' { category (bug / idea / missing-song / other), comment, context }
           kind 'report'  { comment?, song?, context { screen, message?, songState, events (last 20), app } }
           kind 'auto'    (server only) { category (missing-lyrics / missing-chords / not-shown), song,
                          context { attempts per source }, count } – one document per song per day
           + deviceId, clientTs, createdAt, ipHash
PoolEntry  { title, artist, lang, origin (seed / played), status (pending / ok / rejected), reason?, ratings?, rand }
```
Server (Firestore, Admin SDK only): `songs/{key}` = SongData + `updatedAt` (stored under the asked names and, when the
served names differ – a chord site's Hebrew names, free text – under those too, so "Surprise me" songs open from the
cache), `videos/{key}` = video info,
`feedback/{id}` = Feedback + `server` (cached sources, if any), `surprise/{key}` = PoolEntry,
`blockedSites/{sourceId}` = `{ at, reason, probeAt?, probes?, confirmedAt? }` (`probeAt` = temporary mark, next re-check). Git keeps a daily copy of the pool in `data/surprise-pool.json`.

On the device (localStorage, per origin, no account): `chordear.favorites` (`{ title, artist, durationMs?, lang?,
addedAt }`), `chordear.recentSongs` (last 10, `{ title, artist, durationMs? }`),
`chordear.deviceId`, `chordear.debug`, `chordear.feedbackQueue`, `chordear.ratedSongs`, `chordear.events` (last 20
app events, sent with comments and reports), `chordear.songCache` (local copies for instant reopening),
`chordear.videoChoice` (picked YouTube version per song), `chordear.speechLang`,
`chordear.iosInstallHintDismissed` (install steps dismissed, any browser), `chordear.surpriseHistory` (last 5 "Surprise me" lists, newest first – a new one drops the oldest – with the
ids of the songs opened from each). `navigator.storage.persist()` is requested when installed or on the first
favorite. Export/import favorites + recent as JSON (About & your data). The iPhone home-screen app has storage
separate from Safari; Android's installed app shares Chrome's.

## Hebrew / RTL
- `dir="rtl"` when text matches `/[\u0590-\u05FF]/`.
- Word + chord rendered as inline-block units (no space alignment).
- Chord names always LTR (`<bdi>`), so `F#m` is not flipped.
- Fonts: Heebo / Rubik; chords in a monospace font. UI translated with i18next (Hebrew default).

## GUI

Mobile first, dark theme, large text.

Phones (iOS Safari 16.4+, Android Chrome; browser and installed PWA): safe-area insets (`viewport-fit=cover`),
`100dvh`, inputs ≥16px (no iOS focus zoom), tap targets ≥44px (inline chord names get a padded hit box),
no horizontal scroll at 320px, compact chrome in landscape, `prefers-reduced-motion` respected.
Install: `beforeinstallprompt` (Chrome, Samsung Internet…) → "Install app" button; otherwise the dismissible steps in
that browser's menu – iOS "Share → Add to Home Screen", Samsung Internet "☰ → Add page to → Home screen", Chrome /
Firefox / other Android ⋮ menus – shown on Android when no install prompt came within 4 s (Samsung Internet often
gives none on a first visit), and always after a failed install. Each step (offered, prompted, accepted / dismissed,
error with its message, installed, menu steps shown) goes to the recent events and, as `stat install` with the browser,
to the server's log (`/api/stats`), so a failed install can be seen without a report.
Mic help: HTTPS-required hint on insecure origins; iOS denied → Settings → Safari → Microphone; "the mic heard
almost nothing" when the clip is silent. Updates: banner "New version available – Update" + "Check for updates"; the oldest versions (before 5.12, no banner)
are replaced at once by `sw-takeover.js`.

### Screens
0. **Top bar** (every screen except the song screen) – ChordEar logo (→ home), 💬 comments & suggestions,
   ? help, ⚠️ report a problem, language (EN / עב on phones).
1. **Home** – big 🎤 button, 🔎 manual search and 🃏 Surprise me (jack-in-the-box icon) side by side,
   🎸 guitar tuner (tuning-fork icon), ❤️ favorites (remove ✕), recent songs (♡ to add to favorites, ✕ to remove), "About & your data"
   (version, check for updates, storage status, export/import songs).
2. **Listening** – pulsing mic, countdown, "the mic is on – keep quiet" banner; "still listening…" on the second
   window; "not found" / "mic heard nothing" → retry / search.
3. **Finding lyrics and chords** – after a match (and for recent / favorite songs not stored on the device): the
   song's name and artist, "finding lyrics and chords…", a moving equalizer, cancel.
4. **Search** – heading row with the Hebrew / English song choice (speech language); one bar for the song and/or
   singer with a small 🎙️ (say it, Web Speech API) and 🔍 (Enter searches too); under it 🃏 Surprise me (right) and
   "previous surprises" (left: ← → arrows and "1/5", the last 5 lists kept on the device, songs already opened marked
   "played"). Results with artwork and what the sites have (chords / synced lyrics). Opening a result shows the same
   "finding lyrics and chords" overlay (cancel → back to the results). No play toggle: play from the song screen's ▷♪.
5. **Song** – sticky header: one row with the ChordEar logo (home), ☆ rate, ❤️ favorite, ▷♪ player menu (play
   along / choose version), ⋮ and ⚠️ report; right below it the title, the artist with the sync status, and a
   credit line (chord site, linked to the sheet · lyrics source). "Looking for the chords…" banner while the lyrics
   play before the chords arrive. Lyrics with chords above, current line highlighted, past lines dimmed; sticky
   footer: play/pause, time, key/capo button ("Am · Capo 2"), re-sync; optional YouTube mini-player above it.
   - **Key/capo popover** – transpose, capo, text size, 🎤 detect key; non-modal (stays open while playing).
   - **Long-press a line → sync** (fill while holding, vibration, toast). A tap never seeks.
   - **Scrolling** pauses auto-follow; "⤓ Back to current line" resumes it.
   - Tap a chord → fingering diagram.
   - **No chords found** → "create chords from the playing song" (mic, or the tab's sound on desktop Chrome/Edge).
6. **⋮ Menu** – switch chord source, rate, "wrong lyrics/chords? find another" (helper search).
7. **Helper search sheet** – opens from ⋮, by itself for a search result with lyrics or chords missing, or after
   a mic match that found nothing; editable title/artist, chord-sheet list (source, rating) and lyrics versions
   (✓ synced); picking one reloads with that exact `chordsId` / `lyricsId` and keeps the current sync.
8. **Rating sheet** – 1–5 stars for detection, lyrics, sync, key, chords + comment; sent with diagnostic
   metadata (sources, recognition timing/level, playback, settings, app version, platform); queued offline.
9. **Report a problem** (⚠️) – optional comment; the recent context (screen, song and sources, last 20 app events,
   device) is attached. **Comments & suggestions** (💬) – category + comment.
10. **Help** (?) – how to use the app: a small animated synced-lyrics demo, then every button of the home, song
    and top bar with its icon and what it does.
11. **Guitar tuner** – live mic (nothing sent), big note, a solid gliding cents needle (median-smoothed, ♭/♯ and
    ticks; green within ±5), "too high – loosen" / "too low – tighten", a drawn neck (frets, inlays, 6 strings): the
    played string vibrates (orange off / green in tune); strings start grey and turn green (✓) once tuned; a green
    string stays green when played again, grey only after > 15 cents off for ~1 s; tap a string to lock it.
12. **Mini-player** (▷♪ → play the song) – YouTube IFrame player above the footer, collapsible; at least
    200×200 px as YouTube requires, compact on landscape phones (≤ 500 px high); on iOS the first play needs a
    tap on the video ("Tap ▶ on the video"). A video YouTube won't play here (error 101/150/153 or another player
    error) is replaced by the next version from `/api/video?list` (up to 3 tries; one that plays becomes the song's
    `chordear.videoChoice`), else "can't be played here" and the clock runs alone. Each failure is logged as
    `stat player` (video, title, error code, outcome) via `/api/stats`. A video search that finds nothing is repeated
        once, through the API, with the song title alone (YouTube returns nothing at all for some words, e.g. the band
        "מוניקה סקס"): at most 2 requests to YouTube per lookup; the results page is scraped only if the API fails.

Navigation: the ChordEar logo (top bar, or the song header) returns home from any screen; browser / Android Back
returns to the previous screen, preserving search text/results and the selected surprise draw. Temporary
recording/loading screens are replaced rather than replayed. The logo skips the screen history directly to home;
`?demo` / `?debug` survive navigation. `?debug` shows the last recordings with their level and the server's answer.

### Song screen mock (Hebrew)
```
┌─────────────────────────────┐
│ 🎸ChordEar      ⚠️ ⋮ ▷♪ ❤️ ☆ │
│ שיר לדוגמה                   │
│ אמן א' · 🔄 מסונכרן           │
│ אקורדים: Tab4U · מילים: LRCLIB│
├─────────────────────────────┤
│            Am         F     │
│    שורה ראשונה של השיר      │
│         C          G        │
│ ▶  שורה שנייה כאן מודגשת   │
│           Am        Em      │
│    השורה הבאה בתור          │
│     [⤓ חזרה לשורה הנוכחית]  │
├─────────────────────────────┤
│ ⏸  1:23/3:45  [Am · קאפו 2] 🎤 │
└─────────────────────────────┘
```
### Style
| Item | Choice |
|---|---|
| Colors | background `#121212`, lyrics white, chords `#FF9F1C`, accent `#2EC4B6` |
| Fonts | Heebo/Rubik; JetBrains Mono for chords |
| Size | lyrics ≥ 20px (adjustable 14–40), current line bold |
| Components | Plain React + CSS (no UI library) |
