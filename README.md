# ChordEar 🎸

Listen to a song, identify it, and show synced lyrics with guitar chords — in English and Hebrew.

Personal, non-profit project. Free services only. Hosted on Firebase.

## Docs
- [Design](docs/DESIGN.md) – architecture, sources, GUI
- [Work plan](docs/WORK_PLAN.md) – phases, experiments, test plan (Hebrew)

## Deploy

Live site: **https://chordear.web.app**. Every push to `main` runs `npm run check` and, if it
passes, publishes automatically ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)).
The workflow picks the backend mode:

| Mode | How to turn on | Cost |
|---|---|---|
| **Vercel backend** (recommended without Blaze) | Add repo secret `VERCEL_TOKEN` | Free Hobby plan (non-commercial), no credit card |
| **Firebase backend** | Upgrade to Blaze, create Firestore, set repo variable `BACKEND_ENABLED=true` | Free quota; needs a card |
| **Demo** (default) | Nothing | Free |

GitHub deploys to Firebase with the `github-deployer` service account, whose key is the repo
secret `FIREBASE_SERVICE_ACCOUNT_CHORDEAR`.

### Vercel backend (no Blaze plan)

1. Create a free account at https://vercel.com/signup (continue with GitHub).
2. Create a token at https://vercel.com/account/tokens (scope: your Hobby account).
3. GitHub → repo **Settings → Secrets and variables → Actions → New repository secret**:
   name `VERCEL_TOKEN`, value = the token.
4. Re-run the **Deploy** workflow (Actions tab) or push to `main`.

The workflow bundles `functions/src/vercel.ts` with `npm run build:vercel -w @chordear/functions`
(Vercel Build Output API, `functions/.vercel/output`), deploys it to the Vercel project
`chordear-api` (override with repo variable `VERCEL_PROJECT`), then builds the web app with
`VITE_API_BASE=https://<project>.vercel.app` and deploys it to Firebase Hosting. The Vercel
backend allows CORS from `chordear.web.app` / `chordear.firebaseapp.com` (add more with the
Vercel env var `ALLOWED_ORIGINS`, comma-separated) and caches songs in memory per warm instance.
Optional Vercel env var: `AUDD_API_TOKEN`.

Manual deploy: `cd functions && npm run build:vercel && npx vercel deploy --prebuilt --prod`.

### Firebase backend (Blaze plan)

Firebase Hosting serves the Vite build from `web/dist` (SPA routing). `/api/**` is
rewritten to the `api` Cloud Function (Functions v2, `europe-west1`), which also uses
Firestore (`songs` collection) as a 30-day cache. Firestore rules deny all client access.

1. Log in: `npx firebase-tools login`
2. Project: `.firebaserc` points at `chordear` (live site https://chordear.web.app).
   To use another project, edit `projects.default` in `.firebaserc` or run
   `npx firebase-tools use --add <project-id>`.
3. Cloud Functions need the **Blaze** plan. Usage stays inside the free tier, but set a
   budget alert first: Google Cloud console → Billing → Budgets & alerts → budget of
   **$1** with email alerts. (`maxInstances: 3` and per-IP rate limits cap usage.)
4. Create the Firestore database once (Firebase console → Firestore → Create, production mode).
5. Build and deploy from the repository root:

   ```powershell
   npm run build
   npx firebase-tools deploy                     # hosting + functions + firestore rules
   npx firebase-tools deploy --only hosting      # web app only
   npx firebase-tools deploy --only functions    # API only
   ```

   Predeploy hooks rebuild `web` and `functions` automatically. The functions build
   (`npm run build -w functions`) type-checks and bundles `functions/src` together with
   `@chordear/core` into `functions/lib/index.js` with esbuild.

   No ffmpeg is needed: the web app records raw PCM (AudioWorklet) and uploads a 16 kHz
   mono 16-bit WAV (~320 KB per 10 s) on every browser, which Shazam's WASM fingerprinter
   reads directly. MP3/MP4-AAC uploads are decoded by the same WASM module; other formats
   (e.g. WebM/Opus) are only accepted when `ffmpeg` is on `PATH` or `FFMPEG_PATH` is set,
   otherwise they get 415 `unsupported-audio`. The function runs with 512 MiB.

Optional environment variable: `AUDD_API_TOKEN` enables AudD as a recognition fallback
after Shazam. Put it in `functions/.env` (git-ignored, deployed with the function) or a
project-specific `functions/.env.<project-id>`.

### API

- `POST /api/recognize` – raw audio body (`Content-Type: audio/*` such as `audio/wav`,
  `video/webm|mp4` or `application/octet-stream`, max 2 MB) →
  `{ match: { title, artist, durationMs?, offsetMs } | null }`.
  Errors: 400 empty body, 413 too large, 415 wrong type or `unsupported-audio` (undecodable
  format), 429 rate limited (40/min/IP), 502 all recognizers failed.
- `POST /api/song` – JSON `{ title, artist, durationMs?, chordsSource? }` → `SongData`
  (see `web/src/api/types.ts`), 404 `{ error: 'not-found' }`, 400 invalid input,
  429 rate limited (60/min/IP). `chordsSource` is one of `tab4u`, `nagnu`,
  `ultimate-guitar`, `e-chords`. Manual search: send the free text as `title` with
  `artist: ''`; it is passed to the sources as-is, and lyrics are retried with the
  title/artist the chord site resolved.

## Status
Live at https://chordear.web.app with the Firebase backend (Blaze plan, `BACKEND_ENABLED=true`).
