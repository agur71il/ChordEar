import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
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

function speaking(transcript: string): SpeechRecognitionCtor {
  return class {
    lang = ''
    continuous = false
    interimResults = false
    maxAlternatives = 1
    onresult: ((event: { results: { transcript: string }[][] }) => void) | null = null
    onerror = null
    onend: (() => void) | null = null
    start() {
      queueMicrotask(() => {
        this.onresult?.({ results: [[{ transcript }]] })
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
  render(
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
  return { search, onOpen, onHelper, user: userEvent.setup() }
}

describe('SearchScreen', () => {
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

  it('fills the fields from speech and searches', async () => {
    const { search, user } = setup({ speech: speaking('ירושלים של זהב של נעמי שמר') })
    await user.click(screen.getByRole('button', { name: /אמור את השם/ }))
    expect(await screen.findByRole('button', { name: /Yellow/ })).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'שיר' })).toHaveValue('ירושלים של זהב')
    expect(screen.getByRole('searchbox', { name: 'זמר/להקה' })).toHaveValue('נעמי שמר')
    expect(search).toHaveBeenCalledWith({ title: 'ירושלים של זהב', artist: 'נעמי שמר', lang: 'he' })
  })

  it('hides the speech button when the browser has no speech recognition', () => {
    setup({ speech: null })
    expect(screen.queryByRole('button', { name: /אמור את השם/ })).not.toBeInTheDocument()
  })
})
