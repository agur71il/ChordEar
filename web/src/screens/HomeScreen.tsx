import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AboutSection } from '../components/AboutSection'
import { GeneralFeedbackDialog } from '../components/GeneralFeedbackDialog'
import type { GeneralCategory } from '../feedback/general'
import { InstallPrompt } from '../components/InstallPrompt'
import { sameFavorite, type FavoriteSong, type SongRef } from '../hooks/useFavorites'
import type { RecentSong } from '../hooks/useRecentSongs'
import { micContextHint } from '../micHelp'
import type { SavedSongs } from '../songsBackup'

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
  /** Sends a general comment (with diagnostics added by App). */
  onSendFeedback?: (input: { category: GeneralCategory; comment: string }) => void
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
  onSendFeedback,
}: Props) {
  const { t } = useTranslation()
  const [httpsHint] = useState(() => micContextHint())
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackSent, setFeedbackSent] = useState(false)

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
      {onSendFeedback && (
        <section className="general-feedback-entry">
          <button type="button" className="feedback-button" onClick={() => setFeedbackOpen(true)}>
            <span aria-hidden="true">💬 </span>
            {t('generalFeedbackButton')}
          </button>
          {feedbackSent && (
            <p className="note" role="status">
              {t('feedbackThanks')}
            </p>
          )}
        </section>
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
      {feedbackOpen && onSendFeedback && (
        <GeneralFeedbackDialog
          onClose={() => setFeedbackOpen(false)}
          onSubmit={(input) => {
            onSendFeedback(input)
            setFeedbackOpen(false)
            setFeedbackSent(true)
          }}
        />
      )}
      <AboutSection favorites={favorites} recent={recent} onImport={onImportSongs} />
    </main>
  )
}
