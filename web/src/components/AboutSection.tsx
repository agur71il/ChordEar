import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppUpdate } from '../appUpdate'
import type { FavoriteSong } from '../hooks/useFavorites'
import type { RecentSong } from '../hooks/useRecentSongs'
import { buildBackup, InvalidBackupError, mergeSongs, parseBackup, saveBackupFile, type SavedSongs } from '../songsBackup'
import { getStorageStatus, onStorageStatusChange, type StorageStatus } from '../storage'
import { versionLabel } from '../version'

interface Props {
  favorites: FavoriteSong[]
  recent: RecentSong[]
  /** Replaces the saved lists with the merged result of an import. */
  onImport?: (songs: SavedSongs) => void
}

function useStorageStatus() {
  const [status, setStatus] = useState<StorageStatus>('unknown')
  useEffect(() => {
    let active = true
    const refresh = () => void getStorageStatus().then((s) => active && setStatus(s))
    refresh()
    const unsubscribe = onStorageStatusChange(refresh)
    return () => {
      active = false
      unsubscribe()
    }
  }, [])
  return status
}

/** Version, "Check for updates", where songs are stored, and export / import of favorites & recent songs. */
export function AboutSection({ favorites, recent, onImport }: Props) {
  const { t } = useTranslation()
  const { check } = useAppUpdate()
  const storage = useStorageStatus()
  const [checking, setChecking] = useState(false)
  const [status, setStatus] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  const checkForUpdates = async () => {
    setChecking(true)
    setStatus('')
    try {
      const result = await check()
      if (result === 'up-to-date') setStatus(t('upToDate'))
      else if (result === 'error') setStatus(t('updateCheckFailed'))
    } finally {
      setChecking(false)
    }
  }

  const exportSongs = () => {
    setStatus('')
    void saveBackupFile(buildBackup({ favorites, recent }))
  }

  const importFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file || !onImport) return
    try {
      const merged = mergeSongs({ favorites, recent }, parseBackup(await file.text()))
      onImport({ favorites: merged.favorites, recent: merged.recent })
      setStatus(merged.imported ? t('importDone', { count: merged.imported }) : t('importNothing'))
    } catch (error) {
      setStatus(error instanceof InvalidBackupError ? t('importFailed') : t('error'))
    }
  }

  return (
    <footer className="about">
      <h2>{t('aboutHeading')}</h2>
      <p className="about-version">
        <bdi dir="ltr">{versionLabel}</bdi>
      </p>
      <button type="button" onClick={() => void checkForUpdates()} disabled={checking}>
        {checking ? t('checkingUpdates') : t('checkForUpdates')}
      </button>
      <p className="about-info">{t('dataInfo')}</p>
      <p className="about-storage">{storage === 'persistent' ? t('storagePersistent') : t('storageBestEffort')}</p>
      <div className="about-actions">
        <button type="button" onClick={exportSongs} disabled={favorites.length === 0 && recent.length === 0}>
          {t('exportSongs')}
        </button>
        {onImport && (
          <>
            <button type="button" onClick={() => fileInput.current?.click()}>
              {t('importSongs')}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              hidden
              aria-label={t('importSongs')}
              onChange={(e) => void importFile(e)}
            />
          </>
        )}
      </div>
      <p className="about-status" role="status">
        {status}
      </p>
    </footer>
  )
}
