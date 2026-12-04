import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

interface Props {
  onListen: () => void
  onSearch: (query: string) => void
  message?: string
}

export function HomeScreen({ onListen, onSearch, message }: Props) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')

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
    </main>
  )
}
