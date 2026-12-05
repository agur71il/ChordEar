import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { demoCandidates, demoSong } from './api/demo'
import type { Api, RecordFn, SearchResult, SongData } from './api/types'

const result: SearchResult = {
  id: 'r1',
  title: demoSong.title,
  artist: demoSong.artist,
  durationMs: 30_000,
  lang: 'he',
  source: 'itunes',
}

const currentLyric = () => {
  const current = document.querySelector('li[aria-current="true"]')
  return current ? Array.from(current.querySelectorAll('.lyric'), (el) => el.textContent).join('') : null
}

function setup(overrides: Partial<Api> = {}) {
  const api = {
    recognize: vi.fn<Api['recognize']>(async () => ({ title: demoSong.title, artist: demoSong.artist, offsetMs: 6_500 })),
    getSong: vi.fn<Api['getSong']>(async () => demoSong),
    search: vi.fn<NonNullable<Api['search']>>(async () => [result]),
    candidates: vi.fn<NonNullable<Api['candidates']>>(async () => demoCandidates),
    video: vi.fn<NonNullable<Api['video']>>(async () => null),
    ...overrides,
  } satisfies Api
  const record: RecordFn = vi.fn(async () => ({ blob: new Blob(['x']), startedAt: 0 }))
  render(<App api={api} record={record} now={() => 0} />)
  return { api, user: userEvent.setup() }
}

async function searchAndOpen(user: ReturnType<typeof userEvent.setup>, play = false) {
  await user.type(screen.getByRole('searchbox'), 'שיר{Enter}')
  expect(await screen.findByRole('heading', { name: 'חיפוש שיר' })).toBeInTheDocument()
  if (play) await user.click(screen.getByRole('switch', { name: 'נגן את השיר ברקע' }))
  await user.click(await screen.findByRole('button', { name: new RegExp(result.title) }))
  expect(await screen.findByRole('heading', { name: demoSong.title, level: 1 })).toBeInTheDocument()
}

describe('App search', () => {
  it('home search → search screen → result → song', async () => {
    const { api, user } = setup()
    await searchAndOpen(user)
    expect(api.search).toHaveBeenCalledWith({ query: 'שיר', lang: 'he' })
    expect(api.getSong).toHaveBeenCalledWith({ title: result.title, artist: result.artist, durationMs: 30_000 })
    expect(api.video).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens the helper search by itself when the song has chords but no lyrics', async () => {
    const chordsOnly: SongData = { ...demoSong, sources: { chords: 'tab4u' } }
    const { user } = setup({ getSong: vi.fn(async () => chordsOnly) })
    await searchAndOpen(user)
    expect(await screen.findByRole('dialog', { name: 'חיפוש מילים / אקורדים אחרים' })).toHaveAccessibleDescription(
      /לא מילים/,
    )
  })

  it('⋮ → find other lyrics/chords → apply replaces the song and keeps the sync', async () => {
    const other: SongData = {
      ...demoSong,
      lines: demoSong.lines.map((l) => ({ ...l, segments: l.segments.map((s) => ({ ...s, chord: s.chord && 'D' })) })),
      sources: { lyrics: 'lrclib', chords: 'nagnu', chordsUrl: 'https://nagnu.co.il/' },
    }
    const getSong = vi.fn<Api['getSong']>(async (q) => (q.chordsId ? other : demoSong))
    const { user } = setup({ getSong })
    // Identified by the mic at 6.5 s: the second line is current.
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    expect(await screen.findByRole('heading', { name: demoSong.title })).toBeInTheDocument()
    expect(currentLyric()).toBe('שורה שנייה כאן מודגשת')

    await user.click(screen.getByRole('button', { name: 'אפשרויות נוספות' }))
    await user.click(screen.getByRole('menuitem', { name: /מילים\/אקורדים לא נכונים/ }))
    const sheet = await screen.findByRole('dialog', { name: 'חיפוש מילים / אקורדים אחרים' })
    await user.click(await within(sheet).findByRole('radio', { name: /Nagnu/ }))
    await user.click(within(sheet).getByRole('button', { name: 'החל' }))

    expect(getSong).toHaveBeenLastCalledWith(expect.objectContaining({ chordsId: 'demo-nagnu' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('alert')).toHaveTextContent('מוצג עכשיו: אקורדים מ-Nagnu, מילים מ-lrclib')
    expect(document.querySelector('.chord bdi')?.textContent).toBe('D')
    expect(currentLyric()).toBe('שורה שנייה כאן מודגשת')
  })

  it('opens the helper search when a recognized song has no lyrics or chords, keeping the recognition sync', async () => {
    const getSong = vi.fn<Api['getSong']>(async (q) => (q.lyricsId ? demoSong : null))
    const { user } = setup({ getSong })
    await user.click(screen.getByRole('button', { name: 'האזן' }))
    const sheet = await screen.findByRole('dialog', { name: 'חיפוש מילים / אקורדים אחרים' })
    expect(sheet).toHaveAccessibleDescription(/לא מצאנו מילים או אקורדים/)
    await user.click(await within(sheet).findAllByRole('radio', { name: /מסונכרן/ }).then((r) => r[0]!))
    await user.click(within(sheet).getByRole('button', { name: 'החל' }))

    expect(await screen.findByRole('heading', { name: demoSong.title })).toBeInTheDocument()
    expect(currentLyric()).toBe('שורה שנייה כאן מודגשת')
  })
})

/** Minimal YT.Player stand-in: plays when asked; `time` is set by the test. */
class FakeYTPlayer {
  static last: FakeYTPlayer | null = null
  static failWith: number | null = null
  state = 5
  time = 0
  playVideo = vi.fn(() => this.setState(1))
  pauseVideo = vi.fn(() => this.setState(2))
  seekTo = vi.fn((s: number) => void (this.time = s))
  destroy = vi.fn()
  private readonly events: { onReady: (e: unknown) => void; onStateChange: (e: unknown) => void; onError: (e: unknown) => void }
  constructor(_el: HTMLElement, options: { events: FakeYTPlayer['events'] }) {
    this.events = options.events
    FakeYTPlayer.last = this
    queueMicrotask(() =>
      FakeYTPlayer.failWith ? this.events.onError({ data: FakeYTPlayer.failWith }) : this.events.onReady({ target: this }),
    )
  }
  getCurrentTime() {
    return this.time
  }
  getPlayerState() {
    return this.state
  }
  setState(state: number) {
    this.state = state
    this.events.onStateChange({ data: state, target: this })
  }
}

describe('App background playback', () => {
  afterEach(() => {
    delete (window as { YT?: unknown }).YT
    FakeYTPlayer.last = null
    FakeYTPlayer.failWith = null
  })

  it('plays the found video and the lyrics follow its time; the footer controls it', async () => {
    ;(window as { YT?: unknown }).YT = { Player: FakeYTPlayer }
    const video = vi.fn(async () => ({ provider: 'youtube' as const, id: 'vid', title: 'Demo video' }))
    const { api, user } = setup({ video })
    await searchAndOpen(user, true)
    expect(api.video).toHaveBeenCalledWith({ title: result.title, artist: result.artist, durationMs: 30_000 })
    expect(screen.getByRole('complementary', { name: 'נגן השיר' })).toBeInTheDocument()

    await waitFor(() => expect(FakeYTPlayer.last?.playVideo).toHaveBeenCalled())
    FakeYTPlayer.last!.time = 12
    await waitFor(() => expect(currentLyric()).toBe('השורה הבאה בתור'))

    await user.click(await screen.findByRole('button', { name: 'השהה' }))
    expect(FakeYTPlayer.last!.pauseVideo).toHaveBeenCalled()
    expect(await screen.findByRole('button', { name: 'נגן' })).toBeInTheDocument()
  })

  it('falls back to the clock with a notice when the video may not be embedded', async () => {
    ;(window as { YT?: unknown }).YT = { Player: FakeYTPlayer }
    FakeYTPlayer.failWith = 150
    const { user } = setup({ video: vi.fn(async () => ({ provider: 'youtube' as const, id: 'vid', title: 'v' })) })
    await searchAndOpen(user, true)
    expect(await screen.findByRole('alert')).toHaveTextContent('אי אפשר לנגן את ההקלטה הזו כאן')
    expect(screen.queryByRole('complementary', { name: 'נגן השיר' })).not.toBeInTheDocument()
  })

  it('says so when no video was found', async () => {
    const { user } = setup()
    await searchAndOpen(user, true)
    expect(screen.getByRole('alert')).toHaveTextContent('לא מצאנו הקלטה לנגן')
  })
})
