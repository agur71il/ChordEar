# ChordEar – Design

## Requirements
- Listen to a song (mic), identify it, show lyrics + guitar chords.
- Lyrics synced to the song (preferred).
- English and Hebrew (RTL).
- Hosted on Firebase. Everything free. Personal, non-profit project.

## Flow
```
🎤 Record 8–12s → 🔍 Identify (title, artist, offset) → 📝 Lyrics + 🎸 Chords (parallel) → 📱 Synced display
```

## Architecture
```
┌─────────────── PWA on Firebase Hosting ────────────────┐
│ Mic capture → send clip → show song                    │
│ LRC sync engine · RTL/LTR chord renderer · transpose   │
│ Essentia.js (in-browser chord detection fallback)      │
└───────────────────────┬────────────────────────────────┘
                        │
┌───────────────────────▼────────────────────────────────┐
│ Cloud Functions (Blaze, $0 in practice) OR Cloudflare  │
│  /recognize  → shazamio → RapidAPI Shazam              │
│  /lyrics     → LRCLIB → Tab4U → Shironet               │
│  /chords     → Tab4U/Nagnu | UG/E-Chords/Songsterr     │
└───────────────────────┬────────────────────────────────┘
                        │
               Firestore cache (songs, lyrics, chords, favorites)
```

Firebase Functions require the Blaze plan (free quota covers personal use; set a $1 budget alert).
Alternative with no credit card: Cloudflare Workers free tier as the backend.

## Sources

| Interface | Primary | Fallbacks |
|---|---|---|
| Recognition | shazamio (unofficial, free) | Shazam via RapidAPI free tier; AudD (test only) |
| Lyrics | LRCLIB (free, synced) | Tab4U, Shironet (Hebrew) |
| Chords – Hebrew | Tab4U | Nagnu |
| Chords – English | Ultimate Guitar | E-Chords, Chordie, Songsterr |
| Chords – any | Essentia.js audio chord detection | User edits |
| External links | Chordify, GuitarTuna | — |

Sources without an API are scraped at low volume and cached; acceptable only for personal, non-public use.

## Sync
`currentTime = recognitionOffset + (now - recordStart)`; highlight the LRC line; chords follow their lyric line.
Silent re-recognition every 30–60s fixes drift. No synced lyrics → auto-scroll by song duration.

## Data model
```
Song      { id, title, artist, isrc, durationMs, key, bpm, lang }
Lyrics    { songId, source, synced: bool, lines: [{ timeMs, text }] }
Chords    { songId, source, format: "ChordPro", content, key }
UserPrefs { uiLang, transpose, capo, fontSize, autoScroll, chordColor }
```

## Hebrew / RTL
- `dir="rtl"` when text matches `/[\u0590-\u05FF]/`.
- Word + chord rendered as inline-block units (no space alignment).
- Chord names always LTR (`<bdi>`), so `F#m` is not flipped.
- Fonts: Heebo / Rubik; chords in a monospace font. UI translated with i18next.

## GUI

Mobile first, dark theme, large text.

Phones (iOS Safari 16.4+, Android Chrome; browser and installed PWA): safe-area insets (`viewport-fit=cover`),
`100dvh`, inputs ≥16px (no iOS focus zoom), tap targets ≥44px (inline chord names get a padded hit box),
no horizontal scroll at 320px, compact chrome in landscape, `prefers-reduced-motion` respected.
Install: Chrome's `beforeinstallprompt` → "Install app" button; iOS → dismissible "Share → Add to Home Screen" hint.
Mic help: HTTPS-required hint on insecure origins; iOS denied → Settings → Safari → Microphone.

### Screens
1. **Home** – big 🎤 button, search box, recent songs, bottom nav (Home / Favorites / History).
2. **Listening** – pulsing mic, waveform, countdown; "not found" → retry / manual search.
3. **Song** – header (title, artist, source, sync status), key/capo controls, lyrics with chords above,
   current line highlighted at the top third, past lines dimmed; bottom bar: progress, re-sync, font size, auto-scroll.
   Tap a chord → fingering diagram popup.
4. **⋮ Menu** – switch chord source, edit chords, chords-only / lyrics-only, open in Chordify / GuitarTuna.
5. **Chord editor** – ChordPro text + chord palette.
6. **Settings** – UI language, theme, font size, chord color, instrument, keep screen on, re-sync interval, Google sign-in.

### Song screen mock (Hebrew)
```
┌─────────────────────────────┐
│ ←  שיר לדוגמה        ❤️  ⋮  │
│    אמן א' · Tab4U  🔄 מסונכרן│
├─────────────────────────────┤
│ טון: [-] Am [+]  קאפו: [-] 2 [+] │
├─────────────────────────────┤
│            Am         F     │
│    שורה ראשונה של השיר      │
│         C          G        │
│ ▶  שורה שנייה כאן מודגשת   │
│           Am        Em      │
│    השורה הבאה בתור          │
├─────────────────────────────┤
│ ⏸  ━━━━━━━●━━━━━━  1:23/3:45 │
│ 🎤 סנכרן מחדש   A- A+   📜 גלילה │
└─────────────────────────────┘
```

### Style
| Item | Choice |
|---|---|
| Colors | background `#121212`, lyrics white, chords `#FF9F1C` |
| Fonts | Heebo/Rubik; JetBrains Mono for chords |
| Size | lyrics ≥ 20px, current line 26px |
| Wide screens | two columns: lyrics + chord diagrams/controls |
| Components | MUI or Mantine (RTL support) |
