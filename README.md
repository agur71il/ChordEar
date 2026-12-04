# ChordEar 🎸

Listen to a song, identify it, and show synced lyrics with guitar chords — in English and Hebrew.

Personal, non-profit project. Free services only. Hosted on Firebase.

## Docs
- [Design](docs/DESIGN.md) – architecture, sources, GUI
- [Work plan](docs/WORK_PLAN.md) – phases, experiments, test plan (Hebrew)

## Firebase Hosting

The local Firebase project is `chordear`. Hosting serves the Vite build from
`web/dist`, with single-page app routing enabled.

To deploy manually from the repository root:

```powershell
npx firebase-tools login
npx firebase-tools deploy --only hosting
```

Deployment builds the app first. The live site is https://chordear.web.app.
This deploys only Hosting, not Cloud Functions.

To configure automatic deployment from GitHub, run
`npx firebase-tools init hosting:github`, select `agur71il/ChordEar`, use
`npm ci && npm run build` as the build command, and select `main` for live
deployments. Review and commit the generated workflows before pushing them.

## Status
Planning.
