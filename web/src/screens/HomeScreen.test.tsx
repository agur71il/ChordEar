import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppUpdateContext, type AppUpdate } from '../appUpdate'
import { FAVORITES_KEY, useFavorites } from '../hooks/useFavorites'
import { RECENT_KEY, useRecentSongs, type RecentSong } from '../hooks/useRecentSongs'
import { resetPersistRequest } from '../storage'
import { HomeScreen } from './HomeScreen'

/** Wires HomeScreen to the real hooks, like App does. */
function Harness() {
  const { recent, replace: replaceRecent } = useRecentSongs()
  const { favorites, toggle, remove, replace } = useFavorites()
  return (
    <HomeScreen
      onListen={() => {}}
      onSearch={() => {}}
      recent={recent}
      favorites={favorites}
      onRemoveFavorite={remove}
      onToggleFavorite={toggle}
      onImportSongs={(songs) => {
        replace(songs.favorites)
        replaceRecent(songs.recent)
      }}
    />
  )
}

function setup(recent: RecentSong[] = [], update: Partial<AppUpdate> = {}) {
  localStorage.setItem(RECENT_KEY, JSON.stringify(recent))
  const value: AppUpdate = {
    needRefresh: false,
    update: vi.fn(),
    dismiss: vi.fn(),
    check: vi.fn(async () => 'up-to-date' as const),
    ...update,
  }
  render(
    <AppUpdateContext.Provider value={value}>
      <Harness />
    </AppUpdateContext.Provider>,
  )
  return { user: userEvent.setup(), update: value }
}

const songs = [
  { title: 'Song A', artist: 'Artist A' },
  { title: 'Song B', artist: 'Artist B' },
]

const stubStorage = (storage: Partial<StorageManager>) =>
  Object.defineProperty(navigator, 'storage', { value: storage, configurable: true })

afterEach(() => {
  delete (navigator as { storage?: unknown }).storage
  resetPersistRequest()
})

describe('HomeScreen', () => {
  it('adds and removes recent songs to / from the favorites', async () => {
    const persist = vi.fn(async () => true)
    stubStorage({ persist, persisted: vi.fn(async () => false) })
    const { user } = setup(songs)
    const recent = screen.getByRole('region', { name: 'שירים אחרונים' })
    const heart = within(recent).getByRole('button', { name: 'שמור את "Song B" במועדפים' })
    expect(heart).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('region', { name: 'מועדפים' })).not.toBeInTheDocument()

    await user.click(heart)
    expect(heart).toHaveAttribute('aria-pressed', 'true')
    expect(heart).toHaveTextContent('❤️')
    const favorites = screen.getByRole('region', { name: 'מועדפים' })
    expect(within(favorites).getByRole('button', { name: /^Song B/ })).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(FAVORITES_KEY)!)).toEqual([expect.objectContaining({ title: 'Song B' })])
    // Saving a favorite asks the browser to keep the storage.
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1))

    await user.click(heart)
    expect(heart).toHaveAttribute('aria-pressed', 'false')
    expect(heart).toHaveTextContent('♡')
    expect(screen.queryByRole('region', { name: 'מועדפים' })).not.toBeInTheDocument()
  })

  it('shows the version and checks for updates', async () => {
    const check = vi.fn<AppUpdate['check']>(async () => 'up-to-date')
    const { user } = setup([], { check })
    expect(screen.getByRole('heading', { name: 'אודות והנתונים שלך' })).toBeInTheDocument()
    expect(screen.getByText(/^v\d+\.\d+\.\d+ · \d{4}-\d{2}-\d{2} \S+$/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'בדוק עדכונים' }))
    expect(check).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('status')).toHaveTextContent('יש לך את הגרסה העדכנית')

    check.mockResolvedValueOnce('error')
    await user.click(screen.getByRole('button', { name: 'בדוק עדכונים' }))
    expect(screen.getByRole('status')).toHaveTextContent('לא הצלחנו לבדוק עדכונים')

    check.mockResolvedValueOnce('update-available')
    await user.click(screen.getByRole('button', { name: 'בדוק עדכונים' }))
    expect(screen.getByRole('status')).toHaveTextContent('')
  })

  it('shows whether the storage is persistent', async () => {
    stubStorage({ persisted: async () => true })
    setup()
    expect(await screen.findByText('אחסון: קבוע')).toBeInTheDocument()
  })

  it('exports favorites and recent songs as a dated JSON file', async () => {
    let exported: Blob | undefined
    const createObjectURL = vi.fn((blob: Blob) => {
      exported = blob
      return 'blob:songs'
    })
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toMatch(/^chordear-songs-\d{4}-\d{2}-\d{2}\.json$/)
      expect(this.href).toBe('blob:songs')
    })
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([{ title: 'Fav', artist: 'X', addedAt: 1 }]))
    const { user } = setup(songs)

    await user.click(screen.getByRole('button', { name: 'ייצא את השירים שלי' }))
    expect(click).toHaveBeenCalledTimes(1)
    expect(JSON.parse(await exported!.text())).toMatchObject({
      app: 'chordear',
      version: 1,
      favorites: [{ title: 'Fav', artist: 'X', addedAt: 1 }],
      recent: songs,
    })
    click.mockRestore()
  })

  it('imports an exported file, merging without duplicates', async () => {
    const { user } = setup([songs[0]!])
    const file = new File(
      [
        JSON.stringify({
          app: 'chordear',
          version: 1,
          favorites: [{ title: 'Fav', artist: 'X', addedAt: 1 }],
          recent: [songs[0], songs[1]],
        }),
      ],
      'chordear-songs-2026-12-05.json',
      { type: 'application/json' },
    )
    await user.upload(screen.getByLabelText('ייבא'), file)

    expect(await screen.findByText('יובאו 2 שירים')).toBeInTheDocument()
    const favorites = screen.getByRole('region', { name: 'מועדפים' })
    expect(within(favorites).getByRole('button', { name: /^Fav/ })).toBeInTheDocument()
    const recent = screen.getByRole('region', { name: 'שירים אחרונים' })
    expect(within(recent).getAllByRole('button', { name: /^Song/ }).map((b) => b.textContent)).toEqual([
      'Song AArtist A',
      'Song BArtist B',
    ])
    expect(JSON.parse(localStorage.getItem(RECENT_KEY)!)).toEqual(songs)

    await user.upload(screen.getByLabelText('ייבא'), file)
    expect(await screen.findByText('אין שירים חדשים לייבא')).toBeInTheDocument()
  })

  it('rejects files that are not ChordEar exports', async () => {
    const { user } = setup()
    await user.upload(screen.getByLabelText('ייבא'), new File(['{"hello":1}'], 'x.json', { type: 'application/json' }))
    expect(await screen.findByText('זה לא קובץ שירים של ChordEar.')).toBeInTheDocument()
  })
})
