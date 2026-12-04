import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { ApiError } from './api/http'
import type { Api, RecordFn, Recording } from './api/types'
import { demoSong } from './api/demo'
import { MicError } from './hooks/recorder'

const englishSong = {
  ...demoSong,
  title: 'Example Song',
  artist: 'Artist B',
  lang: 'en' as const,
  lines: [{ timeMs: 0, text: 'Hello world', matched: true, segments: [{ chord: 'G', text: 'Hello world' }] }],
}

function setup(overrides: Partial<Api> = {}, record?: RecordFn) {
  const api: Api = {
    recognize: vi.fn(async () => ({ title: demoSong.title, artist: demoSong.artist, offsetMs: 6_500 })),
    getSong: vi.fn(async () => demoSong),
    ...overrides,
  }
  const rec: RecordFn = record ?? vi.fn(async () => ({ blob: new Blob(['x']), startedAt: 0 }))
  render(<App api={api} record={rec} now={() => 0} />)
  return { api, record: rec, user: userEvent.setup() }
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

  it('shows "not found" when recognition fails', async () => {
    const { user } = setup({ recognize: vi.fn(async () => null) })
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('לא זיהינו את השיר')
  })

  it('shows a message when the microphone is denied', async () => {
    const { api, user } = setup({}, vi.fn(async () => Promise.reject(new MicError('denied'))))
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('הגישה למיקרופון נדחתה')
    expect(api.recognize).not.toHaveBeenCalled()
  })

  it('opens a song from manual search (LTR for English)', async () => {
    const { api, user } = setup({ getSong: vi.fn(async () => englishSong) })
    await user.type(screen.getByRole('searchbox'), 'Example Song{Enter}')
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
    await user.click(screen.getByRole('button', { name: 'ביטול' }))
    finish()
    expect(await screen.findByRole('button', { name: 'האזן' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(api.recognize).not.toHaveBeenCalled()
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

    await user.type(screen.getByRole('searchbox'), 'example{Enter}')
    await screen.findByRole('heading', { name: 'Example Song' })
    await user.click(screen.getByRole('button', { name: 'חזרה' }))

    const recent = screen.getByRole('region', { name: 'שירים אחרונים' })
    const item = within(recent).getByRole('button', { name: /Example Song/ })
    expect(item.querySelector('bdi')).toHaveAttribute('dir', 'auto')
    await user.click(item)
    expect(await screen.findByRole('heading', { name: 'Example Song' })).toBeInTheDocument()
    expect(api.getSong).toHaveBeenLastCalledWith({
      title: 'Example Song',
      artist: 'Artist B',
      durationMs: englishSong.durationMs,
    })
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
    expect(await screen.findByText('מקור: ultimate-guitar')).toBeInTheDocument()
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
    expect(screen.getByText('מקור: demo')).toBeInTheDocument()
  })
})
