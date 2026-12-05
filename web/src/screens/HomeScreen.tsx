import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { InstallPrompt } from '../components/InstallPrompt'
import type { FavoriteSong } from '../hooks/useFavorites'
import type { RecentSong } from '../hooks/useRecentSongs'
import { micContextHint } from '../micHelp'

interface Props {
  onListen: () => void
  onSearch: (query: string) => void
  message?: string
  recent?: RecentSong[]
  onOpenRecent?: (song: RecentSong) => void
  favorites?: FavoriteSong[]
  onOpenFavorite?: (song: FavoriteSong) => void
  onRemoveFavorite?: (song: FavoriteSong) => void
}

export function HomeScreen({
  onListen,
  onSearch,
  message,
  recent = [],
  onOpenRecent,
  favorites = [],
  onOpenFavorite,
  onRemoveFavorite,
}: Props) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [httpsHint] = useState(() => micContextHint())

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (query.trim()) onSearch(query.trim())
  }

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
      <form className="search" onSubmit={submit} role="search">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('searchPlaceholder')}
          aria-label={t('searchPlaceholder')}
        />
        <button type="submit">{t('search')}</button>
      </form>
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
            {recent.map((song) => (
              <li key={`${song.title}\u0000${song.artist}`}>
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
              </li>
            ))}
          </ul>
        </section>
      )}
      <InstallPrompt />
    </main>
  )
}
