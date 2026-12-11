import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChatIcon, HelpIcon } from '../components/BubbleIcons'
import { JackInBoxIcon } from '../components/JackInBoxIcon'
import { TuningForkIcon } from '../components/TuningForkIcon'
import { MusicPlayIcon } from '../components/MusicPlayIcon'
import { WarningIcon } from '../components/WarningIcon'

interface Props {
  onClose: () => void
}

interface Item {
  icon: ReactNode
  /** i18n keys of the button's name and its explanation. */
  name: string
  text: string
}

const emoji = (e: string) => <span aria-hidden="true">{e}</span>

const SECTIONS: { title: string; items: Item[] }[] = [
  {
    title: 'helpHome',
    items: [
      { icon: emoji('🎤'), name: 'listen', text: 'helpListen' },
      { icon: emoji('🔎'), name: 'homeSearch', text: 'helpFindSong' },
      { icon: <JackInBoxIcon size={26} />, name: 'surpriseMe', text: 'helpSurprise' },
      { icon: <TuningForkIcon />, name: 'tuner', text: 'helpTuner' },
      { icon: emoji('❤️'), name: 'favorites', text: 'helpFavorites' },
    ],
  },
  {
    title: 'helpSong',
    items: [
      { icon: <img src="/pwa-icon.svg" width="24" height="24" alt="" />, name: 'appName', text: 'helpLogo' },
      { icon: emoji('☆'), name: 'rate', text: 'helpRate' },
      { icon: emoji('🤍'), name: 'favorite', text: 'helpFavorite' },
      { icon: <MusicPlayIcon />, name: 'playerMenu', text: 'helpPlayer' },
      { icon: emoji('⋮'), name: 'moreOptions', text: 'helpMore' },
      { icon: emoji('👆'), name: 'helpLongPressName', text: 'helpLongPress' },
      { icon: emoji('🎤'), name: 'resync', text: 'helpResync' },
      { icon: emoji('🎚️'), name: 'keyCapo', text: 'helpKeyCapo' },
      { icon: emoji('▶'), name: 'play', text: 'helpPlay' },
    ],
  },
  {
    title: 'helpTop',
    items: [
      { icon: <ChatIcon />, name: 'generalFeedbackButton', text: 'helpFeedback' },
      { icon: <HelpIcon />, name: 'help', text: 'helpHelp' },
      { icon: <WarningIcon />, name: 'reportProblem', text: 'helpReport' },
      { icon: emoji('🌐'), name: 'helpLanguageName', text: 'helpLanguage' },
    ],
  },
]

/** How to use the app: a small animated demo, then every button with what it does. */
export function HelpScreen({ onClose }: Props) {
  const { t } = useTranslation()
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => headingRef.current?.focus(), [])
  let order = 0

  return (
    <main className="screen help" aria-labelledby="help-heading">
      <div className="help-header">
        <h2 id="help-heading" ref={headingRef} tabIndex={-1}>
          {t('helpTitle')}
        </h2>
        <button type="button" className="popover-close" onClick={onClose} aria-label={t('close')}>
          ✕
        </button>
      </div>
      <p className="help-intro">{t('helpIntro')}</p>

      {/* A line lights up and its chords pop, like on the song screen. */}
      <div className="help-demo" aria-hidden="true" dir="rtl">
        <div className="help-demo-line">
          <span className="help-demo-chords">
            <span>Am</span>
            <span>F</span>
          </span>
          <span>שורה ראשונה של השיר</span>
        </div>
        <div className="help-demo-line">
          <span className="help-demo-chords">
            <span>C</span>
            <span>G</span>
          </span>
          <span>שורה שנייה מודגשת</span>
        </div>
        <div className="help-demo-line">
          <span className="help-demo-chords">
            <span>Em</span>
            <span>Am</span>
          </span>
          <span>והשורה הבאה בתור</span>
        </div>
      </div>

      {SECTIONS.map((section) => (
        <section key={section.title} className="help-section" aria-labelledby={`${section.title}-h`}>
          <h3 id={`${section.title}-h`}>{t(section.title)}</h3>
          <ul>
            {section.items.map((item) => (
              <li key={item.text} style={{ animationDelay: `${0.06 * order++}s` }}>
                <span className="help-icon">{item.icon}</span>
                <span className="help-text">
                  <strong>{t(item.name)}</strong>
                  <span>{t(item.text)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}

      <button type="button" className="primary help-done" onClick={onClose}>
        {t('helpDone')}
      </button>
    </main>
  )
}
