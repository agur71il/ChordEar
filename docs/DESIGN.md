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
 song opens immediately ◄── lyrics (LRCLIB) + chords (UG / Tab4U / Nagnu) in parallel, aligned
      │
      └─► background: key detection from the same recording (0 ms added to opening)

🔍 Text search (song / artist, typed or spoken) ─► results (iTunes + LRCLIB) ─► song
      └─► optional: play the song (YouTube player) and sync chords to the player's time
🛠 Helper search (no lyrics / no chords / wrong sheet) ─► pick another sheet or lyrics version, keep sync
```

## Architecture (as built)
```
┌──────────────── PWA on Firebase Hosting (web/, Vite + React + TS) ────────────────┐
│ AudioWorklet mic capture → WAV · progressive recognition · SyncClock (core)       │
│ RTL/LTR chord renderer · transpose / capo · key detection (chroma + keymatch)     │
│ favorites / recent (localStorage, export/import) · rating dialog · update banner  │
│ YouTube IFrame player ↔ SyncClock bridge · Web Speech API (spoken search)         │
└──────────────────────────────────┬────────────────────────────────────────────────┘
                                   │ /api/** (Hosting rewrite, same origin)
┌──────────────────────────────────▼────────────────────────────────────────────────┐
│ Cloud Functions v2 `api` (europe-west1, 512 MiB, max 3 instances) – functions/    │
│  /api/recognize  → Shazam (shazamio-core WASM) [→ AudD if token]                  │
│  /api/song       → LRCLIB (+ Hebrew/Latin aliases) ∥ chords router → align        │
│  /api/search     → iTunes Search + LRCLIB                                         │
│  /api/candidates → all chord sources + LRCLIB versions (helper search)            │
│  /api/video      → YouTube (Data API v3 if key, else results page)                │
│  /api/feedback   → validated ratings + metadata                                   │
│ per-IP rate limits · SSRF-checked source URLs                                     │
└──────────────────────────────────┬────────────────────────────────────────────────┘
                                   ▼
             Firestore: `songs` (30-day cache) · `feedback` (ratings). Clients: no access.
```
`packages/core` holds the pure logic shared by both sides: LRC/ChordPro parsing, transpose/capo, text direction,
`SyncClock`, chord↔lyric alignment, source router, key matching.

Deploy: every push to `main` → GitHub Actions (`ci.yml` tests incl. iPhone/Android E2E; `deploy.yml` deploys).
Firebase Blaze plan with a $1 budget alert; build images auto-deleted after 1 day. A Vercel backend mode exists
as a no-credit-card alternative (see README).

## Sources (decided by `experiments/DECISIONS.md`)

| Interface | Primary | Fallbacks |
|---|---|---|
| Recognition | Shazam (shazamio-core WASM, unofficial, free) | AudD (only with own token) |
| Lyrics | LRCLIB (free, synced) | Hebrew/Latin alias retry (chord-site names, iTunes IL) |
| Chords – Hebrew | Tab4U | Nagnu |
| Chords – English | Ultimate Guitar | Tab4U, E-Chords (blocked by Cloudflare) |
| Song search | iTunes Search API | LRCLIB search |
| Playback | YouTube IFrame player | — (normal clock) |

Chord-site matches must agree on title **and** artist (same script). Sources without an API are scraped at low
volume and cached; acceptable only for personal, non-public use.

## Sync
- Mic: `position = matchOffset + (now − recordingStart)`; the match can come from the 4 s, 7 s or 10 s snapshot.
- Re-sync button (mic) and **long-press a line** (~600 ms) re-anchor the clock.
- Player mode: the clock follows the YouTube player's `getCurrentTime()` (re-anchor on drift > 150 ms;
  pause/buffering mirrored; seeks go to the player).
- No synced lyrics → lines spread evenly over the song (auto-scroll).
- Follow mode: auto-scroll to the current line until the user scrolls; "Back to current line" restores it.

## Key / tone
1. **Capo from the sheet** (UG/E-Chords meta, "Capo 3" / "קאפו על שריג 3" text on Tab4U/Nagnu): the song opens at
   that capo with the chords as written.
2. **Key match from audio** (`packages/core/keymatch.ts` + `web/src/audio/chroma.ts`): 100 ms chroma frames of the
   recognition clip vs the sheet's chord at each moment; score shifts −6…+5. Confidence ≥ 0.25 → applied
   automatically with Undo; ≥ 0.15 → "Sounds like +2 · Apply". ~29 ms per 10 s clip in Node; runs after the song
   is shown, so opening is not delayed. Never overrides a manual key change. "🎤 Detect key" on demand.

## Data model
```
SongData   { title, artist, lang, synced, durationMs?, capo?, key?,
             lines: [{ timeMs, text, segments: [{ chord?, text }], matched }],
             sources: { lyrics?, chords?, chordsUrl?, lyricsId? } }
Recognition{ title, artist, durationMs?, offsetMs, provider? }
Feedback   { ratings { detection, lyrics, sync, key, chords: 1–5 }, comment?, song, context, deviceId, createdAt, ipHash }
```
On the device (localStorage, per origin): `chordear.favorites`, recent songs, play-in-background choice,
anonymous device id, debug flag, queued ratings. Export/import as JSON from the home screen.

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
Install: Chrome's `beforeinstallprompt` → "Install app" button; iOS → dismissible "Share → Add to Home Screen" hint.
Mic help: HTTPS-required hint on insecure origins; iOS denied → Settings → Safari → Microphone; "the mic heard
almost nothing" when the clip is silent. Updates: banner "New version available – Update" + "Check for updates".

### Screens
1. **Home** – big 🎤 button, search entry, ❤️ favorites (remove ✕), recent songs (♡ to add to favorites),
   "About & your data" (version, check for updates, storage status, export/import songs).
2. **Listening** – pulsing mic, countdown; opens the song as soon as it matches; "still listening…" on the second
   window; "not found" / "mic heard nothing" → retry / search.
3. **Search** – song + artist fields, 🎙️ say it (Web Speech API), "play the song in the background" toggle,
   results with artwork.
4. **Song** – sticky header (round 🎤 home button, title, artist, source, sync status, ☆ rate, ❤️ favorite, ⋮),
   lyrics with chords above, current line highlighted, past lines dimmed; sticky footer: play/pause, time,
   key/capo button ("Am · Capo 2"), re-sync; optional YouTube mini-player above the footer.
   - **Key/capo popover** – transpose, capo, text size, 🎤 detect key; non-modal (stays open while playing).
   - **Long-press a line → sync** (fill while holding, vibration, toast). A tap never seeks.
   - **Scrolling** pauses auto-follow; "⤓ Back to current line" resumes it.
   - Tap a chord → fingering diagram.
5. **⋮ Menu** – switch chord source, rate, "wrong lyrics/chords? find another" (helper search).
6. **Helper search sheet** – editable title/artist, chord-sheet list (source, rating) and lyrics versions
   (✓ synced); Apply keeps the current sync.
7. **Rating sheet** – 1–5 stars for detection, lyrics, sync, key, chords + comment; sent with diagnostic
   metadata (sources, recognition timing/level, playback, settings, app version, platform); queued offline.

Navigation: the 🎸 logo and the song screen's round 🎤 button return home from any screen; browser / Android
Back returns home (one history entry; `?demo` / `?debug` survive). `?debug` shows the last recordings with their
level and the server's answer.

### Song screen mock (Hebrew)
```
┌─────────────────────────────┐
│ (🎤) שיר לדוגמה    ☆ ❤️  ⋮  │
│      אמן א' · Tab4U 🔄 מסונכרן│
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
