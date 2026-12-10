import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AboutSection } from '../components/AboutSection'
import { JackInBoxIcon } from '../components/JackInBoxIcon'
import { TuningForkIcon } from '../components/TuningForkIcon'
import { InstallPrompt } from '../components/InstallPrompt'
import { sameFavorite, type FavoriteSong, type SongRef } from '../hooks/useFavorites'
import type { RecentSong } from '../hooks/useRecentSongs'
import { micContextHint } from '../micHelp'
import type { SavedSongs } from '../songsBackup'
import { loadSurpriseHistory } from '../surprise'

interface Props {
  onListen: () => void
  /** Opens the song search screen. */
  onSearch: () => void
  message?: string
  recent?: RecentSong[]
  onOpenRecent?: (song: RecentSong) => void
  /** Removes a song from the history. */
  onRemoveRecent?: (song: RecentSong) => void
  favorites?: FavoriteSong[]
  onOpenFavorite?: (song: FavoriteSong) => void
  onRemoveFavorite?: (song: FavoriteSong) => void
  /** Adds / removes a recent song to / from the favorites. */
  onToggleFavorite?: (song: SongRef) => void
  /** Saves the merged lists after importing an exported songs file. */
  onImportSongs?: (songs: SavedSongs) => void
  /** "Surprise me": 5 random songs with synced lyrics and chords (on the search screen). */
  onSurprise?: () => void
  /** Opens the last "Surprise me" list again (kept on the device); shown only when there is one. */
  onPreviousSurprise?: () => void
  /** Opens the guitar tuner (called from the tap, so the audio can start on iOS). */
  onTuner?: () => void
}

export function HomeScreen({
  onListen,
  onSearch,
  message,
  recent = [],
  onOpenRecent,
  onRemoveRecent,
  favorites = [],
  onOpenFavorite,
  onRemoveFavorite,
  onToggleFavorite,
  onImportSongs,
  onSurprise,
  onPreviousSurprise,
  onTuner,
}: Props) {
  const { t } = useTranslation()
  const [httpsHint] = useState(() => micContextHint())
  const [hasSurprise] = useState(() => loadSurpriseHistory().length > 0)

  return (
    <main className="screen home">
      <button type="button" className="mic-button" onClick={onListen} aria-label={t('listen')}>
        🎤
      </button>
      <p className="hint">{t('tapToIdentify')}</p>
      {httpsHint && <p className="hint mic-hint">{t(httpsHint)}</p>}
      {message && (
        <p className="message" role="alert">
          {message}
        </p>
      )}
      <button type="button" className="find-song-button" onClick={onSearch}>
        <span aria-hidden="true">🔎 </span>
        {t('findSong')}
      </button>
      {onSurprise && (
        <button type="button" className="surprise-home-button" onClick={onSurprise}>
          <JackInBoxIcon />
          {t('surpriseMe')}
        </button>
      )}
      {onPreviousSurprise && hasSurprise && (
        <button type="button" className="chip previous-surprise-button" onClick={onPreviousSurprise}>
          {t('surpriseLast')}
        </button>
      )}
      {onTuner && (
        <button type="button" className="surprise-home-button tuner-home-button" onClick={onTuner}>
          <TuningForkIcon size={28} />
          {t('tuner')}
        </button>
      )}
      {favorites.length > 0 && (
        <section className="recent favorites" aria-labelledby="favorites-heading">
          <h2 id="favorites-heading">
            <span aria-hidden="true">❤️ </span>
            {t('favorites')}
          </h2>
          <ul>
            {favorites.map((song) => (
              <li key={`${song.title}\u0000${song.artist}`} className="favorite-item">
                <button type="button" className="song-item" onClick={() => onOpenFavorite?.(song)}>
                  <bdi dir="auto" className="recent-title">
                    {song.title}
                  </bdi>
                  {song.artist && (
                    <bdi dir="auto" className="recent-artist">
                      {song.artist}
                    </bdi>
                  )}
                </button>
                {onRemoveFavorite && (
                  <button
                    type="button"
                    className="remove-favorite"
                    onClick={() => onRemoveFavorite(song)}
                    aria-label={t('removeFavorite', { title: song.title })}
                  >
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {recent.length > 0 && (
        <section className="recent" aria-labelledby="recent-heading">
          <h2 id="recent-heading">{t('recentSongs')}</h2>
          <ul>
            {recent.map((song) => {
              const favorite = favorites.some((f) => sameFavorite(f, song))
              return (
                <li key={`${song.title}\u0000${song.artist}`} className="favorite-item">
                  <button type="button" className="song-item" onClick={() => onOpenRecent?.(song)}>
                    <bdi dir="auto" className="recent-title">
                      {song.title}
                    </bdi>
                    {song.artist && (
                      <bdi dir="auto" className="recent-artist">
                        {song.artist}
                      </bdi>
                    )}
                  </button>
                  {onToggleFavorite && (
                    <button
                      type="button"
                      className="recent-favorite"
                      onClick={() => onToggleFavorite(song)}
                      aria-pressed={favorite}
                      aria-label={t('favoriteSong', { title: song.title })}
                    >
                      <span aria-hidden="true">{favorite ? '❤️' : '♡'}</span>
                    </button>
                  )}
                  {onRemoveRecent && (
                    <button
                      type="button"
                      className="remove-favorite"
                      onClick={() => onRemoveRecent(song)}
                      aria-label={t('removeRecent', { title: song.title })}
                    >
                      ✕
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <InstallPrompt />
      <AboutSection favorites={favorites} recent={recent} onImport={onImportSongs} />
    </main>
  )
}
