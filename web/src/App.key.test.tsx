import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App, { GENERATE_CHUNK_MS, KEY_DETECT_MS } from './App'
import type { Api, RecordFn } from './api/types'
import { demoSong } from './api/demo'
import { encodeWav16 } from './audio/wav'
import { renderChords, SYNTH_RATE } from './test/synth'
import { echoSearch, openByName } from './test/openByName'

const chordsOfLine = (index: number) =>
  Array.from(screen.getAllByRole('listitem')[index]!.querySelectorAll('.chord bdi')).map((b) => b.textContent)

/** The demo song played 2 semitones higher than its sheet, from song position `fromMs`. */
const transposedClip = (fromMs: number, seconds = 10) =>
  encodeWav16(renderChords(demoSong.lines, { shift: 2, fromMs, seconds, durationMs: demoSong.durationMs }), SYNTH_RATE)

describe('App key matching', () => {
  it('adjusts the key from the recording that identified the song (after the song is shown), with Undo', async () => {
    const api: Api = {
      recognize: vi.fn(async () => ({ title: demoSong.title, artist: demoSong.artist, offsetMs: 6_000 })),
      getSong: vi.fn(async () => demoSong),
    }
    const record: RecordFn = vi.fn(async () => ({ blob: transposedClip(6_000), startedAt: 0 }))
    render(<App api={api} record={record} now={() => 0} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'האזן' }))

    // The song shows first; the key match runs afterwards in the background.
    expect(await screen.findByRole('heading', { name: demoSong.title })).toBeInTheDocument()
    expect(await screen.findByText(/הטון הותאם .*\+2/)).toBeInTheDocument()
    expect(chordsOfLine(0)).toEqual(['Bm', 'G'])
    await user.click(screen.getByRole('button', { name: 'בטל' }))
    expect(chordsOfLine(0)).toEqual(['Am', 'F'])
  })

  it('"Detect key" records a clip for a searched song and applies the match', async () => {
    const api: Api = { recognize: vi.fn(async () => null), getSong: vi.fn(async () => demoSong), search: echoSearch() }
    // A searched song isn't mic-synced, so the clip is matched without timing (histogram over the whole song).
    const record = vi.fn<RecordFn>(async () => ({ blob: transposedClip(0, 30), startedAt: 0 }))
    render(<App api={api} record={record} now={() => 0} />)
    const user = userEvent.setup()
    await openByName(user, 'demo')
    expect(await screen.findByRole('heading', { name: demoSong.title })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^טון / }))
    await user.click(screen.getByRole('button', { name: 'זהה טון' }))
    expect(record).toHaveBeenCalledWith(KEY_DETECT_MS)
    await waitFor(() => expect(chordsOfLine(0)).toEqual(['Bm', 'G']))
    expect(screen.getByText(/הטון הותאם .*\+2/)).toBeInTheDocument()
  })

  it('creates chords from the playing song when no chord site had them, until stopped', async () => {
    const noChords = {
      ...demoSong,
      sources: { lyrics: 'demo' },
      lines: demoSong.lines.map((l) => ({ ...l, segments: [{ text: l.text }], matched: false })),
    }
    const api: Api = { recognize: vi.fn(async () => null), getSong: vi.fn(async () => noChords), search: echoSearch() }
    let calls = 0
    const record = vi.fn<RecordFn>((_ms, signal) => {
      calls++
      if (calls === 1) return Promise.resolve({ blob: new Blob([encodeWav16(renderChords(demoSong.lines, { seconds: 8 }), SYNTH_RATE)]), startedAt: 0 })
      // Later chunks wait until creating is stopped.
      return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
    })
    render(<App api={api} record={record} now={() => 0} />)
    const user = userEvent.setup()
    await openByName(user, 'demo')
    expect(await screen.findByText('לא נמצאו אקורדים לשיר הזה.')).toBeInTheDocument()

    // Not playing yet: asks to start the song first.
    await user.click(screen.getByRole('button', { name: 'צור אקורדים מהשמעת השיר' }))
    expect(screen.getByRole('alert')).toHaveTextContent('קודם הפעל את השיר')
    expect(record).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'נגן' }))
    await user.click(screen.getByRole('button', { name: 'צור אקורדים מהשמעת השיר' }))
    expect(record).toHaveBeenCalledWith(GENERATE_CHUNK_MS, expect.any(AbortSignal))
    expect(screen.getByText(/המיקרופון פועל – נא לשמור על שקט/)).toBeInTheDocument()
    await waitFor(() => expect(chordsOfLine(0).length).toBeGreaterThan(0))
    expect(chordsOfLine(0)[0]).toBe('Am')
    expect(screen.getByText('אקורדים: אוטומטי (מהשמעה)')).toBeInTheDocument()
    expect(screen.getByText(/נוצרו אוטומטית/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'הפסק ליצור אקורדים' }))
    expect(await screen.findByRole('button', { name: 'המשך ליצור אקורדים' })).toBeInTheDocument()
    expect(screen.queryByText(/המיקרופון פועל/)).not.toBeInTheDocument()
    expect(chordsOfLine(0)[0]).toBe('Am')
  })
})
