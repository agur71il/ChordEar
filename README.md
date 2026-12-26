# ChordEar 🎸

Listen to a song, identify it, and show synced lyrics with guitar chords — in English and Hebrew.

**Live: https://chordear.web.app** — Firebase Hosting + Cloud Functions (Blaze plan, inside the free quota).
Personal, non-profit project. Free services only.

## Docs
- [Design](docs/DESIGN.md) – architecture, sources, sync, data model, GUI
- [Work plan](docs/WORK_PLAN.md) – status, phases, experiments, test plan (Hebrew)
- [Feedback status](docs/FEEDBACK_STATUS.md) – reviewed reports, decisions, Hebrew-direction fix and regression tests (Hebrew)
- [Decisions](experiments/DECISIONS.md) – which source won for each interface, with coverage numbers

## Features

### Home & top bar
- **Top bar** (every screen except the song screen, which has its own header): the ChordEar logo (→ home),
  💬 comments & suggestions, ? help, ⚠️ report a problem and the language toggle (EN / עב on phones).
- **? Help** page: how to use the app, with every button of the home, song and top bar explained; a small
  animated demo of a line lighting up with its chords, and items fading in one after another.
- Home: 🎤 listen, then 🔎 **manual search** and **Surprise me** (jack-in-the-box icon that pops out of its box) side
  by side: Surprise me opens the search screen with 5 random songs that have synced lyrics and chords; *Surprise me*
  there draws 5 others.
  One request returns the 5 songs, drawn at random from the whole checked pool. To save Firestore reads (billed per
  document) the song list is kept as one document, `surpriseMeta/songList`: a server instance reads it once (1 read)
  and keeps it in memory for 6 hours, and it is rebuilt from the pool (a read per song) at most once a day, so new or
  removed songs show up within a day. Previous surprises use no server at all. The last 5 lists stay on the device (a new one drops the oldest)
  (`chordear.surpriseHistory`): *Previous surprises* on the search screen (next to *Surprise me*, with ← → arrows and
  "1/5") pages through them and reopens the last one after playing a song (no request), songs already opened are
  marked *Played*, and a
  new draw skips the songs of the kept lists.
- **Guitar tuner** (tuning-fork button on the home screen): listens to the microphone in the browser (nothing is
  sent), YIN pitch detection (`web/src/audio/pitch.ts`) on ~15 frames a second, the nearest note and a cents
  needle (green within ±5; readings smoothed by a median of ~0.5 s and a gliding needle, solid colors, ♭/♯ and tick
  marks), "too high – loosen" / "too low – tighten", and a drawn guitar neck (frets, inlays,
  6 strings, high E on top as in tabs): the played string vibrates (orange when off, green when in tune); strings
  start grey and turn green (✓) once in tune; a green string stays green when played again (a fresh pluck is a bit
  sharp) and goes grey only after more than 15 cents off for about a second; "the guitar is in tune" when
  all six are green. Tap a string to tune only it (Auto goes back to the nearest string). Strings that ring along
  (playing the high E makes the open low E and A ring, at exactly ÷4 and ÷3 of its pitch) are kept out: the detector
  prefers the shortest period that matches nearly as well, a lone reading of another note is set aside (one in a 2×/3×/4×
  ratio to the ringing note must repeat for ~0.4 s), and the faded tail of a note is ignored. The page fits one
  screen: the neck takes the height that is left, and short phones get a more compact layout.

### Recording & recognition
- The browser records raw PCM through an **AudioWorklet** (ScriptProcessor fallback) and uploads a
  **16 kHz mono 16-bit WAV** (~320 KB per 10 s) on every browser — no ffmpeg needed server-side.
- **Progressive recognition:** snapshots at **4 s and 7 s** and the full **10 s** clip are sent one at a time;
  the first match stops the recording and opens the song. If the first 10 s window doesn't match, the app
  listens a **second window** before giving up.
- **Lyrics first:** once recognized, the screen names the song ("finding lyrics and chords…") and two requests
  run side by side: a quick `lyricsOnly` one (LRCLIB only, no chord site) and the full one. If the lyrics come
  first, the song opens and plays at once with a "looking for the chords…" banner, and the chords are added to
  the playing song (same sync) when the full request brings them. Nothing waits for a confirmation: a song with
  lyrics or chords missing opens as is (the ⋮ menu has the helper search).
- One **shared AudioContext** for the page, created and resumed inside the first tap (iOS Safari requirement)
  and resumed again when iOS suspends it.
- **Car audio (Android Auto / CarPlay):** the app only listens, so the context gets no output device where the
  browser allows it (`sinkId: { type: 'none' }`, Chromium 110+); elsewhere (except iOS) it is suspended while no
  recording runs. Otherwise the car switches to the phone and pauses the radio being identified. When a car /
  Bluetooth microphone is connected, the phone's own microphone is chosen (falling back to the default), and a
  recording stops with a message if the system takes the microphone (a phone call). Playback (YouTube) still goes
  to the car.
- **Silent-mic detection:** if every clip is near silence (RMS < 0.002) the app says "the mic heard almost
  nothing" instead of "not found".
- **`?debug`** (remembered per device, `?debug=0` turns it off) shows the last 5 recordings with playback,
  level (RMS/peak) and the server's answer.

### Song screen
- **Header:** one row with the ChordEar logo (→ home; the name is hidden below 374 px), ☆ rate, ❤️ favorite,
  ▷♪ play-along menu, ⋮ and ⚠️ report a problem; right under it the title, the artist with the sync status, and a
  credit line for the chord site (linked to the sheet) and the lyrics source. Short landscape: all in one row. The
  app's top bar (language toggle) is not shown on this screen.
- **Navigation:** the phone/browser **Back** returns to the previous screen (e.g. song → the same search results
  or surprise draw → home). Recording/loading steps are not replayed. The app logo/Home button always goes
  directly home. Navigation preserves the URL options (`?demo`, `?debug`).
- **❤️ Favorites** (also addable from the recent list with ♡) and **recent songs** (last 10) on the home screen.
- **Long-press a line** (600 ms, vibration + toast) re-syncs the clock to that line; a tap never seeks.
  The **Re-sync** button records 5 s and re-anchors from the mic. A pulsing red dot on its microphone icon
  marks the recording (steady with reduced motion); the button stays busy until recognition finishes,
  preventing duplicate recordings. Recording/recognition errors are shown without changing the sync position.
- **Follow-scroll:** the current line is kept in view until you scroll; **⤓ Back to current line** resumes it.
- **Current line:** a subtle teal background and an accent at the start of the lyrics (left for English,
  right for Hebrew) mark the playing line without changing its font size, weight or wrapping, on desktop,
  mobile and the installed PWA.
- **Key & capo popover** (non-modal): transpose, capo, text size (14–40 px), 🎤 *Detect key*.
- Tap a chord → **fingering diagram**. **⋮ menu**: switch chord source, rate, "find other lyrics/chords".
- Lyrics direction follows the displayed words, not the recognition title or saved language, so Hebrew lyrics
  remain right-to-left even in older cached songs marked as English. Chord names stay left-to-right.
- **No chord site has the chords** → *Create chords from the playing song*: while the song plays (mic, or ▶ in the
  background), 8 s chunks are analysed in the browser (chroma vs 24 major/minor triads + Viterbi smoothing,
  `packages/core/src/chordRecognition.ts`) and the chords are added to the lyrics as source *auto (from audio)*,
  with a note that they are basic and may be wrong. Desktop Chrome / Edge can use **the tab's own sound** instead
  of the mic ("Also share tab audio"). A "the mic is on – keep quiet" banner shows while the mic records.
- **Rating dialog** and **key detection** — see below.
- **Helper search sheet** (⋮ → find another; opens by itself for a song from the search with lyrics or chords
  missing, and after a mic match only when nothing at all was found – a partial song opens as is): editable
  title/artist, chord-sheet candidates from all sites (with rating/votes) and LRCLIB lyrics versions (✓ synced).
  Picking one reloads the song with that exact `chordsId` / `lyricsId` and keeps the current sync.

### New-song search
- One bar for the song and/or singer (searched as free text), with a small **🎙️** to say it (Web Speech API, when
  the browser has it; the Hebrew / English song choice is in the heading row) and a **🔍** button (Enter searches
  too). Under it: *Surprise me* and *Previous surprises*.
- Results from the iTunes Search API + LRCLIB, with artwork.
- **Play the song** from the song screen's outlined play-triangle icon with a musical note inside:
  a YouTube mini-player plays the official audio/video and
  **the player drives the sync** (the clock follows `getCurrentTime()`, re-anchors on > 150 ms drift, mirrors
  pause/buffering). iOS only starts playback from a tap on the video itself, so the app shows
  "Tap ▶ on the video". The player keeps YouTube's **200×200 px minimum** (356×200), except on short
  landscape screens (≤ 500 px high) and when collapsed.

### PWA, updates & storage
- **App icon:** an orange guitar pick with a dark, simplified chord diagram. The header, favicon,
  Android/PWA and Apple touch icons share this design. Regenerate the assets with
  `npm run icons -w @chordear/web` after editing `web/scripts/generate-icons.mjs`.
- Installable PWA (an "Install app" button where the browser offers it – Chrome, Samsung Internet…; otherwise the
  steps in the browser's menu: iOS "Share → Add to Home Screen", Samsung Internet "☰ → Add page to → Home screen",
  Chrome / Firefox ⋮; also after a failed install), Wake Lock while a song plays.
- **Updates in prompt mode:** a "New version available – Update" banner, plus **Check for updates** and the
  version (`__APP_VERSION__` from `web/package.json`, build time, git sha) in *About & your data*. Versions from before
  5.12.2026 updated by themselves and have no such banner, so the new version waited behind them for ever (a browser
  kept showing – and installing – the old app with its old icon); `web/public/sw-takeover.js` (imported by the
  service worker) detects them by their precached `/registerSW.js`, takes over at once and reloads their windows.
- **Storage:** favorites, recent songs and settings live in `localStorage` on the device only (no account).
  The app asks for `navigator.storage.persist()` when installed or when the first favorite is added, and
  shows the storage status. **Export / import** the songs as a JSON file. Note: on **iPhone, the installed
  app has its own storage, separate from Safari**; on Android, the installed app shares storage with Chrome.

## Key matching

Chord sheets are often in another key than the recording (written for a capo, or transposed by the
uploader). Two fixes:

- **Capo from the sheet**: Ultimate Guitar metadata and Tab4U / Nagnu text lines ("Capo
  on the second fret", "קאפו 2") become `SongData.capo` (+ `key`). The song screen then starts at
  capo N with the shapes as written, and the key shows how it sounds.
- **From the audio** (`packages/core/src/keymatch.ts`, `web/src/audio/chroma.ts`): after a
  mic-identified song is shown, the matched clip is turned into 100 ms chroma frames (Hann 4096,
  radix-2 FFT, 55 Hz–2 kHz → 12 pitch classes) and correlated with the chord expected at each moment
  for every shift −6..+5 (timing-free histogram fallback for unsynced songs). Confidence ≥ 0.25
  applies the shift with an Undo notice, ≥ 0.15 suggests it (histogram: 0.35 / 0.2); manual key
  changes are never overridden. Mic re-syncs refine it, and **Key & capo → 🎤 Detect key** records
  8 s on demand. It runs when the browser is idle after the song is displayed (0 ms added to opening;
  ~29 ms per 10 s clip in Node).

## Feedback & analysis

On the song screen, **☆ (header)** or **⋮ → Rate / דרג** opens a bottom sheet with optional 1–5
star ratings for *song detection, lyrics, sync, key, chords* plus an optional comment (≤ 1000
chars). Unrated categories are simply omitted. After sending, the song is remembered as rated on
the device (★; rating again is allowed). If the request fails (offline, 5xx, 429) the rating is
queued in `localStorage` (`chordear.feedbackQueue`) and re-sent on the next app start or when the
browser comes back online (`web/src/feedback/queue.ts`).

**Report a problem (⚠️, every screen):** the top bar (on the song screen: its header row) has a ⚠️ button that
sends a `report` with an optional comment plus the recent context: screen, message shown, the song on screen
(sources, lines with chords, chord sheet URL, sites that didn't answer, how it was found), the last 20 app events,
app version and device (`web/src/feedback/report.ts`). Reports are queued offline like ratings.

**Automatic reports:** when an identified song (title + artist, not a source the user picked) is served without
lyrics or chords, or not found at all, the server writes an `auto` record to `feedback` with what each source
answered – one document per song per day with a `count` (`functions/src/feedback.ts` → `autoReport`).
`npm run feedback:report` lists problem reports and automatic reports in their own sections.

Every rating carries diagnostics, built in `web/src/feedback/context.ts`:

| Group | Fields |
|---|---|
| `song` | title, artist, lang, durationMs, synced, `sources.lyrics` / `sources.chords`, lineCount, chordLineCount |
| `context.origin` | `mic` \| `search` \| `recent` \| `favorite` |
| `context.recognition` (mic only) | provider (`shazam`/`audd`), offsetMs, matched clip (`4s`/`7s`/`10s` snapshot), attempt, timeToMatchMs, recognizeCalls, clip `{seconds, rms, peak}` |
| `context.playback` | positionMs and current lineIndex at rating time, paused, long-press re-syncs + their drift (ms), mic re-syncs + drift, mic re-sync misses |
| `context.settings` | transpose, capo, fontSize, current chordsSource, chordSourcesTried (⋮ menu switches), sheetCapo / sheetKey (as the chord sheet states them) |
| `context.keyMatch` (when run) | detected shift (−6..+5), confidence, method (`timed`/`histogram`/`none`), frames, processing ms, runs, source (`auto`/`resync`/`manual`), outcome (`applied`/`suggest`/`undone`/`accepted`/`same`/`unsure`) |
| `context.app` | version, buildTime, gitSha, uiLang, standalone (installed PWA), platform, userAgent, screen, viewport, online |
| `deviceId`, `clientTs` | anonymous random id per device (no personal data); client time of the rating |

The backend validates strictly (integer ratings 1–5, at least one rating or a comment, capped
lengths, a bounded `context` object), stores the rating in the Firestore collection **`feedback`**
with a server `createdAt`, a salted SHA-256 `ipHash` (salt: env `FEEDBACK_IP_SALT`, default the
project id; the raw IP is never stored) and — when the song is in the server cache — the cached
`server.sources`, and logs one structured `feedback` line (ratings, song, sources, origin,
provider, version) to Cloud Logging. The Vercel backend has no database: it only logs.

- Firestore console: https://console.firebase.google.com/project/chordear/firestore/databases/-default-/data/~2Ffeedback
- Logs: Google Cloud console → Logging, query `jsonPayload.message="feedback"`.
- Report (uses your Firebase CLI login, `npx firebase-tools login`):

  ```powershell
  npm run feedback:report                        # averages, breakdowns, worst songs, feedback.csv
  npm run feedback:report -- --days 7            # last week only
  npm run feedback:report -- --json raw.json     # also save the raw documents
  npm run feedback:report -- --input raw.json    # re-analyze a saved export offline
  ```

  It prints the count, average per category, breakdowns by chords source, lyrics source, song
  language, synced, origin, recognition provider, platform and app version, the worst-rated songs
  with their comments, and writes `feedback.csv` (git-ignored; one row per rating, all fields).
  Set `FIRESTORE_ACCESS_TOKEN` to use another token (e.g. `gcloud auth print-access-token`).

### "Surprise me" pool backup
The live pool is the Firestore `surprise` collection (seeded from `functions/src/surpriseSeed.ts`). Waiting
(`pending`) seed songs are checked by the scheduled `checkSurpriseSongs` (every 30 minutes): each round every chord
site not marked as blocked gets **at most one song lookup**, and the songs' lyrics are looked up first (up to 2 per
chord site; songs without synced lyrics are given up before any chord site is asked). A song tries its language's
sites in priority order, one per round, and is given up after the last one without a good fit. Songs users play
still join the pool, judged on the data they were served, with no extra request to any site.

**What makes a song good for the pool** (`isGoodForSurprise` in `functions/src/surprisePool.ts`): synced lyrics,
chords from a chord site (not created from the audio), and at least **60% of the sung lines** matched to the chord
sheet. Empty lines (instrumental breaks) and filler lines ("la la la", "oh yeah", "לה לה", "או-או") are not counted.
Until 2026-12-12 it was 70% of all lines, which rejected songs such as Wonderwall, Hallelujah and Karma Police only
because of their fillers. A song rated below 2 on average after 5 ratings leaves the pool.

**Songs users play:** only the full `/api/song` answer is offered to the pool. The app's quick `lyricsOnly` look
(sent beside the full request when the mic identifies a song) has no chords and is never judged. Each server
instance writes a good song once (`createPoolRecorder`). From 2026-12-09 to 2026-12-12 the quick look was judged
first and blocked the full answer, so songs identified by the mic never joined; the 19 missed songs were added from
the log and the song cache, and regression tests in `handlers.test.ts` / `surprisePool.test.ts` play the mic flow.
Every song that joins is logged (`stat pool`), so the dashboard shows it before the daily backup.
A copy is kept in git as `data/surprise-pool.json`: the **Surprise pool backup** workflow runs daily and commits the
file whenever it changes. By hand: `npm run surprise:export`. Counts per language and status, and how many songs were
checked lately: `npm run surprise:status` (`-- --hours 6` for a longer window; count queries, a few reads).

### Sites status and blocked sites
`npm run sites:status` lists every site songs come from: songs served from it (song cache), the last one, and
whether it is marked as blocking our server (`-- --quick`: the marks only, without reading the song cache). Marks live
in Firestore `blockedSites/{id}`; a marked site is not requested by any server instance (they re-read the marks every
5 minutes). How a site gets marked (`adapters/chords/breaker.ts`, `blockedSites.ts`, since 2026-12-26):
- **Timeouts and network errors never mark a site.** After 3 failures in a row the server instance pauses the site
  for 5 minutes, then 15, then 60 while it keeps failing; any answer resets this.
- **Failures that never reached the site don't count** (`NotSentError`: our own pace limit, a failure remembered from
  a moment ago such as Unichord's catalog).
- **3 refusals in a row** (HTTP 403/429 or a block page) mark the site **temporarily** – unless other sites failed in
  the same 10 minutes (then the problem is our server's network: no mark).
- A temporary mark is **re-checked** by the scheduled job with one lookup 10 minutes, 12, 24 and 48 hours after it was
  set. Any answer (even "not found") removes the mark; only when all four fail does it become **permanent**.
- A permanent mark (or one set by hand) is removed by hand only: delete its document.
- Every change is logged (`stat site`), and the job logs the marks every run: the dashboard shows them in red on the
  overview.
- `/api/song` answers carry `blockedSites` (the chord sites marked right now, from memory): the app shows a small red
  dot next to them in the ⋮ chords-source menu (kept 12 hours in localStorage, not stored with the song).

Current state (2026-12-26):
- **Tab4U**: unmarked by hand. It answers normally; song pages get a 20 s limit, search pages 8 s.
- **Nagnu**: its hand mark was turned into a temporary one, and the server's re-check got an answer, so the mark was
  removed and Nagnu is in use again.
- **Unichord**: stays marked (the owner's choice). Its home page no longer lists its catalog.
- **E-Chords was removed** from the code, the search and the app: it still answered the server's re-check with HTTP
  403 (Cloudflare blocks requests from cloud servers), and it never served a song.
- Every open site contributed songs (log since 2026-12-05):

  | Site | Songs served to users | Approved in the pool check |
  |---|---|---|
  | Ultimate Guitar | 117 | 350 |
  | Tab4U | 82 | 237 |
  | Unichord | 11 | 21 |
  | Tavim Lekulam | 3 | 10 |
  | Tabs4Acoustic | 0 | 28 |

**Request pacing:** user requests go through per-host limits (`HOST_LIMITS_PER_MINUTE` in
`functions/src/hostLimiter.ts`, e.g. 12/min Tab4U, 6/min for the small sites). Automated / background requests
(scheduled jobs, scripts) are paced to **0.5 a minute per site on average, never two within 60 s**
(`PacedLimiter`). The pool check: each chord site at most one song lookup per 30-minute round; lyrics hosts
(LRCLIB, iTunes) 10–20 s apart, only as many lookups as the chord sites need. The YouTube Data API (a quota, not a
site) 3–6 s apart.

### Costs ($0 target)
ChordEar is a family app: the target is **$0 a month**. Everything below fits the free tiers. Check it any time in
the **Costs** tab of `npm run stats:dashboard`, which shows the month's usage against every free tier, the cost so
far, a projection, and things worth acting on.

**What could cost money, and how it is kept free:**

| What | Free tier | How it stays free |
|---|---|---|
| Cloud Functions CPU / memory (`api`, `checkSurpriseSongs`) | 180,000 vCPU-s and 360,000 GiB-s a month, for all services together | Cloud Run bills a whole request, **waiting included**. The pool check mostly waits for its pacing, so it runs with a sixth of a vCPU and 256 MiB (`cpu: 'gcf_gen1'`), and a run with no waiting song ends at once. Complete songs are cached 180 days, so a song is fetched from the slow chord sites rarely. `maxInstances: 3` caps the worst case. |
| Firestore | 50,000 reads, 20,000 writes and 20,000 deletes **a day**, 1 GiB | 1–3 reads per song lookup. The "Surprise me" list is read from one document. Statistics go to the log, not Firestore. Admin tools read little: prefer `npm run sites:status -- --quick`. |
| Outbound traffic from `me-west1` | none (the free 1 GB is North America only) | Responses are gzipped (a song shrinks ~4–5×). Cents even at 100× today's traffic. |
| Artifact Registry (function images) | 0.5 GB | A cleanup policy deletes images older than a day (`firebase functions:artifacts:setpolicy --location me-west1`). |
| Hosting | 360 MB a day, 10 GB stored | The app is ~0.6 MB and the PWA caches it. |
| Logging | 50 GB a month | Statistics are a few KB a day. |
| Cloud Build, Scheduler | 2,500 build minutes, 3 jobs | One scheduled job. |
| YouTube Data API | 10,000 units a day (a search = 100 units + 1 for the video details ≈ 99 searches) | Not billed: past the quota YouTube refuses. Each song is searched **once ever**: a found video is kept for good on the server and on the device. **Proactive search** of "Surprise me" songs without a video runs only in the last hour before the quota resets (midnight Pacific time = 10:00 in Israel in winter). Before every search it reads the day's total use (users' searches included) from Cloud Monitoring and stops before it would pass **90% (9,000 units ≈ 90 searches)**, with a 400-unit margin for late data. API only, never the results page; any error stops it. |

**Rules for changes:**
1. No billed waiting: don't sleep inside a request or a scheduled run on a full vCPU. Pace with a small instance, or
   end the run and continue in the next one.
2. Don't add a Firestore read or write to every request, and don't scan collections in a loop.
3. Anything that searches YouTube must reuse the stored video first.
4. After deploying a change that touches the server, check the Costs tab the next day.

**Alerts:** a ₪3.50 (≈$1) monthly budget on the billing account, with email at 50%, 90%, 100% and 150% of the actual
spend and at 100% of the forecast. There is no automatic billing stop: Google has no hard cap. A stop would need a
Pub/Sub budget notification and a function that unlinks billing, which also stops the app; it was decided not to
add one for now.

### Song statistics dashboard
`npm run stats:dashboard` writes `stats/dashboard.html` (git-ignored, for the developer only) and opens it: an RTL
page with period / language / list filters and six tabs:
- **Overview**: lookups, success rate, cache share, lookup time, song views, devices, play time, recognitions, feedback,
  and activity per day.
- **Download & sources**: lyrics and chord sources, lookup time, problems (missing lyrics or chords, not found), what
  each chord or lyrics site answered (found, not found, timeout, blocking), sites that didn't answer, lookup types,
  songs with problems, mic recognition and sites marked as blocking.
- **Usage**: how long songs stayed open and played, how far users got, how a song was opened (mic, search, surprise,
  recent, favorites), actions (rating, video, chord-source change, re-sync), devices, versions, ratings and comments.
- **Songs**: by language, genre and artist; one row per song with lookups, views, play time, progress and rating.
- **1500 list**: pool status per language, rejection reasons, original vs user-added songs, which list songs were
  played, and the full list. A "removed and rejected" section covers the chosen period:
  - From the background check's log (`surprise round checked`): songs rejected automatically (per day, by reason,
    by language and by the step where they stopped), approved, and moved on to the next site.
  - From diffs of the daily pool backups in git: songs removed from the list, songs rejected for low ratings, and
    the history of every backup.
- **Costs**: every possible cost of the project. For each item it shows this month's usage, its free tier, how much
  of the tier is used, the cost so far and a projection to the month's end (from the last 3 days' pace), set
  against the ₪3.50 (≈$1) budget and its alerts. Items covered:
  - Firestore: reads, writes and deletes per day, and storage.
  - Cloud Functions (Cloud Run): requests, vCPU and memory seconds per service, and egress.
  - Cloud Logging, Artifact Registry (function images), Cloud Storage (deploy buckets), Cloud Build minutes, Cloud
    Scheduler jobs, and Hosting transfer and storage.
  - The YouTube API quota, and the services that are free.

  The cost table and totals are for the billing month. The charts below them follow the period filter (today,
  24 hours, 7 / 30 / 90 days, everything), reaching back through every month kept in `stats/costs.json`: CPU per
  day and per service (a deleted service is marked as deleted), Firestore reads and writes, YouTube quota units, and
  Artifact Registry. Artifact Registry shows each repository's size now, read from the repository itself, plus the
  daily peak from Cloud Monitoring (which reads higher than the actual size).

  The tab also lists things worth acting on (leftovers from the old region, image cleanup, a service using a lot of
  CPU). Usage comes from Cloud Monitoring, Cloud Run, Cloud Build and Cloud Scheduler, all read for free. Prices come
  from the Google Cloud price catalog (cached in `stats/prices.json` for 30 days). One snapshot a month is kept in
  `stats/costs.json`. Costs are estimates from usage × list price; the actual bill is only in the billing console.

**No Firestore reads.** The server writes statistics only to its log (Cloud Logging, free at this volume):
- `stat song`: every `/song` lookup (sources, time, cache, what each site answered).
- `stat usage`: the app's anonymous report of a song view, sent with `sendBeacon` to `/api/stats` when the user
  leaves the song or the app goes to the background. It contains the song, open and play time, the furthest line,
  video, rating, and the random device id; no personal data.
- `stat install`: a step of installing the app (offered, prompted, accepted / dismissed, error with its message,
  installed, menu steps shown), with the browser (`samsung`, `chrome`, `ios`…), the random device id and the
  user agent, sent to `/api/stats` – so a failed install can be seen without a report.
- `stat video`: every YouTube search: who asked (`source: user` with the app's random device id, or `auto` for the
  proactive search of the pool check), the song, the kind (find, replace a video that wouldn't play, list versions),
  the result and the quota units. Shown in the Costs tab under "YouTube searches". Plays of a stored video never ask
  YouTube and aren't listed.
- `stat pool`: a song a user played joined the "Surprise me" pool (`outcome: added`) or approved a waiting seed song
  (`approved`). The dashboard adds these to the daily git backup of the pool, so new songs show at once.
- Genre comes from data already fetched: Shazam's `genres.primary` and the iTunes search's `primaryGenreName`.

The tool reads these logs through the Logging API, together with `recognize`, `feedback` and blocked-site entries,
from the `api` service and the pool check (`checksurprisesongs`). Each run fetches only the entries newer than the
last run (usually 1 request), looking 15 minutes back for entries that reach the log late, and keeps them in
`stats/events.jsonl` (each entry once, by its log id; one run at a time, `stats/.lock`), so history outlives the
log's 30-day retention. Days are Israel calendar days, except the daily free quotas (Firestore, Hosting, YouTube),
which are counted on the quota day that resets at midnight Pacific time (10:00 in Israel in winter): counts are read
hourly from Cloud Monitoring, and CPU time is weighed by the CPU / memory of the revision that ran each hour. The
pool comes from `data/surprise-pool.json` on
`origin/main` (the backup job runs late in the day on GitHub) plus the `stat pool` entries since.
`-- --offline` makes no request at all; `-- --no-open` only writes the file.

## API

All endpoints are `POST` (other methods → 405), rate-limited per IP (429 with `Retry-After`), and return
`{ error: code }` on failure (500 `internal` for unexpected errors). Text fields are ≤ 200 chars.

| Endpoint | Request → response | Limit / errors |
|---|---|---|
| `/api/recognize` | raw audio body (`audio/*`, `video/webm\|mp4` or `application/octet-stream`, ≤ 2 MB) → `{ match: { title, artist, durationMs?, offsetMs, provider?, genre? } \| null }` | 40/min · 400 empty body, 413 too large, 415 wrong type or `unsupported-audio`, 502 all recognizers failed |
| `/api/song` | `{ title, artist, durationMs?, chordsSource?, chordsId?, lyricsId?, lyricsOnly? }` → `SongData` (with `capo?`, `key?`) | 60/min · 400 invalid, 404 `not-found` |
| `/api/search` | `{ query?, title?, artist?, lang?: 'he'\|'en' }` (query or title required) → `{ results: SearchResult[] }` (≤ 10) | 30/min · 400, 502 every provider failed |
| `/api/candidates` | `{ title, artist, durationMs? }` → `{ lyrics: LyricsCandidate[] (≤ 8), chords: ChordsCandidate[] (≤ 12) }` | 20/min · 400 |
| `/api/video` | `{ title, artist, durationMs?, list?, exclude?, device? }` → `{ video: { provider: 'youtube', id, title, channel?, durationMs? } \| null }` (`list: true` → `{ videos }`; `exclude`: ≤ 10 ids that wouldn't play, replaced by the next version; `device`: the app's random id, for the statistics) | 20/min · 400, 502 YouTube blocked the request |
| `/api/surprise` | `{ lang: 'he'\|'en', exclude?: string[] (≤ 30) }` → `{ results: SearchResult[] }` (5 checked songs: 3 in `lang`, 2 in the other) | 30/min · 400 |
| `/api/feedback` | `kind`: `song` (ratings), `general` (category + comment) or `report` (comment optional) + `context` → 201 `{ id }` | 10/min · 400 invalid, 413 body over 16 KB |
| `/api/stats` | the app's usage report of a song view (`UsageStat` in `functions/src/stats.ts`; JSON, also as `text/plain` from `sendBeacon`), or a step of installing the app (`InstallStat`: `kind: 'install'`, stage, browser) → 204; only logged | 30/min · 400 invalid or unknown field, 413 over 4 KB |

Notes:
- **Recognition**: Shazam (`shazamio-core` WASM fingerprint) reads the WAV directly; MP3/MP4-AAC are decoded by
  the same WASM module. WebM/Opus needs `ffmpeg` on `PATH` or `FFMPEG_PATH` (not on the deployed function), else
  415 `unsupported-audio`. AudD is a fallback only when `AUDD_API_TOKEN` is set.
- **Song**: `chordsSource` is one of `tab4u`, `nagnu`, `ultimate-guitar`, `tavimlekulam`, `unichord`,
  `tabs4acoustic`. Manual free text can be sent
  as `title` with `artist: ''`. `chordsId` / `lyricsId` (from `/api/candidates`) pin that exact chord sheet /
  LRCLIB track; a failing pick falls back to the automatic lookup. A `chordsId` whose URL is not an https URL on
  its chord site's hosts is rejected with 400 (SSRF protection, `functions/src/adapters/chords/chordsId.ts`).
  `lyricsOnly: true` asks no chord site (the app's quick first look; a cached complete song is still returned, and the
  request is never reported as incomplete; its statistic is marked `quick`). Every lookup is logged as `stat song`
  (see the statistics dashboard). `sources` also carries `chordsUrl`, `lyricsId` and `unavailable` (main chord
  sites that did not answer) when known. Types: [`web/src/api/types.ts`](web/src/api/types.ts).
- **Search**: iTunes Search API (Israeli store, plus the US store for Latin text) merged with LRCLIB, ranked by
  similarity; identical queries cached in memory for 10 minutes. iTunes results carry the store's `genre`.
- **Candidates**: LRCLIB tracks (also searched under the song's iTunes aliases) and chord sheets from all chord
  sites in parallel; slow or failing sites are skipped.
- **Video**: scrapes the YouTube results page, or uses the YouTube Data API v3 when `YOUTUBE_API_KEY` is set
  (falling back to the scrape). Prefers the **original recording**: a fitting duration, "- Topic"/VEVO/artist
  channels and "official audio". Live performances (live, concert, session, unplugged, Tiny Desk, festival, tour,
  "בהופעה", "מופע"…) get the strongest penalty, then covers, karaoke, lyrics videos, remixes, medleys and full albums,
  unless the song's own name has the word ("Live Forever"). A video longer than the song loses more the longer it is
  (a clip with an intro or a skit). Without the song's length, videos over 7 minutes, and more so over 10, lose.
  A found video is **kept for good** (Firestore `videos`, marked with the rules version `pick`), so each song is searched
  on YouTube once; misses are remembered 6 hours in memory. The app also keeps the video on the device, and a video
  that won't play there is replaced through `exclude` (the server picks the next version and stores it instead).
  Checked "Surprise me" songs get their video ahead of time from the leftover quota (see [Costs](#costs-0-target)).
  The same leftover quota searches again, once, for pool songs whose stored video predates the current rules and
  looks live or long; when nothing better is found, the stored video stays.
- Complete songs are cached 180 days in Firestore `songs`. Firestore rules deny all client access; only the function
  (Admin SDK) reads/writes `songs`, `videos`, `feedback`, `surprise`, `surpriseMeta` and `blockedSites`.
- Responses over 1 KB are gzipped when the client accepts it (the function's outbound traffic has no free tier in
  `me-west1`).

## Deploy

Every push to `main` runs `npm run check` and, if it passes, publishes automatically
([.github/workflows/deploy.yml](.github/workflows/deploy.yml)). The workflow picks the backend mode:

| Mode | How to turn on | Status |
|---|---|---|
| **Firebase backend** | Blaze plan + Firestore, repo variable `BACKEND_ENABLED=true` | **In use** (live site) |
| **Vercel backend** (optional) | Repo secret `VERCEL_TOKEN` (and `BACKEND_ENABLED` not `true`) | Free Hobby plan, no credit card |
| **Demo** | Neither of the above | Website only, built with `VITE_DEMO=1` |

GitHub deploys to Firebase with the `github-deployer` service account, whose key is the repo secret
`FIREBASE_SERVICE_ACCOUNT_CHORDEAR`. Optional repo secrets `YOUTUBE_API_KEY` and `AUDD_API_TOKEN` are written to
`functions/.env.chordear` (git-ignored) at deploy time and reach the function as environment variables.

### Google Analytics

The web app reports screen views (`screen_view`) and the app events from `recordEvent` (`song`, `listen`, `open`,
`playAlong`, `speech`…) to Google Analytics for Firebase ([web/src/analytics.ts](web/src/analytics.ts)). It is on
only in production builds on a real host (never on `localhost`, in unit tests or e2e) and only when the build has
the Firebase web app config:

1. Get the config: `npx firebase-tools apps:sdkconfig WEB --project chordear`.
2. GitHub → repo **Settings → Secrets and variables → Actions → Variables**: add `FIREBASE_API_KEY`,
   `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID` and `FIREBASE_MEASUREMENT_ID` (the deploy workflow passes them to
   the build as `VITE_FIREBASE_*`).
3. For manual deploys, put the same values in `web/.env.production.local` as `VITE_FIREBASE_*` (see
   `web/.env.example`).

Reports: Firebase console → Analytics (Realtime / Events), or the linked Google Analytics property.

### Firebase backend (Blaze plan)

Firebase Hosting serves the Vite build from `web/dist` (SPA routing). `/api/**` is rewritten to the `api`
Cloud Function (Functions v2, Node 22, `me-west1`, 512 MiB, 60 s timeout, `maxInstances: 3`), which uses
Firestore collections `songs` (180-day cache), `videos` (kept for good) and `feedback`. The scheduled
`checkSurpriseSongs` runs with a sixth of a vCPU and 256 MiB (see [Costs](#costs-0-target)).

1. Log in: `npx firebase-tools login`
2. Project: `.firebaserc` points at `chordear`. To use another project, edit `projects.default` in
   `.firebaserc` or run `npx firebase-tools use --add <project-id>`.
3. Cloud Functions need the **Blaze** plan. Usage stays inside the free tier, but set a budget alert first:
   Google Cloud console → Billing → Budgets & alerts → a budget of about **$1** (the live project: ₪3.50) with
   email alerts at 50%, 90%, 100% and 150% of the actual spend and at 100% of the forecast.
4. Create the Firestore database once (Firebase console → Firestore → Create, production mode).
5. Build and deploy from the repository root:

   ```powershell
   npm run build
   npx firebase-tools deploy                     # hosting + functions + firestore rules
   npx firebase-tools deploy --only hosting      # web app only
   npx firebase-tools deploy --only functions    # API only
   ```

   Predeploy hooks rebuild `web` and `functions`. The functions build type-checks and bundles
   `functions/src` together with `@chordear/core` into `functions/lib/index.js` with esbuild.

Optional function environment variables (`functions/.env` or `functions/.env.<project-id>`, both git-ignored):
`AUDD_API_TOKEN`, `YOUTUBE_API_KEY`, `FEEDBACK_IP_SALT`.

### Vercel backend (optional, no Blaze plan)

1. Create a free account at https://vercel.com/signup and a token at https://vercel.com/account/tokens.
2. GitHub → repo **Settings → Secrets and variables → Actions**: add secret `VERCEL_TOKEN`, and make sure the
   variable `BACKEND_ENABLED` is not `true`.
3. Re-run the **Deploy** workflow or push to `main`.

The workflow bundles `functions/src/vercel.ts` (`npm run build:vercel -w @chordear/functions`, Vercel Build
Output API), deploys it to the Vercel project `chordear-api` (override with repo variable `VERCEL_PROJECT`), then
builds the web app with `VITE_API_BASE=https://<project>.vercel.app` and deploys it to Firebase Hosting. CORS
allows `chordear.web.app` / `chordear.firebaseapp.com` (more via Vercel env `ALLOWED_ORIGINS`). Songs and videos
are cached in memory per warm instance; feedback is only logged.

Manual deploy: `cd functions && npm run build:vercel && npx vercel deploy --prebuilt --prod`.

## Development & testing

```powershell
npm ci
npm run dev -w @chordear/web      # http://localhost:5173 – add ?demo for the built-in demo song (no backend)
npm run verify                    # everything at once: typecheck + lint + unit + build + e2e (use before committing)
npm run check                     # typecheck + lint + unit tests + build, in parallel (tools/check-parallel.mjs)
npm run check:serial              # the same, one after another
npm test                          # unit tests only (Vitest projects core, web, functions)
npm run test:smoke                # live tests against the real sources (network; not in CI)
npm run test:e2e                  # Playwright, 4 device projects
```

**Testing policy:** checks always run in parallel – `npm run verify` locally, parallel jobs in CI, and when an
AI agent verifies a change it splits the test work across several agents at once (see
[.github/copilot-instructions.md](.github/copilot-instructions.md)). The E2E suite builds into `web/dist-e2e`
on its own port, so it never clashes with `npm run build`.

- **Unit tests:** 900+ tests in 78 files (`core`, `web` with jsdom, `functions` with recorded HTML/JSON fixtures).
- **Smoke tests** (`*.smoke.test.ts`): recognition, LRCLIB, Tab4U, Nagnu, Ultimate Guitar, Tabs4Acoustic,
  Tavim Lekulam / Unichord (`hebrewSites.smoke.test.ts`), search,
  candidates and YouTube against the live services.
- **E2E** (`web/e2e`): projects `desktop-chrome`, `android-chrome` (Pixel 7), `iphone-safari` (iPhone 14),
  `iphone-se` (WebKit); the mic is faked per page. Workers: `50%` of the CPUs locally, 3 on CI; override with
  `PW_WORKERS=<n>`. `PW_WEBKIT=0` skips WebKit. Run one device with
  `npm run test:e2e -- --project=iphone-safari`.
- **CI** ([.github/workflows/ci.yml](.github/workflows/ci.yml)): `npm run check` plus one E2E job per device
  project, in parallel.

### Debugging on real phones
- **Android:** connect via USB, open `chrome://inspect` in desktop Chrome and inspect the page / installed app.
- **iPhone:** open the site with **`?debug`** to see the last recordings, their level and the server's answer
  on the phone itself. With a Mac: Settings → Safari → Advanced → Web Inspector, then Safari → Develop menu.
  Without a Mac: [inspect.dev](https://inspect.dev) (Windows/Linux).
- **Backend logs:** `npx firebase-tools functions:log` (or Google Cloud console → Logging). Each recognition
  logs its attempts and the clip's level.
