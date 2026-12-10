import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SearchResult } from '../api/types'
import { PLAY_ALONG_KEY } from '../searchQuery'
import type { SpeechRecognitionCtor } from '../speech'
import { SearchScreen } from './SearchScreen'

const result: SearchResult = {
  id: '1',
  title: 'Yellow',
  artist: 'Coldplay',
  album: 'Parachutes',
  durationMs: 266_000,
  artworkUrl: 'https://example.com/a.jpg',
  lang: 'en',
  source: 'itunes',
}

function speaking(transcript: string, langs: string[] = []): SpeechRecognitionCtor {
  return class {
    lang = ''
    continuous = false
    interimResults = false
    maxAlternatives = 1
    onresult: ((event: { results: { transcript: string }[][] }) => void) | null = null
    onerror = null
    onend: (() => void) | null = null
    start() {
      langs.push(this.lang)
      queueMicrotask(() => {
        this.onresult?.({ results: [[{ transcript }]] })
        this.onend?.()
      })
    }
    abort() {}
  } as unknown as SpeechRecognitionCtor
}

function failing(error: string): SpeechRecognitionCtor {
  return class {
    lang = ''
    continuous = false
    interimResults = false
    maxAlternatives = 1
    onresult = null
    onerror: ((event: { error: string }) => void) | null = null
    onend: (() => void) | null = null
    start() {
      queueMicrotask(() => {
        this.onerror?.({ error })
        this.onend?.()
      })
    }
    abort() {}
  } as unknown as SpeechRecognitionCtor
}

function setup(props: Partial<Parameters<typeof SearchScreen>[0]> = {}) {
  const search = vi.fn(async () => [result])
  const onOpen = vi.fn()
  const onHelper = vi.fn()
  const { unmount } = render(
    <SearchScreen
      search={search}
      onOpen={onOpen}
      onHelper={onHelper}
      onBack={() => {}}
      errorMessage={() => 'error'}
      speech={null}
      {...props}
    />,
  )
  return { search, onOpen, onHelper, unmount, user: userEvent.setup() }
}

describe('SearchScreen', () => {
  it('shows what the lyrics / chord sites have for each result', async () => {
    const search = vi.fn(async () => [
      { ...result, id: 'a', available: { chords: true, lyrics: 'synced' as const } },
      { ...result, id: 'b', title: 'Yellow (Live)', available: {} },
    ])
    const { user } = setup({ search })
    await user.type(screen.getByRole('searchbox', { name: 'שיר' }), 'Yellow{Enter}')
    const [first, second] = within(await screen.findByRole('list')).getAllByRole('button')
    expect(first).toHaveTextContent('🎸 אקורדים')
    expect(first).toHaveTextContent('📝 מילים מסונכרנות')
    expect(second).toHaveTextContent('לא נמצאו מילים / אקורדים')
  })

  it('"Surprise me" (from the home screen) lists 5 random songs without searching, and draws different ones next time', async () => {
    const { search, onOpen, user } = setup({ autoSurprise: true })
    // Before a draw the search screen has no surprise button of its own: it lives on the home screen.
    expect(await screen.findByText(/5 שירים אקראיים/)).toBeInTheDocument()
    const first = within(screen.getByRole('list')).getAllByRole('button')
    expect(first).toHaveLength(5)
    const titles = first.map((b) => b.textContent)
    expect(screen.queryByRole('button', { name: 'לא ברשימה? חפש מילים ואקורדים' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'תפתיע אותי שוב' }))
    await waitFor(() => expect(within(screen.getByRole('list')).getAllByRole('button').map((b) => b.textContent)).not.toEqual(titles))
    const second = within(screen.getByRole('list')).getAllByRole('button').map((b) => b.textContent)
    expect(second.filter((t) => titles.includes(t))).toEqual([])
    expect(search).not.toHaveBeenCalled()

    await user.click(within(screen.getByRole('list')).getAllByRole('button')[0]!)
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ source: 'surprise' }), false)
  })

  it('"Surprise me" takes the songs from the server pool, passing the previous draw to skip', async () => {
    const pool = (n: number) =>
      Array.from({ length: 5 }, (_, i) => ({ id: `surprise:k${n}${i}`, title: `Pool ${n}${i}`, artist: 'A', lang: 'en' as const, source: 'surprise' as const }))
    const fetchSurprise = vi.fn().mockResolvedValueOnce(pool(1)).mockResolvedValueOnce(pool(2))
    const { user } = setup({ fetchSurprise, autoSurprise: true })
    expect(await screen.findByText('Pool 10')).toBeInTheDocument()
    expect(fetchSurprise).toHaveBeenLastCalledWith({ lang: 'he', exclude: [] })
    await user.click(screen.getByRole('button', { name: 'תפתיע אותי שוב' }))
    expect(await screen.findByText('Pool 20')).toBeInTheDocument()
    expect(fetchSurprise).toHaveBeenLastCalledWith({ lang: 'he', exclude: pool(1).map((r) => r.id) })
  })

  it('"Surprise me" falls back to the built-in list when the server fails', async () => {
    setup({ fetchSurprise: vi.fn(async () => Promise.reject(new Error('offline'))), autoSurprise: true })
    expect(await screen.findByText(/5 שירים אקראיים/)).toBeInTheDocument()
    expect(within(screen.getByRole('list')).getAllByRole('button')).toHaveLength(5)
  })

  it('keeps the last surprise lists on the device: page back to them, reopen the last one later without a request', async () => {
    const pool = (n: number) =>
      Array.from({ length: 5 }, (_, i) => ({ id: `surprise:k${n}${i}`, title: `Pool ${n}${i}`, artist: 'A', lang: 'en' as const, source: 'surprise' as const }))
    const fetchSurprise = vi.fn().mockResolvedValueOnce(pool(1)).mockResolvedValueOnce(pool(2)).mockResolvedValueOnce(pool(3))
    const { user, onOpen, unmount } = setup({ fetchSurprise, autoSurprise: true })
    expect(await screen.findByText('Pool 10')).toBeInTheDocument()
    // One list only: nothing to page through yet.
    expect(screen.queryByRole('group', { name: 'הפתעות קודמות' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'תפתיע אותי שוב' }))
    await user.click(await screen.findByText('Pool 21'))
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'surprise:k21' }), false)

    // "Previous surprises" with arrows: ← (in Hebrew) goes to the older list, → back to the newer one.
    const pager = screen.getByRole('group', { name: 'הפתעות קודמות' })
    expect(pager).toHaveTextContent('1/2')
    const newer = within(pager).getByRole('button', { name: 'הפתעה חדשה יותר' })
    const older = within(pager).getByRole('button', { name: 'הפתעה ישנה יותר' })
    expect(newer).toBeDisabled()
    expect(older).toHaveTextContent('←')
    await user.click(older)
    expect(screen.getByText('Pool 10')).toBeInTheDocument()
    expect(screen.getByText('הפתעה קודמת – בחר עוד שיר')).toBeInTheDocument()
    expect(pager).toHaveTextContent('2/2')
    expect(older).toBeDisabled()
    await user.click(newer)
    expect(screen.getByText('Pool 21').closest('button')).toHaveTextContent('ניגנת')
    expect(screen.getByText('Pool 20').closest('button')).not.toHaveTextContent('ניגנת')
    expect(fetchSurprise).toHaveBeenCalledTimes(2)

    // Later (e.g. after playing a song): the home screen's "Previous surprise" shows the last list, no request.
    unmount()
    setup({ fetchSurprise, previousSurprise: true })
    expect(screen.getByText('Pool 21').closest('button')).toHaveTextContent('ניגנת')
    expect(fetchSurprise).toHaveBeenCalledTimes(2)
    // A new draw skips the songs of the kept lists.
    await user.click(screen.getByRole('button', { name: 'תפתיע אותי שוב' }))
    expect(await screen.findByText('Pool 30')).toBeInTheDocument()
    expect(fetchSurprise).toHaveBeenLastCalledWith({ lang: 'he', exclude: [...pool(2), ...pool(1)].map((r) => r.id) })
  })

  it('searches song + singer and opens a result, playing it when the toggle is on', async () => {
    const { search, onOpen, user } = setup()
    await user.type(screen.getByRole('searchbox', { name: 'שיר' }), 'Yellow')
    await user.type(screen.getByRole('searchbox', { name: 'זמר/להקה' }), 'Coldplay')
    await user.click(screen.getByRole('switch', { name: 'נגן את השיר ברקע' }))
    await user.click(screen.getByRole('button', { name: 'חפש' }))

    expect(search).toHaveBeenCalledWith({ title: 'Yellow', artist: 'Coldplay', lang: 'en' })
    expect(await screen.findByText('תוצאה אחת')).toBeInTheDocument()
    const item = screen.getByRole('button', { name: /Yellow.*Coldplay · Parachutes.*4:26/ })
    await user.click(item)
    expect(onOpen).toHaveBeenCalledWith(result, true)
    expect(localStorage.getItem(PLAY_ALONG_KEY)).toBe('1')
  })

  it('remembers the play toggle', () => {
    localStorage.setItem(PLAY_ALONG_KEY, '1')
    setup()
    expect(screen.getByRole('switch', { name: 'נגן את השיר ברקע' })).toBeChecked()
  })

  it('needs a song or a singer', async () => {
    const { search, user } = setup()
    await user.click(screen.getByRole('button', { name: 'חפש' }))
    expect(screen.getByRole('alert')).toHaveTextContent('הקלד שם שיר או זמר')
    expect(search).not.toHaveBeenCalled()
  })

  it('searches a singer alone as free text (the backend needs a query or a title)', async () => {
    const { search, user } = setup()
    await user.type(screen.getByRole('searchbox', { name: 'זמר/להקה' }), 'Coldplay{Enter}')
    expect(search).toHaveBeenCalledWith({ query: 'Coldplay', lang: 'en' })
  })

  it('runs the home screen query right away as free text', async () => {
    const { search } = setup({ initial: { title: 'שיר לדוגמה' }, autoRun: true })
    expect(await screen.findByRole('button', { name: /Yellow/ })).toBeInTheDocument()
    expect(search).toHaveBeenCalledWith({ query: 'שיר לדוגמה', lang: 'he' })
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  })

  it('offers the helper search when nothing was found', async () => {
    const { onHelper, user } = setup({ search: vi.fn(async () => []) })
    await user.type(screen.getByRole('searchbox', { name: 'שיר' }), 'nothing{Enter}')
    expect(await screen.findByText(/לא נמצאו שירים/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'חפש מילים ואקורדים בכל זאת' }))
    expect(onHelper).toHaveBeenCalledWith({ title: 'nothing', artist: '' }, false)
  })

  it('fills the fields from Hebrew speech and searches the whole "של" phrase as free text', async () => {
    const langs: string[] = []
    const { search, user } = setup({ speech: speaking('ירושלים של זהב של נעמי שמר', langs) })
    await user.click(screen.getByRole('button', { name: /אמור את השם/ }))
    expect(await screen.findByRole('button', { name: /Yellow/ })).toBeInTheDocument()
    expect(langs).toEqual(['he-IL'])
    expect(screen.getByRole('searchbox', { name: 'שיר' })).toHaveValue('ירושלים של זהב של נעמי שמר')
    expect(screen.getByRole('searchbox', { name: 'זמר/להקה' })).toHaveValue('')
    expect(search).toHaveBeenCalledWith({ query: 'ירושלים של זהב של נעמי שמר', lang: 'he' })
  })

  it('listens in the language picked next to the button, and remembers it', async () => {
    localStorage.removeItem('chordear.speechLang')
    const langs: string[] = []
    const { search, user } = setup({ speech: speaking('Yellow by Coldplay', langs) })
    const picker = screen.getByRole('radiogroup', { name: 'שפת הדיבור' })
    expect(within(picker).getByRole('radio', { name: 'עב' })).toHaveAttribute('aria-checked', 'true')
    await user.click(within(picker).getByRole('radio', { name: 'EN' }))
    await user.click(screen.getByRole('button', { name: /אמור את השם/ }))
    await vi.waitFor(() => expect(search).toHaveBeenCalledWith({ title: 'Yellow', artist: 'Coldplay', lang: 'en' }))
    expect(langs).toEqual(['en-US'])
    expect(localStorage.getItem('chordear.speechLang')).toBe('en')
    localStorage.removeItem('chordear.speechLang')
  })

  it('explains a browser without a working speech service and offers keyboard dictation', async () => {
    const { search, user } = setup({ speech: failing('service-not-allowed') })
    await user.click(screen.getByRole('button', { name: /אמור את השם/ }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('הדפדפן הזה לא יכול להמיר כאן דיבור לטקסט')
    expect(alert).toHaveTextContent('מקש המיקרופון')
    await user.click(within(alert).getByRole('button', { name: /הקלד \/ הכתב במקלדת/ }))
    expect(screen.getByRole('searchbox', { name: 'שיר' })).toHaveFocus()
    expect(search).not.toHaveBeenCalled()
  })

  it('hides the speech button when the browser has no speech recognition', () => {
    setup({ speech: null })
    expect(screen.queryByRole('button', { name: /אמור את השם/ })).not.toBeInTheDocument()
  })
})
