import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { demoCandidates, demoSong } from './api/demo'
import type { Api, RecordFn, SearchResult, SongData } from './api/types'
import { encodeWav16 } from './audio/wav'
import { renderChords, SYNTH_RATE } from './test/synth'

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

function setup(overrides: Partial<Api> = {}, props: Partial<Parameters<typeof App>[0]> = {}) {
  const api = {
    recognize: vi.fn<Api['recognize']>(async () => ({ title: demoSong.title, artist: demoSong.artist, offsetMs: 6_500 })),
    getSong: vi.fn<Api['getSong']>(async () => demoSong),
    search: vi.fn<NonNullable<Api['search']>>(async () => [result]),
    candidates: vi.fn<NonNullable<Api['candidates']>>(async () => demoCandidates),
    video: vi.fn<NonNullable<Api['video']>>(async () => null),
    ...overrides,
  } satisfies Api
  const record: RecordFn = vi.fn(async () => ({ blob: new Blob(['x']), startedAt: 0 }))
  render(<App api={api} record={record} now={() => 0} captureTab={undefined} {...props} />)
  return { api, record, user: userEvent.setup() }
}

/** Search → open the result; `play`: then play it in the background from the song screen's ▷♪ menu. */
async function searchAndOpen(user: ReturnType<typeof userEvent.setup>, play = false) {
  await user.click(screen.getByRole('button', { name: 'חיפוש ידני' }))
  expect(await screen.findByRole('heading', { name: 'חיפוש שיר' })).toBeInTheDocument()
  await user.type(screen.getByRole('searchbox', { name: 'שיר או זמר' }), 'שיר{Enter}')
  await user.click(await screen.findByRole('button', { name: new RegExp(result.title) }))
  expect(await screen.findByRole('heading', { name: demoSong.title, level: 1 })).toBeInTheDocument()
  if (play) {
    await user.click(screen.getByRole('button', { name: 'ניגון השיר' }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'נגן את השיר ברקע' }))
  }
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

  it('"Surprise me" on the home screen draws 5 songs on the search screen at once', async () => {
    const { api, user } = setup({ surprise: vi.fn(async () => []) })
    await user.click(screen.getByRole('button', { name: 'תפתיע אותי' }))
    expect(await screen.findByText(/5 שירים אקראיים/)).toBeInTheDocument()
    expect(within(screen.getByRole('list')).getAllByRole('button')).toHaveLength(5)
    expect(api.surprise).toHaveBeenCalledWith({ lang: 'he', exclude: [] })
    expect(api.search).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'תפתיע אותי' })).toBeInTheDocument()
  })

  it('after playing a surprise song, "previous surprises" on the search screen reopens that list without a new draw', async () => {
    const pooled: SearchResult = { ...result, id: 'surprise:k1', source: 'surprise' }
    const others = Array.from({ length: 4 }, (_, i) => ({ ...pooled, id: `surprise:o${i}`, title: `Other ${i}` }))
    const { api, user } = setup({ surprise: vi.fn(async () => [pooled, ...others]) })
    await user.click(screen.getByRole('button', { name: 'תפתיע אותי' }))
    await user.click(await screen.findByRole('button', { name: new RegExp(`^${result.title}`) }))
    expect(await screen.findByRole('heading', { name: demoSong.title, level: 1 })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'ChordEar – מסך הבית' }))
    // Only on the search screen, not on the home screen.
    expect(screen.queryByRole('button', { name: /הפתעות קודמות/ })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'חיפוש ידני' }))
    await user.click(await screen.findByRole('button', { name: 'הפתעות קודמות' }))
    expect(screen.getByRole('button', { name: /^Other 3/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: new RegExp(`^${result.title}`) })).toHaveTextContent('ניגנת')
    expect(api.surprise).toHaveBeenCalledTimes(1)
  })

  it('shows the picked song and "finding lyrics and chords" until it opens; cancel goes back to the results', async () => {
    let resolve: (song: SongData) => void = () => {}
    const getSong = vi.fn<Api['getSong']>(() => new Promise((r) => (resolve = r)))
    const { user } = setup({ getSong })
    await user.click(screen.getByRole('button', { name: 'חיפוש ידני' }))
    await user.type(await screen.findByRole('searchbox', { name: 'שיר או זמר' }), 'שיר{Enter}')
    await user.click(await screen.findByRole('button', { name: new RegExp(result.title) }))

    const status = (await screen.findByText('מאתר מילים ואקורדים…')).closest<HTMLElement>('[role="status"]')!
    expect(status).toHaveTextContent(result.title)
    expect(status).toHaveTextContent(result.artist)
    expect(status).toHaveTextContent('מאתר מילים ואקורדים…')
    await user.click(within(status).getByRole('button', { name: 'ביטול' }))
    expect(screen.queryByText('מאתר מילים ואקורדים…')).not.toBeInTheDocument()
    // The late answer of the cancelled lookup doesn't open the song.
    resolve(demoSong)
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.getByRole('button', { name: new RegExp(result.title) })).toBeEnabled()
    expect(screen.queryByRole('heading', { name: demoSong.title, level: 1 })).not.toBeInTheDocument()

    // Opening again: the song shows, and the overlay is gone.
    getSong.mockImplementation(async () => demoSong)
    await user.click(screen.getByRole('button', { name: new RegExp(result.title) }))
    expect(await screen.findByRole('heading', { name: demoSong.title, level: 1 })).toBeInTheDocument()
    expect(screen.queryByText('מאתר מילים ואקורדים…')).not.toBeInTheDocument()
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
  /** Videos whose owner allows no embedding (error 150). */
  static blocked = new Set<string>()
  videoId: string
  state = 5
  time = 0
  playVideo = vi.fn(() => this.setState(1))
  pauseVideo = vi.fn(() => this.setState(2))
  seekTo = vi.fn((s: number) => void (this.time = s))
  destroy = vi.fn()
  private readonly events: { onReady: (e: unknown) => void; onStateChange: (e: unknown) => void; onError: (e: unknown) => void }
  constructor(_el: HTMLElement, options: { videoId: string; events: FakeYTPlayer['events'] }) {
    this.events = options.events
    this.videoId = options.videoId
    FakeYTPlayer.last = this
    const fail = FakeYTPlayer.failWith ?? (FakeYTPlayer.blocked.has(options.videoId) ? 150 : null)
    queueMicrotask(() => (fail ? this.events.onError({ data: fail }) : this.events.onReady({ target: this })))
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
    FakeYTPlayer.blocked.clear()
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

  it('plays another version when the found one may not be played here: the server replaces it, the device remembers it', async () => {
    ;(window as { YT?: unknown }).YT = { Player: FakeYTPlayer }
    FakeYTPlayer.blocked.add('label00001a')
    const versions = [
      { provider: 'youtube' as const, id: 'label00001a', title: 'Demo (Official Video)' },
      { provider: 'youtube' as const, id: 'topic00002b', title: 'Demo' },
    ]
    const video = vi.fn(async (q: { exclude?: string[] }) => (q.exclude?.includes('label00001a') ? versions[1]! : versions[0]!))
    const { user } = setup({ video })
    await searchAndOpen(user, true)

    expect(await screen.findByText('ההקלטה הזו לא מתנגנת כאן – מנגן גרסה אחרת.')).toBeInTheDocument()
    await waitFor(() => expect(FakeYTPlayer.last?.videoId).toBe('topic00002b'))
    await waitFor(() => expect(FakeYTPlayer.last?.playVideo).toHaveBeenCalled())
    expect(video).toHaveBeenLastCalledWith({ title: demoSong.title, artist: demoSong.artist, durationMs: demoSong.durationMs, exclude: ['label00001a'] })
    expect(screen.getByRole('complementary', { name: 'נגן השיר' })).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('chordear.videoChoice')!)).toEqual({
      [`${result.artist.toLowerCase()}|${result.title.toLowerCase()}`]: expect.objectContaining({ id: 'topic00002b' }),
    })
  })

  it('keeps a found video on the device: playing the song again asks the server nothing', async () => {
    ;(window as { YT?: unknown }).YT = { Player: FakeYTPlayer }
    const video = vi.fn(async () => ({ provider: 'youtube' as const, id: 'vid00000001', title: 'Demo video' }))
    const { user } = setup({ video })
    await searchAndOpen(user, true)
    await waitFor(() => expect(FakeYTPlayer.last?.videoId).toBe('vid00000001'))
    expect(video).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'ChordEar – מסך הבית' }))
    await searchAndOpen(user, true)
    await waitFor(() => expect(FakeYTPlayer.last?.videoId).toBe('vid00000001'))
    expect(video).toHaveBeenCalledTimes(1)
  })

  it('says so when no video was found', async () => {
    const { user } = setup()
    await searchAndOpen(user, true)
    expect(screen.getByRole('alert')).toHaveTextContent('לא מצאנו הקלטה לנגן')
  })

  it('creates chords from the tab’s own sound (desktop), without the microphone', async () => {
    ;(window as { YT?: unknown }).YT = { Player: FakeYTPlayer }
    const noChords: SongData = {
      ...demoSong,
      sources: { lyrics: 'demo' },
      lines: demoSong.lines.map((l) => ({ ...l, segments: [{ text: l.text }], matched: false })),
    }
    let chunks = 0
    const tab = {
      record: vi.fn((_ms: number, signal?: AbortSignal) =>
        ++chunks === 1
          ? Promise.resolve({ blob: new Blob([encodeWav16(renderChords(demoSong.lines, { seconds: 8 }), SYNTH_RATE)]), startedAt: 0 })
          : new Promise<never>((_r, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))),
      ),
      stop: vi.fn(),
    }
    const captureTab = vi.fn(async () => tab)
    const { record, user } = setup(
      { getSong: vi.fn(async () => noChords), video: vi.fn(async () => ({ provider: 'youtube' as const, id: 'vid', title: 'v' })) },
      { captureTab },
    )
    await searchAndOpen(user, true)
    await waitFor(() => expect(FakeYTPlayer.last?.playVideo).toHaveBeenCalled())

    await user.click(screen.getByRole('button', { name: 'צור אקורדים מהצליל של הלשונית (בלי מיקרופון)' }))
    expect(captureTab).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByText('אקורדים: אוטומטי (מהשמעה)')).toBeInTheDocument())
    expect(tab.record).toHaveBeenCalled()
    expect(record).not.toHaveBeenCalled()
    expect(screen.queryByText(/המיקרופון פועל/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'הפסק ליצור אקורדים' }))
    await waitFor(() => expect(tab.stop).toHaveBeenCalled())
  })

  it('explains when the tab was shared without its sound', async () => {
    ;(window as { YT?: unknown }).YT = { Player: FakeYTPlayer }
    const { TabCaptureError } = await import('./hooks/recorder')
    const noChords: SongData = { ...demoSong, sources: { lyrics: 'demo' } }
    const { user } = setup(
      { getSong: vi.fn(async () => noChords), video: vi.fn(async () => ({ provider: 'youtube' as const, id: 'vid', title: 'v' })) },
      { captureTab: vi.fn(async () => Promise.reject(new TabCaptureError('no-audio'))) },
    )
    await searchAndOpen(user, true)
    await waitFor(() => expect(FakeYTPlayer.last?.playVideo).toHaveBeenCalled())
    await user.click(screen.getByRole('button', { name: /מהצליל של הלשונית/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('שותפה בלי הצליל')
  })

  it('chooses the version to play from the ⋮ menu and remembers it for the song', async () => {
    ;(window as { YT?: unknown }).YT = { Player: FakeYTPlayer }
    const versions = [
      { provider: 'youtube' as const, id: 'official001', title: 'Demo (Official)', channel: 'Artist', durationMs: 30_000 },
      { provider: 'youtube' as const, id: 'liveversion', title: 'Demo (Live)', channel: 'Artist', durationMs: 95_000 },
    ]
    const videos = vi.fn<NonNullable<Api['videos']>>(async () => versions)
    const { api, user } = setup({ videos })
    await searchAndOpen(user)

    await user.click(screen.getByRole('button', { name: 'ניגון השיר' }))
    await user.click(screen.getByRole('menuitem', { name: 'בחר את הגרסה לניגון ברקע' }))
    const dialog = await screen.findByRole('dialog', { name: 'גרסה לניגון ברקע' })
    expect(videos).toHaveBeenCalledWith({ title: result.title, artist: result.artist, durationMs: 30_000 })
    expect(await within(dialog).findByRole('radio', { name: /Demo \(Official\)/ })).toBeChecked()
    expect(within(dialog).getByText('1:35')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('radio', { name: /Demo \(Live\)/ }))
    await user.click(within(dialog).getByRole('button', { name: 'נגן גרסה זו' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: 'נגן השיר' })).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('chordear.videoChoice')!)).toEqual({
      [`${result.artist.toLowerCase()}|${result.title.toLowerCase()}`]: expect.objectContaining({ id: 'liveversion' }),
    })

    // Stop, then "play in the background" again: the chosen version, without a new lookup.
    await user.click(screen.getByRole('button', { name: 'ניגון השיר' }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'הפסק את ניגון השיר' }))
    expect(screen.queryByRole('complementary', { name: 'נגן השיר' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'ניגון השיר' }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'נגן את השיר ברקע' }))
    expect(screen.getByRole('complementary', { name: 'נגן השיר' })).toBeInTheDocument()
    expect(api.video).not.toHaveBeenCalled()

    // The dialog marks it as the current version; a pasted link is accepted too.
    await user.click(screen.getByRole('button', { name: 'ניגון השיר' }))
    await user.click(screen.getByRole('menuitem', { name: 'בחר את הגרסה לניגון ברקע' }))
    const again = await screen.findByRole('dialog', { name: 'גרסה לניגון ברקע' })
    expect(await within(again).findByRole('radio', { name: /Demo \(Live\)/ })).toBeChecked()
    const link = within(again).getByRole('textbox', { name: 'או הדבק קישור ליוטיוב' })
    await user.type(link, 'not a link')
    expect(within(again).getByRole('button', { name: 'נגן גרסה זו' })).toBeDisabled()
    await user.clear(link)
    await user.type(link, 'https://youtu.be/dQw4w9WgXcQ?si=x')
    await user.click(within(again).getByRole('button', { name: 'נגן גרסה זו' }))
    expect(JSON.parse(localStorage.getItem('chordear.videoChoice')!)).toEqual({
      [`${result.artist.toLowerCase()}|${result.title.toLowerCase()}`]: expect.objectContaining({ id: 'dQw4w9WgXcQ' }),
    })
  })
})
