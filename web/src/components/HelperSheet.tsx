import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api, Candidates, SongData, SongQuery } from '../api/types'
import { CHORD_SOURCES } from '../chordSources'
import type { SongFields } from '../searchQuery'

export type HelperReason = 'noLyrics' | 'noChords' | 'notFound'

export interface HelperQuery extends SongFields {
  durationMs?: number
}

interface Props {
  api: Pick<Api, 'getSong' | 'candidates'>
  /** Recognized / current song names (editable). */
  initial: HelperQuery
  /** The song on screen, to mark its current sources. */
  current?: SongData
  /** Why the sheet opened by itself. */
  reason?: HelperReason
  /** The picked version was loaded: replace the song (keeping its sync). */
  onApply: (song: SongData) => void
  onClose: () => void
  /** "Search for a different song": the new-song search, prefilled. */
  onNewSearch?: (fields: SongFields) => void
  errorMessage: (error: unknown) => string
}

const sourceName = (id: string) => CHORD_SOURCES.find((s) => s.id === id)?.name ?? id

const sameNames = (a: SongFields, b: SongFields) =>
  a.title.trim() === b.title.trim() && a.artist.trim() === b.artist.trim()

function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

type ListState = { name: 'loading' } | { name: 'done'; candidates: Candidates } | { name: 'error'; message: string }

/** "Fix the song" bottom sheet: other chord sheets / lyrics for the song, applied without losing the sync. */
export function HelperSheet({ api, initial, current, reason, onApply, onClose, onNewSearch, errorMessage }: Props) {
  const { t } = useTranslation()
  const id = useId()
  const [fields, setFields] = useState<SongFields>({ title: initial.title, artist: initial.artist })
  const [searched, setSearched] = useState<SongFields>(fields)
  const [list, setList] = useState<ListState>({ name: 'loading' })
  const [chordsId, setChordsId] = useState('')
  const [lyricsId, setLyricsId] = useState('')
  const [applying, setApplying] = useState(false)
  const [applyError, setApplyError] = useState<string | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const requestRef = useRef(0)

  const fetchList = useCallback(
    async (names: SongFields): Promise<ListState> => {
      try {
        const query = { title: names.title.trim(), artist: names.artist.trim() }
        const candidates = api.candidates ? await api.candidates(query) : { lyrics: [], chords: [] }
        return { name: 'done', candidates }
      } catch (error) {
        return { name: 'error', message: errorMessage(error) }
      }
    },
    [api, errorMessage],
  )

  const load = async (names: SongFields) => {
    const request = ++requestRef.current
    setSearched(names)
    setList({ name: 'loading' })
    setChordsId('')
    setLyricsId('')
    setApplyError(null)
    const next = await fetchList(names)
    if (request === requestRef.current) setList(next)
  }

  useEffect(() => {
    const request = ++requestRef.current
    void fetchList({ title: initial.title, artist: initial.artist }).then((next) => {
      if (request === requestRef.current) setList(next)
    })
    // Mount only: later searches come from the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const research = (e: FormEvent) => {
    e.preventDefault()
    if (fields.title.trim() || fields.artist.trim()) void load(fields)
  }

  const renamed = !sameNames(searched, initial)
  const canApply = !applying && (chordsId !== '' || lyricsId !== '' || (renamed && searched.title.trim() !== ''))

  const apply = async () => {
    if (!canApply) return
    setApplying(true)
    setApplyError(null)
    const query: SongQuery = { title: searched.title.trim(), artist: searched.artist.trim() }
    if (!renamed && initial.durationMs !== undefined) query.durationMs = initial.durationMs
    if (chordsId) query.chordsId = chordsId
    if (lyricsId) query.lyricsId = lyricsId
    try {
      const song = await api.getSong(query)
      if (song) onApply(song)
      else setApplyError(t('helperNotFound'))
    } catch (error) {
      setApplyError(errorMessage(error))
    } finally {
      setApplying(false)
    }
  }

  const candidates = list.name === 'done' ? list.candidates : null
  const intro =
    reason === 'noLyrics'
      ? t('helperNoLyrics')
      : reason === 'noChords'
        ? t('helperNoChords')
        : reason === 'notFound'
          ? t('helperNotFoundIntro', { title: initial.title, artist: initial.artist })
          : t('helperIntro')

  return (
    <div className="backdrop sheet-backdrop" onClick={onClose}>
      <div
        className="rating-sheet helper-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-intro`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-header">
          <h2 id={`${id}-title`}>{t('helperTitle')}</h2>
          <button type="button" className="popover-close" ref={closeRef} onClick={onClose} aria-label={t('close')}>
            ✕
          </button>
        </div>
        <p id={`${id}-intro`} className="note">
          {intro}
        </p>

        <form className="helper-fields" onSubmit={research} role="search" aria-label={t('helperTitle')}>
          <label>
            <span>{t('songField')}</span>
            <input
              type="text"
              dir="auto"
              enterKeyHint="search"
              value={fields.title}
              onChange={(e) => setFields((f) => ({ ...f, title: e.target.value }))}
            />
          </label>
          <label>
            <span>{t('artistField')}</span>
            <input
              type="text"
              dir="auto"
              enterKeyHint="search"
              value={fields.artist}
              onChange={(e) => setFields((f) => ({ ...f, artist: e.target.value }))}
            />
          </label>
          <button type="submit" disabled={sameNames(fields, searched) && list.name !== 'error'}>
            {t('searchAgain')}
          </button>
        </form>

        <div aria-live="polite" aria-busy={list.name === 'loading'}>
          {list.name === 'loading' && <p className="note">{t('searching')}</p>}
          {list.name === 'error' && (
            <p className="message" role="alert">
              {list.message}
            </p>
          )}
        </div>

        {candidates && (
          <>
            <fieldset className="candidates" role="radiogroup" aria-labelledby={`${id}-chords`}>
              <legend id={`${id}-chords`}>{t('chordSheets')}</legend>
              <label className="candidate">
                <input
                  type="radio"
                  name={`${id}-chords`}
                  value=""
                  checked={chordsId === ''}
                  onChange={() => setChordsId('')}
                />
                <span className="candidate-text">{t('keepAutomatic')}</span>
              </label>
              {candidates.chords.map((c) => (
                <label key={c.id} className="candidate">
                  <input
                    type="radio"
                    name={`${id}-chords`}
                    value={c.id}
                    checked={chordsId === c.id}
                    onChange={() => setChordsId(c.id)}
                  />
                  <span className="candidate-text">
                    <span className="badge source">{sourceName(c.source)}</span>
                    <bdi dir="auto" className="candidate-title">
                      {c.title}
                    </bdi>
                    <bdi dir="auto" className="candidate-artist">
                      {c.artist}
                    </bdi>
                    {c.rating !== undefined && (
                      <span className="candidate-meta">
                        <span aria-hidden="true">★ </span>
                        {t('ratingVotes', { rating: c.rating.toFixed(1), count: c.votes ?? 0 })}
                      </span>
                    )}
                    {current?.sources.chordsUrl === c.url && <span className="badge">{t('currentVersion')}</span>}
                  </span>
                </label>
              ))}
              {candidates.chords.length === 0 && <p className="note">{t('noChordSheets')}</p>}
            </fieldset>

            <fieldset className="candidates" role="radiogroup" aria-labelledby={`${id}-lyrics`}>
              <legend id={`${id}-lyrics`}>{t('lyricsVersions')}</legend>
              <label className="candidate">
                <input
                  type="radio"
                  name={`${id}-lyrics`}
                  value=""
                  checked={lyricsId === ''}
                  onChange={() => setLyricsId('')}
                />
                <span className="candidate-text">{t('keepAutomatic')}</span>
              </label>
              {candidates.lyrics.map((l) => (
                <label key={l.id} className="candidate">
                  <input
                    type="radio"
                    name={`${id}-lyrics`}
                    value={l.id}
                    checked={lyricsId === l.id}
                    onChange={() => setLyricsId(l.id)}
                  />
                  <span className="candidate-text">
                    <bdi dir="auto" className="candidate-title">
                      {l.title}
                    </bdi>
                    <bdi dir="auto" className="candidate-artist">
                      {l.artist}
                    </bdi>
                    <span className={`badge${l.synced ? ' synced' : ''}`}>{l.synced ? t('lyricsSynced') : t('lyricsPlain')}</span>
                    {l.durationMs !== undefined && (
                      <bdi dir="ltr" className="candidate-meta">
                        {formatDuration(l.durationMs)}
                      </bdi>
                    )}
                    {current?.sources.lyricsId === l.id && <span className="badge">{t('currentVersion')}</span>}
                  </span>
                </label>
              ))}
              {candidates.lyrics.length === 0 && <p className="note">{t('noLyricsVersions')}</p>}
            </fieldset>
          </>
        )}

        {applyError && (
          <p className="message" role="alert">
            {applyError}
          </p>
        )}
        <div className="sheet-actions">
          {onNewSearch && (
            <button type="button" className="new-search" onClick={() => onNewSearch(fields)}>
              {t('searchDifferentSong')}
            </button>
          )}
          <button type="button" className="primary" disabled={!canApply} onClick={() => void apply()}>
            {applying ? t('loading') : t('applyVersion')}
          </button>
        </div>
      </div>
    </div>
  )
}
