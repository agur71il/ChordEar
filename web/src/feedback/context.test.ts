import { describe, expect, it } from 'vitest'
import { demoSong } from '../api/demo'
import { appInfo, buildFeedback, deviceId, newSession, type ScreenState } from './context'

const screenState: ScreenState = {
  positionMs: 12_345.6,
  lineIndex: 2,
  paused: true,
  transpose: -2,
  capo: 3,
  fontSize: 24,
  longPressResyncs: [{ driftMs: 1500.4 }, { driftMs: null }],
}

describe('buildFeedback', () => {
  it('collects song, recognition, playback, settings and app context', () => {
    const session = newSession('mic', {
      provider: 'shazam',
      offsetMs: 42_000,
      snapshot: '7s',
      attempt: 2,
      timeToMatchMs: 17_890.2,
      recognizeCalls: 4,
      clip: { seconds: 7.0001, rms: 0.123456, peak: 0.98765 },
    })
    session.micResyncs.push({ driftMs: -800, matched: true }, { driftMs: null, matched: false })
    session.chordSourcesTried.push('ultimate-guitar', 'tab4u')
    const app = appInfo('en')
    const payload = buildFeedback({
      rating: { ratings: { detection: 5, sync: 2, lyrics: 0, chords: 7 }, comment: '  out of sync  ' },
      song: demoSong,
      session,
      screen: screenState,
      app,
      deviceId: 'device-1',
      now: new Date('2026-12-05T12:00:00Z'),
    })

    expect(payload).toEqual({
      ratings: { detection: 5, sync: 2 },
      comment: 'out of sync',
      song: {
        title: demoSong.title,
        artist: demoSong.artist,
        lang: 'he',
        durationMs: 30_000,
        synced: true,
        sources: { lyrics: 'demo', chords: 'demo' },
        lineCount: 7,
        chordLineCount: 7,
      },
      context: {
        origin: 'mic',
        recognition: {
          provider: 'shazam',
          offsetMs: 42_000,
          snapshot: '7s',
          attempt: 2,
          timeToMatchMs: 17_890,
          recognizeCalls: 4,
          clip: { seconds: 7, rms: 0.1235, peak: 0.9877 },
        },
        playback: {
          positionMs: 12_346,
          lineIndex: 2,
          paused: true,
          longPressResyncs: 2,
          longPressDriftMs: [1500],
          micResyncs: 1,
          micResyncDriftMs: [-800],
          micResyncMisses: 1,
        },
        settings: { transpose: -2, capo: 3, fontSize: 24, chordsSource: 'demo', chordSourcesTried: ['ultimate-guitar', 'tab4u'] },
        app,
      },
      deviceId: 'device-1',
      clientTs: '2026-12-05T12:00:00.000Z',
    })
  })

  it('omits recognition for searched songs and an empty comment', () => {
    const payload = buildFeedback({
      rating: { ratings: { lyrics: 1 }, comment: '   ' },
      song: demoSong,
      session: newSession('search'),
      screen: screenState,
      app: appInfo('he'),
      deviceId: 'd',
    })
    expect(payload.context.origin).toBe('search')
    expect(payload.context).not.toHaveProperty('recognition')
    expect(payload).not.toHaveProperty('comment')
  })

  it("includes the key detection and the sheet's capo/key", () => {
    const session = newSession('mic')
    session.keyMatch = { shift: 2, confidence: 0.41234, method: 'timed', frames: 98, ms: 31, runs: 2, source: 'resync', outcome: 'undone' }
    const payload = buildFeedback({
      rating: { ratings: { key: 2 }, comment: '' },
      song: { ...demoSong, capo: 3, key: 'Am' },
      session,
      screen: screenState,
      app: appInfo('he'),
      deviceId: 'd',
    })
    expect(payload.context.keyMatch).toEqual({
      shift: 2,
      confidence: 0.412,
      method: 'timed',
      frames: 98,
      ms: 31,
      runs: 2,
      source: 'resync',
      outcome: 'undone',
    })
    expect(payload.context.settings).toMatchObject({ sheetCapo: 3, sheetKey: 'Am' })
  })
})

describe('appInfo / deviceId', () => {
  it('reports the build, UI language and device without personal data', () => {
    const app = appInfo('he')
    expect(app).toMatchObject({ uiLang: 'he', standalone: false, online: true })
    expect(typeof app.version).toBe('string')
    expect(app.viewport.w).toBeGreaterThan(0)
    expect(app.userAgent.length).toBeLessThanOrEqual(400)
  })

  it('creates one random device id and keeps it', () => {
    const id = deviceId()
    expect(id).toMatch(/^[\w-]{8,64}$/)
    expect(deviceId()).toBe(id)
  })
})
