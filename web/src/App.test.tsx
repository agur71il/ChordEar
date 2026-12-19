import { describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { ApiError } from './api/http'
import type { Api, Recognition, RecordFn, Recording, SongData } from './api/types'
import { demoSong } from './api/demo'
import { MicError } from './hooks/recorder'
import { encodeWav16 } from './audio/wav'
import type { PostFeedback } from './feedback/queue'
import type { FeedbackPayload } from './feedback/context'
import type { GeneralFeedbackPayload } from './feedback/general'
import type { ProblemReportPayload } from './feedback/report'
import { echoSearch, openByName } from './test/openByName'

const englishSong = {
  ...demoSong,
  title: 'Example Song',
  artist: 'Artist B',
  lang: 'en' as const,
  lines: [{ timeMs: 0, text: 'Hello world', matched: true, segments: [{ chord: 'G', text: 'Hello world' }] }],
}

function setup(overrides: Partial<Api> = {}, record?: RecordFn, debug = false) {
  const api: Api = {
    recognize: vi.fn(async () => ({ title: demoSong.title, artist: demoSong.artist, offsetMs: 6_500 })),
    getSong: vi.fn(async () => demoSong),
    search: echoSearch(),
    ...overrides,
  }
  const rec: RecordFn = record ?? vi.fn(async () => ({ blob: new Blob(['x']), startedAt: 0 }))
  render(<App api={api} record={rec} now={() => 0} debug={debug} />)
  return { api, record: rec, user: userEvent.setup() }
}

const wavOf = (amplitude: number) => {
  const rate = 16_000
  return encodeWav16(Float32Array.from({ length: rate }, (_, i) => amplitude * Math.sin(i / 3)), rate)
}

describe('App', () => {
  it('identifies a song and opens it synced at the recognized position', async () => {
    const { api, user } = setup()
    await user.click(screen.getByRole('button', { name: 'האזן' }))

    expect(await screen.findByRole('heading', { name: demoSong.title })).toBeInTheDocument()
    expect(api.getSong).toHaveBeenCalledWith(expect.objectContaining({ title: demoSong.title }))
    // offset 6.5s -> second line (starts at 6s) is current
    const current = document.querySelector('li[aria-current="true"]')!
    const lyric = Array.from(current.querySelectorAll('.lyric'), (el) => el.textContent).join('')
    expect(lyric).toBe('שורה שנייה כאן מודגשת')
    expect(screen.getByRole('list')).toHaveAttribute('dir', 'rtl')
    expect(screen.getByText('מסונכרן')).toBeInTheDocument()
  })

  it('listens a second time before showing "not found"', async () => {
    const { api, record, user } = setup({ recognize: vi.fn(async () => null) })
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('לא זיהינו את השיר')
    expect(record).toHaveBeenCalledTimes(2)
    expect(api.recognize).toHaveBeenCalledTimes(2)
  })

  it('opens the song when the second listening window matches', async () => {
    const recognize = vi
      .fn<Api['recognize']>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ title: demoSong.title, artist: demoSong.artist, offsetMs: 0 })
    const { user } = setup({ recognize })
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    expect(await screen.findByRole('heading', { name: demoSong.title })).toBeInTheDocument()
  })

  it('says the microphone heard nothing when every window was silent', async () => {
    const record = vi.fn<RecordFn>(async () => ({ blob: wavOf(0), startedAt: 0 }))
    const { user } = setup({ recognize: vi.fn(async () => null) }, record)
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('המיקרופון כמעט לא שמע כלום')
  })

  it('names the song when it was identified but has no lyrics or chords', async () => {
    const { record, user } = setup({ getSong: vi.fn(async () => null) })
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(`זיהינו את "${demoSong.title}"`)
    expect(record).toHaveBeenCalledTimes(1)
  })

  it('shows the recordings and results in debug mode', async () => {
    let n = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test-${n++}`)
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const record = vi.fn<RecordFn>(async (_ms, _signal, options) => {
      options?.onSnapshot?.({ blob: wavOf(0.1), startedAt: 0 })
      return { blob: wavOf(0.1), startedAt: 0 }
    })
    const { user } = setup({ recognize: vi.fn(async () => null) }, record, true)
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    await screen.findByRole('alert')
    const panel = screen.getByRole('region', { name: 'Debug' })
    expect(within(panel).getAllByText('4s: no match')).toHaveLength(2)
    expect(within(panel).getAllByText('10s: no match')).toHaveLength(2)
    expect(panel.querySelectorAll('audio')).toHaveLength(4)
  })

  it('shows a message when the microphone is denied', async () => {
    const { api, user } = setup({}, vi.fn(async () => Promise.reject(new MicError('denied'))))
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('הגישה למיקרופון נדחתה')
    expect(api.recognize).not.toHaveBeenCalled()
  })

  it('opens a song from manual search (LTR for English)', async () => {
    const { api, user } = setup({ getSong: vi.fn(async () => englishSong) })
    await openByName(user, 'Example Song')
    expect(await screen.findByRole('heading', { name: 'Example Song' })).toBeInTheDocument()
    expect(api.getSong).toHaveBeenCalledWith({ title: 'Example Song', artist: '' })
    expect(screen.getByRole('list')).toHaveAttribute('dir', 'ltr')
  })

  it('returns home when listening is cancelled', async () => {
    let finish: () => void = () => {}
    const record = vi.fn<RecordFn>(
      (_ms, signal) =>
        new Promise<Recording>((resolve, reject) => {
          finish = () => resolve({ blob: new Blob(['x']), startedAt: 0 })
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
    )
    const { api, user } = setup({}, record)
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    expect(screen.getByText(/מאזין/)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('המיקרופון פועל – נא לשמור על שקט')
    await user.click(screen.getByRole('button', { name: 'ביטול' }))
    finish()
    expect(await screen.findByRole('button', { name: 'האזן' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(api.recognize).not.toHaveBeenCalled()
  })

  describe('microphone re-sync indicator', () => {
    it.each([true, false])('marks recording and clears busy state after recognition (matched: %s)', async (matched) => {
      let finishRecord: (recording: Recording) => void = () => {}
      let finishRecognize: (match: Recognition | null) => void = () => {}
      const record = vi.fn<RecordFn>(() => new Promise((resolve) => (finishRecord = resolve)))
      const recognize = vi.fn<Api['recognize']>(() => new Promise((resolve) => (finishRecognize = resolve)))
      const { user } = setup({ recognize }, record)
      await openByName(user, 'demo')
      await screen.findByRole('heading', { name: demoSong.title })
      const button = screen.getByRole('button', { name: 'סנכרן מחדש' })
      expect(button).toHaveAttribute('aria-busy', 'false')
      expect(button.querySelector('.mic-on-dot')).toBeNull()

      await user.click(button)
      expect(button).toHaveAttribute('aria-busy', 'true')
      expect(button).toBeDisabled()
      expect(button.querySelector('.resync-icon .mic-on-dot')).toBeInTheDocument()
      expect(screen.getByText(/^המיקרופון פועל/)).toBeInTheDocument()
      await user.click(button)
      expect(record).toHaveBeenCalledTimes(1)
      expect(record).toHaveBeenCalledWith(5_000)

      const recording = { blob: new Blob(['resync']), startedAt: 0 }
      await act(async () => finishRecord(recording))
      expect(recognize).toHaveBeenCalledWith(recording.blob)
      expect(button.querySelector('.mic-on-dot')).toBeNull()
      expect(button).toBeDisabled()
      expect(screen.getByText('מזהה…')).toBeInTheDocument()

      await act(async () => finishRecognize(
        matched ? { title: demoSong.title, artist: demoSong.artist, offsetMs: 6_500 } : null,
      ))
      expect(button).toHaveAttribute('aria-busy', 'false')
      expect(button).toBeEnabled()
      expect(button.querySelector('.mic-on-dot')).toBeNull()
      await waitFor(() => expect(document.querySelector('li[aria-current="true"]')).toBe(
        matched ? screen.getAllByRole('listitem')[1] : null,
      ))
    })

    it.each(['recording', 'recognizing'])('clears the indicator and allows retry after a %s error', async (phase) => {
      const record = vi.fn<RecordFn>(async () => {
        if (phase === 'recording') throw new MicError('denied')
        return { blob: new Blob(['resync']), startedAt: 0 }
      })
      const recognize = vi.fn<Api['recognize']>(async () => { throw new Error('Recognition failed') })
      const { user } = setup({ recognize }, record)
      await openByName(user, 'demo')
      await screen.findByRole('heading', { name: demoSong.title })
      const button = screen.getByRole('button', { name: 'סנכרן מחדש' })

      await user.click(button)
      expect(await screen.findByRole('alert')).toBeInTheDocument()
      expect(button).toHaveAttribute('aria-busy', 'false')
      expect(button).toBeEnabled()
      expect(button.querySelector('.mic-on-dot')).toBeNull()
      expect(document.querySelector('li[aria-current="true"]')).toBeNull()
      expect(recognize).toHaveBeenCalledTimes(phase === 'recording' ? 0 : 1)
      await user.click(button)
      expect(record).toHaveBeenCalledTimes(2)
    })

    it('does not carry the recording indicator or its result into another song', async () => {
      let finishRecord: (recording: Recording) => void = () => {}
      const record = vi.fn<RecordFn>(() => new Promise((resolve) => (finishRecord = resolve)))
      const getSong = vi.fn<Api['getSong']>(async (query) => query.title === 'Example Song' ? englishSong : demoSong)
      const { api, user } = setup({ getSong }, record)
      await openByName(user, 'demo')
      await screen.findByRole('heading', { name: demoSong.title })
      await user.click(screen.getByRole('button', { name: 'סנכרן מחדש' }))
      await user.click(screen.getByRole('button', { name: 'ChordEar – מסך הבית' }))
      await openByName(user, 'Example Song')
      await screen.findByRole('heading', { name: 'Example Song' })

      await act(async () => finishRecord({ blob: new Blob(['resync']), startedAt: 0 }))
      expect(api.recognize).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'סנכרן מחדש' })).toBeEnabled()
      expect(document.querySelector('.resync-icon .mic-on-dot')).toBeNull()
    })
  })

  describe('progressive recognition', () => {
    const MATCH = { title: demoSong.title, artist: demoSong.artist, offsetMs: 5_500 }
    // Started 1s before `now` (0): a 5.5s offset puts the song at 6.5s -> second line.
    const STARTED_AT = -1_000

    function controllableRecord() {
      const ctl = { snapshot: (() => {}) as (blob: Blob) => void, finish: () => {}, aborted: false, full: new Blob(['full']) }
      const record = vi.fn<RecordFn>(
        (_ms, signal, options) =>
          new Promise<Recording>((resolve, reject) => {
            ctl.snapshot = (blob) => options?.onSnapshot?.({ blob, startedAt: STARTED_AT })
            let done = false
            ctl.finish = () => {
              done = true
              resolve({ blob: ctl.full, startedAt: STARTED_AT })
            }
            signal?.addEventListener('abort', () => {
              if (done) return
              ctl.aborted = true
              reject(new DOMException('Aborted', 'AbortError'))
            })
          }),
      )
      return { record, ctl }
    }

    const currentLyric = () =>
      Array.from(document.querySelector('li[aria-current="true"]')!.querySelectorAll('.lyric'), (el) => el.textContent).join('')

    it('opens the song on a snapshot match without waiting for the full recording', async () => {
      const { record, ctl } = controllableRecord()
      let songLoaded: (song: typeof demoSong) => void = () => {}
      const getSong = vi.fn(() => new Promise<typeof demoSong>((resolve) => (songLoaded = resolve)))
      const { api, user } = setup({ recognize: vi.fn(async () => MATCH), getSong }, record)
      await user.click(screen.getByRole('button', { name: 'האזן' }))
      const snapshot = new Blob(['4s'])
      ctl.snapshot(snapshot)

      // Recognized: the song is named while its lyrics and chords are looked up (no "identifying…" any more).
      expect(await screen.findByText('מאתר מילים ואקורדים…')).toBeInTheDocument()
      expect(screen.getByText(MATCH.title)).toBeInTheDocument()
      expect(screen.queryByText('מזהה…')).not.toBeInTheDocument()
      expect(ctl.aborted).toBe(true)
      songLoaded(demoSong)
      expect(await screen.findByRole('heading', { name: demoSong.title })).toBeInTheDocument()
      expect(api.recognize).toHaveBeenCalledTimes(1)
      expect(api.recognize).toHaveBeenCalledWith(snapshot)
      expect(record).toHaveBeenCalledTimes(1)
      expect(record).toHaveBeenCalledWith(10_000, expect.any(AbortSignal), expect.objectContaining({ snapshotAtMs: [4_000, 7_000] }))
      expect(currentLyric()).toBe('שורה שנייה כאן מודגשת')
    })

    const lyricsOnlySong: SongData = {
      ...demoSong,
      sources: { lyrics: 'lrclib' },
      lines: demoSong.lines.map((l) => ({ ...l, segments: [{ text: l.text }], matched: false })),
    }
    const chordsOnScreen = () => document.querySelectorAll('.lyrics .chord-button').length

    it('plays the lyrics at once while the chords are looked for, then adds the chords to the playing song', async () => {
      const { ctl, record } = controllableRecord()
      let fullLoaded: (song: SongData | null) => void = () => {}
      const getSong = vi.fn<Api['getSong']>((q) =>
        q.lyricsOnly ? Promise.resolve(lyricsOnlySong) : new Promise((resolve) => (fullLoaded = resolve)),
      )
      const { user } = setup({ recognize: vi.fn(async () => MATCH), getSong }, record)
      await user.click(screen.getByRole('button', { name: 'האזן' }))
      ctl.snapshot(new Blob(['4s']))

      expect(await screen.findByText('מחפש אקורדים… הם יתווספו כאן ברגע שיימצאו')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: demoSong.title })).toBeInTheDocument()
      expect(chordsOnScreen()).toBe(0)
      expect(currentLyric()).toBe('שורה שנייה כאן מודגשת')
      expect(screen.queryByText('לא נמצאו אקורדים לשיר הזה.')).not.toBeInTheDocument()
      expect(getSong).toHaveBeenCalledWith({ title: MATCH.title, artist: MATCH.artist, lyricsOnly: true })
      expect(getSong).toHaveBeenCalledWith({ title: MATCH.title, artist: MATCH.artist })

      fullLoaded(demoSong)
      await waitFor(() => expect(chordsOnScreen()).toBeGreaterThan(0))
      expect(screen.queryByText(/מחפש אקורדים/)).not.toBeInTheDocument()
      // Same song, same position: the chords joined the lyrics that were already playing.
      expect(currentLyric()).toBe('שורה שנייה כאן מודגשת')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('says so when no chord site had the chords, without opening the helper search by itself', async () => {
      const { ctl, record } = controllableRecord()
      let fullLoaded: (song: SongData | null) => void = () => {}
      const getSong = vi.fn<Api['getSong']>((q) =>
        q.lyricsOnly ? Promise.resolve(lyricsOnlySong) : new Promise((resolve) => (fullLoaded = resolve)),
      )
      const candidates = vi.fn(async () => ({ lyrics: [], chords: [] }))
      const { user } = setup({ recognize: vi.fn(async () => MATCH), getSong, candidates }, record)
      await user.click(screen.getByRole('button', { name: 'האזן' }))
      ctl.snapshot(new Blob(['4s']))
      await screen.findByText(/מחפש אקורדים/)

      fullLoaded(lyricsOnlySong)
      expect(await screen.findByText('לא נמצאו אקורדים לשיר הזה.')).toBeInTheDocument()
      expect(screen.queryByText(/מחפש אקורדים/)).not.toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(currentLyric()).toBe('שורה שנייה כאן מודגשת')
    })

    it('falls back to the full clip when no snapshot matches', async () => {
      const { ctl, record } = controllableRecord()
      const recognize = vi.fn<Api['recognize']>().mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(MATCH)
      const { user } = setup({ recognize }, record)
      await user.click(screen.getByRole('button', { name: 'האזן' }))
      ctl.snapshot(new Blob(['4s']))
      await vi.waitFor(() => expect(recognize).toHaveBeenCalledTimes(1))
      await new Promise((r) => setTimeout(r))
      ctl.snapshot(new Blob(['7s']))
      await vi.waitFor(() => expect(recognize).toHaveBeenCalledTimes(2))
      await new Promise((r) => setTimeout(r))
      expect(screen.getByText(/מאזין/)).toBeInTheDocument()
      ctl.finish()

      expect(await screen.findByRole('heading', { name: demoSong.title })).toBeInTheDocument()
      expect(recognize).toHaveBeenCalledTimes(3)
      expect(recognize).toHaveBeenLastCalledWith(ctl.full)
      expect(ctl.aborted).toBe(false)
      expect(currentLyric()).toBe('שורה שנייה כאן מודגשת')
    })

    it('keeps one request in flight: skips snapshots meanwhile and sends the full clip after it', async () => {
      const { ctl, record } = controllableRecord()
      const replies: ((match: typeof MATCH | null) => void)[] = []
      const recognize = vi.fn<Api['recognize']>(() => new Promise((resolve) => replies.push(resolve)))
      const { user } = setup({ recognize }, record)
      await user.click(screen.getByRole('button', { name: 'האזן' }))
      ctl.snapshot(new Blob(['4s']))
      await vi.waitFor(() => expect(recognize).toHaveBeenCalledTimes(1))
      ctl.snapshot(new Blob(['7s']))
      ctl.finish()
      await new Promise((r) => setTimeout(r, 10))
      expect(recognize).toHaveBeenCalledTimes(1)

      replies[0]!(null)
      await vi.waitFor(() => expect(recognize).toHaveBeenCalledTimes(2))
      expect(recognize).toHaveBeenLastCalledWith(ctl.full)
      replies[1]!(MATCH)
      expect(await screen.findByRole('heading', { name: demoSong.title })).toBeInTheDocument()
    })

    it('ignores a snapshot response that arrives after cancelling', async () => {
      const { ctl, record } = controllableRecord()
      let reply: (match: typeof MATCH) => void = () => {}
      const recognize = vi.fn<Api['recognize']>(() => new Promise((resolve) => (reply = resolve)))
      const { api, user } = setup({ recognize }, record)
      await user.click(screen.getByRole('button', { name: 'האזן' }))
      ctl.snapshot(new Blob(['4s']))
      await vi.waitFor(() => expect(recognize).toHaveBeenCalledTimes(1))
      await user.click(screen.getByRole('button', { name: 'ביטול' }))
      expect(ctl.aborted).toBe(true)
      reply(MATCH)
      await new Promise((r) => setTimeout(r, 10))

      expect(screen.getByRole('button', { name: 'האזן' })).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(api.getSong).not.toHaveBeenCalled()
      expect(record).toHaveBeenCalledTimes(1)
    })
  })

  it('switches the interface language and direction', async () => {
    const { user } = setup()
    expect(document.documentElement.dir).toBe('rtl')
    await user.click(screen.getByRole('button', { name: 'English' }))
    expect(screen.getByRole('button', { name: 'Listen' })).toBeInTheDocument()
    expect(document.documentElement.dir).toBe('ltr')
    expect(document.documentElement.lang).toBe('en')
  })

  it('explains rate limiting and network failures', async () => {
    const recognize = vi
      .fn<Api['recognize']>()
      .mockRejectedValueOnce(new ApiError('rate-limited', 429))
      .mockRejectedValueOnce(new ApiError('network'))
      .mockRejectedValueOnce(new ApiError('server', 500))
    const { user } = setup({ recognize })
    const listen = () => user.click(screen.getByRole('button', { name: 'האזן' }))

    await listen()
    expect(await screen.findByRole('alert')).toHaveTextContent('יותר מדי בקשות')
    await listen()
    expect(await screen.findByRole('alert')).toHaveTextContent('אין חיבור לשרת')
    await listen()
    expect(await screen.findByRole('alert')).toHaveTextContent('משהו השתבש')
  })

  it('lists recently opened songs on the home screen and reopens them', async () => {
    const { api, user } = setup({ getSong: vi.fn(async () => englishSong) })
    expect(screen.queryByRole('heading', { name: 'שירים אחרונים' })).not.toBeInTheDocument()

    await openByName(user, 'example')
    await screen.findByRole('heading', { name: 'Example Song' })
    await user.click(screen.getByRole('button', { name: 'ChordEar – מסך הבית' }))

    const recent = screen.getByRole('region', { name: 'שירים אחרונים' })
    const item = within(recent).getByRole('button', { name: /^Example Song/ })
    expect(item.querySelector('bdi')).toHaveAttribute('dir', 'auto')
    await user.click(item)
    expect(await screen.findByRole('heading', { name: 'Example Song' })).toBeInTheDocument()
    // Opened from the local copy: no second lookup.
    expect(api.getSong).toHaveBeenCalledTimes(1)
  })

  it('removes a song from the recent songs', async () => {
    const { user } = setup({ getSong: vi.fn(async () => englishSong) })
    await openByName(user, 'example')
    await screen.findByRole('heading', { name: 'Example Song' })
    await user.click(screen.getByRole('button', { name: 'ChordEar – מסך הבית' }))
    await user.click(screen.getByRole('button', { name: 'הסר את "Example Song" מהשירים האחרונים' }))
    expect(screen.queryByRole('region', { name: 'שירים אחרונים' })).not.toBeInTheDocument()
    expect(localStorage.getItem('chordear.recentSongs')).toBe('[]')
  })

  it('locates a recent song again when there is no local copy', async () => {
    let resolve: (song: typeof englishSong) => void = () => {}
    const getSong = vi.fn<Api['getSong']>(async () => englishSong)
    const { user } = setup({ getSong })
    await openByName(user, 'example')
    await screen.findByRole('heading', { name: 'Example Song' })
    await user.click(screen.getByRole('button', { name: 'ChordEar – מסך הבית' }))
    localStorage.removeItem('chordear.songCache')
    getSong.mockImplementation(() => new Promise((r) => (resolve = r)))

    await user.click(within(screen.getByRole('region', { name: 'שירים אחרונים' })).getByRole('button', { name: /^Example Song/ }))
    expect(await screen.findByText('מאתר מילים ואקורדים…')).toBeInTheDocument()
    expect(screen.queryByText('מזהה…')).not.toBeInTheDocument()
    expect(screen.getByText('Artist B')).toBeInTheDocument()
    expect(getSong).toHaveBeenLastCalledWith({ title: 'Example Song', artist: 'Artist B', durationMs: englishSong.durationMs })
    resolve(englishSong)
    expect(await screen.findByRole('heading', { name: 'Example Song' })).toBeInTheDocument()
  })

  it('reloads the song from another chord source and keeps the position', async () => {
    const ugSong = {
      ...demoSong,
      sources: { lyrics: 'demo', chords: 'ultimate-guitar' },
      lines: demoSong.lines.map((l) => ({ ...l, segments: [{ chord: 'D', text: l.text }] })),
    }
    const getSong = vi.fn<Api['getSong']>(async (q) => (q.chordsSource ? ugSong : demoSong))
    const { user } = setup({ getSong })
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    await screen.findByRole('heading', { name: demoSong.title })

    await user.click(screen.getByRole('button', { name: 'אפשרויות נוספות' }))
    await user.click(screen.getByRole('menuitemradio', { name: 'Ultimate Guitar' }))

    expect(getSong).toHaveBeenLastCalledWith({
      title: demoSong.title,
      artist: demoSong.artist,
      durationMs: demoSong.durationMs,
      chordsSource: 'ultimate-guitar',
    })
    expect(await screen.findByText('אקורדים: Ultimate Guitar')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'D' }).length).toBeGreaterThan(0)
    // Same clock: still on the line recognized at 6.5s.
    expect(screen.getAllByRole('listitem')[1]).toHaveAttribute('aria-current', 'true')
  })

  it('keeps the current chords when the new source has none', async () => {
    const getSong = vi.fn<Api['getSong']>(async (q) => (q.chordsSource ? null : demoSong))
    const { user } = setup({ getSong })
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    await screen.findByRole('heading', { name: demoSong.title })
    await user.click(screen.getByRole('button', { name: 'אפשרויות נוספות' }))
    await user.click(screen.getByRole('menuitemradio', { name: 'Nagnu' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('לא נמצאו אקורדים ב-Nagnu')
    expect(screen.getByText('אקורדים: demo')).toBeInTheDocument()
  })

  it('saves favorites, lists them above recent songs, reopens and removes them', async () => {
    const { api, user } = setup({ getSong: vi.fn(async () => englishSong) })
    await openByName(user, 'example')
    await screen.findByRole('heading', { name: 'Example Song' })

    const heart = screen.getByRole('button', { name: 'שמור במועדפים' })
    expect(heart).toHaveAttribute('aria-pressed', 'false')
    await user.click(heart)
    expect(heart).toHaveAttribute('aria-pressed', 'true')
    expect(JSON.parse(localStorage.getItem('chordear.favorites')!)).toEqual([
      expect.objectContaining({ title: 'Example Song', artist: 'Artist B', lang: 'en', addedAt: expect.any(Number) }),
    ])
    await user.click(screen.getByRole('button', { name: 'ChordEar – מסך הבית' }))

    const regions = screen.getAllByRole('region').map((r) => r.getAttribute('aria-labelledby'))
    expect(regions).toEqual(['favorites-heading', 'recent-heading'])
    const favorites = screen.getByRole('region', { name: 'מועדפים' })
    await user.click(within(favorites).getByRole('button', { name: /^Example Song/ }))
    expect(await screen.findByRole('heading', { name: 'Example Song' })).toBeInTheDocument()
    expect(api.getSong).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'שמור במועדפים' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: 'ChordEar – מסך הבית' }))
    await user.click(screen.getByRole('button', { name: 'הסר את "Example Song" מהמועדפים' }))
    expect(screen.queryByRole('region', { name: 'מועדפים' })).not.toBeInTheDocument()
    expect(localStorage.getItem('chordear.favorites')).toBe('[]')
  })

  it('returns to search results before home on browser Back and keeps the URL', async () => {
    const url = window.location.href
    const { user } = setup()
    await openByName(user, 'song')
    await screen.findByRole('heading', { name: demoSong.title })
    expect(window.history.state).toMatchObject({ index: 2 })
    expect(window.location.href).toBe(url)

    window.history.back()
    expect(await screen.findByRole('searchbox', { name: 'שיר או זמר' })).toHaveValue('song')
    expect(await screen.findByRole('button', { name: /^song/ })).toBeInTheDocument()
    window.history.back()
    expect(await screen.findByRole('button', { name: 'האזן' })).toBeInTheDocument()
    expect(window.location.href).toBe(url)
  })

  it('restores a search after help without fetching its results again', async () => {
    const { api, user } = setup()
    await user.click(screen.getByRole('button', { name: 'חיפוש ידני' }))
    await user.type(screen.getByRole('searchbox', { name: 'שיר או זמר' }), 'song{Enter}')
    await screen.findByRole('button', { name: /^song/ })
    await user.click(screen.getByRole('button', { name: 'עזרה' }))

    window.history.back()
    expect(await screen.findByRole('searchbox', { name: 'שיר או זמר' })).toHaveValue('song')
    expect(screen.getByRole('button', { name: /^song/ })).toBeInTheDocument()
    expect(api.search).toHaveBeenCalledTimes(1)
  })

  it('cancels microphone listening when browser Back returns home', async () => {
    const record = vi.fn<RecordFn>((_ms, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      }),
    )
    const { api, user } = setup({}, record)
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    expect(screen.getByText(/מאזין/)).toBeInTheDocument()
    window.history.back()
    expect(await screen.findByRole('button', { name: 'האזן' })).toBeInTheDocument()
    expect(record.mock.calls[0]?.[1]?.aborted).toBe(true)
    expect(api.recognize).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('the logo returns home from the listening screen', async () => {
    const record = vi.fn<RecordFn>(
      (_ms, signal) =>
        new Promise<Recording>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
    )
    const { api, user } = setup({}, record)
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    expect(screen.getByText(/מאזין/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'ChordEar – מסך הבית' }))
    expect(await screen.findByRole('button', { name: 'האזן' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(api.recognize).not.toHaveBeenCalled()
  })

  it('sends a general comment from the home screen with recent activity and device details', async () => {
    localStorage.removeItem('chordear.events')
    const postFeedback = vi.fn<PostFeedback>(async () => 'ok')
    const api: Api = {
      recognize: vi.fn(async () => null),
      getSong: vi.fn(async () => demoSong),
    }
    const record = vi.fn<RecordFn>(async () => ({ blob: wavOf(0.2), startedAt: 0 }))
    render(<App api={api} record={record} now={() => 0} debug={false} postFeedback={postFeedback} />)
    const user = userEvent.setup()
    // Something to debug: a listen that found nothing.
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    await screen.findByRole('alert')

    await user.click(screen.getByRole('button', { name: /הערות והצעות/ }))
    const dialog = screen.getByRole('dialog', { name: 'הערות והצעות' })
    const send = within(dialog).getByRole('button', { name: 'שלח' })
    expect(send).toBeDisabled()
    await user.click(within(dialog).getByRole('radio', { name: 'שיר לא נמצא' }))
    await user.type(within(dialog).getByRole('textbox'), 'לא מצא את השיר שניגנתי')
    await user.click(send)

    expect(await screen.findByText('תודה על המשוב!')).toBeInTheDocument()
    await vi.waitFor(() => expect(postFeedback).toHaveBeenCalledTimes(1))
    const payload = postFeedback.mock.calls[0]![0] as GeneralFeedbackPayload
    expect(payload).toMatchObject({
      kind: 'general',
      category: 'missing-song',
      comment: 'לא מצא את השיר שניגנתי',
      ratings: {},
      context: { screen: 'home', app: { uiLang: 'he' }, debug: false },
    })
    expect(payload.context.events).toContainEqual(expect.objectContaining({ type: 'listen', outcome: 'no-match' }))
    expect('song' in payload).toBe(false)
  })

  it('the guitar tuner button on the home screen opens the tuner; closing it turns the microphone off', async () => {
    const api: Api = { recognize: vi.fn(async () => null), getSong: vi.fn(async () => demoSong) }
    const stop = vi.fn()
    const liveInput = vi.fn(async () => stop)
    render(<App api={api} record={vi.fn<RecordFn>()} now={() => 0} debug={false} liveInput={liveInput} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'כיוון גיטרה' }))
    expect(screen.getByRole('heading', { name: 'כיוון גיטרה' })).toBeInTheDocument()
    expect((await screen.findAllByText('נגן מיתר…')).length).toBeGreaterThan(0)
    expect(liveInput).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'סגור' }))
    expect(await screen.findByRole('button', { name: 'האזן' })).toBeInTheDocument()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('the ? in the top bar opens the help page with every button explained; "Got it" returns home', async () => {
    const api: Api = { recognize: vi.fn(async () => null), getSong: vi.fn(async () => demoSong) }
    render(<App api={api} record={vi.fn<RecordFn>()} now={() => 0} debug={false} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'עזרה' }))
    const help = screen.getByRole('main', { name: 'איך משתמשים ב-ChordEar' })
    for (const section of ['מסך הבית', 'מסך השיר', 'השורה העליונה']) {
      expect(within(help).getByRole('heading', { name: section })).toBeInTheDocument()
    }
    for (const name of ['האזן', 'תפתיע אותי', 'ניגון השיר', 'לחיצה ארוכה על שורה', 'דיווח על בעיה', 'הערות והצעות']) {
      expect(within(help).getByText(name)).toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: 'עזרה' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(help).getByRole('button', { name: 'הבנתי' }))
    expect(await screen.findByRole('button', { name: 'האזן' })).toBeInTheDocument()
  })

  it('reports a problem from any screen, comment optional, with the song shown and recent activity', async () => {
    localStorage.removeItem('chordear.events')
    const postFeedback = vi.fn<PostFeedback>(async () => 'ok')
    const api: Api = {
      recognize: vi.fn(async () => ({ title: demoSong.title, artist: demoSong.artist, offsetMs: 6_500, provider: 'shazam' })),
      getSong: vi.fn(async () => demoSong),
    }
    const record = vi.fn<RecordFn>(async () => ({ blob: wavOf(0.5), startedAt: 0 }))
    render(<App api={api} record={record} now={() => 0} debug={false} postFeedback={postFeedback} />)
    const user = userEvent.setup()

    // Home screen: an empty report is fine.
    await user.click(screen.getAllByRole('button', { name: 'דיווח על בעיה' })[0]!)
    await user.click(within(screen.getByRole('dialog', { name: 'דיווח על בעיה' })).getByRole('button', { name: 'שלח' }))
    expect(await screen.findByText('הדיווח נשלח – תודה!')).toBeInTheDocument()
    await vi.waitFor(() => expect(postFeedback).toHaveBeenCalledTimes(1))
    expect(postFeedback.mock.calls[0]![0]).toMatchObject({ kind: 'report', ratings: {}, context: { screen: 'home' } })
    expect('comment' in postFeedback.mock.calls[0]![0]).toBe(false)

    // Song screen: the song and how it was found go with the report.
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    await screen.findByRole('button', { name: 'דרג את איכות השיר' })
    await user.click(screen.getAllByRole('button', { name: 'דיווח על בעיה' })[0]!)
    const dialog = screen.getByRole('dialog', { name: 'דיווח על בעיה' })
    await user.type(within(dialog).getByRole('textbox'), 'האקורדים לא נכונים')
    await user.click(within(dialog).getByRole('button', { name: 'שלח' }))
    await vi.waitFor(() => expect(postFeedback).toHaveBeenCalledTimes(2))
    const payload = postFeedback.mock.calls[1]![0] as ProblemReportPayload
    expect(payload).toMatchObject({
      kind: 'report',
      comment: 'האקורדים לא נכונים',
      song: { title: demoSong.title, sources: { lyrics: 'demo', chords: 'demo' }, lineCount: 7 },
      context: { screen: 'song', songState: { origin: 'mic', provider: 'shazam', snapshot: '10s' }, app: { uiLang: 'he' } },
    })
    expect(payload.context.events).toContainEqual(expect.objectContaining({ type: 'song', title: demoSong.title }))
  })

  it('sends a rating with the song, recognition and playback context', async () => {
    const postFeedback = vi.fn<PostFeedback>(async () => 'ok')
    const api: Api = {
      recognize: vi.fn(async () => ({ title: demoSong.title, artist: demoSong.artist, offsetMs: 6_500, provider: 'shazam' })),
      getSong: vi.fn(async () => demoSong),
    }
    const record = vi.fn<RecordFn>(async () => ({ blob: wavOf(0.5), startedAt: 0 }))
    render(<App api={api} record={record} now={() => 0} debug={false} postFeedback={postFeedback} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    await user.click(await screen.findByRole('button', { name: 'דרג את איכות השיר' }))
    const dialog = screen.getByRole('dialog', { name: 'דרג את איכות השיר' })
    await user.click(within(within(dialog).getByRole('radiogroup', { name: 'זיהוי השיר' })).getByRole('radio', { name: '4 מתוך 5' }))
    await user.click(within(dialog).getByRole('button', { name: 'שלח' }))

    expect(screen.getByRole('status')).toHaveTextContent('תודה על המשוב!')
    expect(postFeedback).toHaveBeenCalledTimes(1)
    const payload = postFeedback.mock.calls[0]![0] as FeedbackPayload
    expect(payload).toMatchObject({
      ratings: { detection: 4 },
      song: { title: demoSong.title, lang: 'he', synced: true, sources: { lyrics: 'demo', chords: 'demo' }, lineCount: 7 },
      context: {
        origin: 'mic',
        recognition: { provider: 'shazam', offsetMs: 6_500, snapshot: '10s', attempt: 1, recognizeCalls: 1 },
        playback: { positionMs: 6_500, lineIndex: 1, paused: false, longPressResyncs: 0, micResyncs: 0 },
        settings: { transpose: 0, capo: 0, fontSize: 20, chordsSource: 'demo', chordSourcesTried: [] },
        app: { uiLang: 'he', online: true },
      },
    })
    expect(payload.context.recognition!.clip!.rms).toBeGreaterThan(0.3)
    expect(payload.deviceId).toMatch(/^[\w-]+$/)
    // Remembered per song: the header star is filled now.
    expect(screen.getByRole('button', { name: 'דרג את איכות השיר' })).toHaveTextContent('★')
  })
})
