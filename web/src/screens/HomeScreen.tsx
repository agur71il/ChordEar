import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { InstallPrompt } from '../components/InstallPrompt'
import type { RecentSong } from '../hooks/useRecentSongs'
import { micContextHint } from '../micHelp'

interface Props {
  onListen: () => void
  onSearch: (query: string) => void
  message?: string
  recent?: RecentSong[]
  onOpenRecent?: (song: RecentSong) => void
}

export function HomeScreen({ onListen, onSearch, message, recent = [], onOpenRecent }: Props) {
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
      {recent.length > 0 && (
        <section className="recent" aria-labelledby="recent-heading">
          <h2 id="recent-heading">{t('recentSongs')}</h2>
          <ul>
            {recent.map((song) => (
              <li key={`${song.title}\u0000${song.artist}`}>
                <button type="button" onClick={() => onOpenRecent?.(song)}>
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
