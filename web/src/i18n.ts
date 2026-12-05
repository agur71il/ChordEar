import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

const resources = {
  en: {
    translation: {
      appName: 'ChordEar',
      tapToIdentify: 'Tap to identify a song',
      listen: 'Listen',
      searchPlaceholder: 'Or search a song / artist…',
      search: 'Search',
      listening: 'Listening… {{seconds}}',
      holdNear: 'Hold the phone near the speaker',
      identifying: 'Identifying…',
      notFound: "We couldn't identify the song",
      noSongData: 'Identified “{{title}}” – {{artist}}, but no lyrics or chords were found. Try searching for it.',
      micSilent:
        'The microphone heard almost nothing. Turn the music up, hold the phone near the speaker, and play the song from a different device.',
      stillListening: 'Still listening… keep the music playing',
      tryAgain: 'Try again',
      manualSearch: 'Search',
      back: 'Back',
      cancel: 'Cancel',
      key: 'Key',
      capo: 'Capo',
      transposeDown: 'Transpose down',
      transposeUp: 'Transpose up',
      capoDown: 'Capo down',
      capoUp: 'Capo up',
      synced: 'Synced',
      autoScroll: 'Auto-scroll',
      paused: 'Paused',
      resync: 'Re-sync',
      play: 'Play',
      pause: 'Pause',
      fontSmaller: 'Smaller text',
      fontLarger: 'Larger text',
      micDenied: 'Microphone permission was denied. You can search for the song instead.',
      micUnsupported: 'This browser cannot record audio. You can search for the song instead.',
      micDeniedIos: 'To allow it: Settings → Safari → Microphone → Allow, then reload the page.',
      micNeedsHttps: 'The microphone only works over a secure (HTTPS) connection.',
      installApp: 'Install app',
      iosInstallHint: 'Install ChordEar: tap Share, then “Add to Home Screen”.',
      dismiss: 'Dismiss',
      error: 'Something went wrong. Please try again.',
      loading: 'Loading…',
      source: 'Source: {{name}}',
      rateLimited: 'Too many requests right now. Please wait a minute and try again.',
      networkError: 'No connection to the server. Check your internet and try again.',
      recentSongs: 'Recent songs',
      noChords: 'No chords found for this song.',
      noDiagram: 'No diagram for this chord',
      chordDiagram: 'Chord {{name}}',
      close: 'Close',
      moreOptions: 'More options',
      chordsSource: 'Chords source',
      sourceUnavailable: "Couldn't find chords on {{name}}",
      fret: '{{n}}fr',
      switchLanguage: 'עברית',
    },
  },
  he: {
    translation: {
      appName: 'ChordEar',
      tapToIdentify: 'לחץ כדי לזהות שיר',
      listen: 'האזן',
      searchPlaceholder: 'או חפש שיר / אמן…',
      search: 'חפש',
      listening: 'מאזין… {{seconds}}',
      holdNear: 'קרב את הטלפון לרמקול',
      identifying: 'מזהה…',
      notFound: 'לא זיהינו את השיר',
      noSongData: 'זיהינו את "{{title}}" – {{artist}}, אבל לא מצאנו מילים או אקורדים. נסה לחפש אותו.',
      micSilent: 'המיקרופון כמעט לא שמע כלום. הגבר את המוזיקה, קרב את הטלפון לרמקול, והשמע את השיר ממכשיר אחר.',
      stillListening: 'ממשיך להאזין… השאר את המוזיקה מתנגנת',
      tryAgain: 'נסה שוב',
      manualSearch: 'חפש',
      back: 'חזרה',
      cancel: 'ביטול',
      key: 'טון',
      capo: 'קאפו',
      transposeDown: 'הורד טון',
      transposeUp: 'העלה טון',
      capoDown: 'הורד קאפו',
      capoUp: 'העלה קאפו',
      synced: 'מסונכרן',
      autoScroll: 'גלילה אוטומטית',
      paused: 'מושהה',
      resync: 'סנכרן מחדש',
      play: 'נגן',
      pause: 'השהה',
      fontSmaller: 'טקסט קטן יותר',
      fontLarger: 'טקסט גדול יותר',
      micDenied: 'הגישה למיקרופון נדחתה. אפשר לחפש את השיר ידנית.',
      micUnsupported: 'הדפדפן לא תומך בהקלטה. אפשר לחפש את השיר ידנית.',
      micDeniedIos: 'כדי לאפשר: הגדרות ← Safari ← מיקרופון ← לאפשר, ואז לטעון מחדש את הדף.',
      micNeedsHttps: 'המיקרופון עובד רק בחיבור מאובטח (HTTPS).',
      installApp: 'התקן את האפליקציה',
      iosInstallHint: 'להתקנת ChordEar: לחץ על "שתף" ואז "הוספה למסך הבית".',
      dismiss: 'סגור',
      error: 'משהו השתבש. נסה שוב.',
      loading: 'טוען…',
      source: 'מקור: {{name}}',
      rateLimited: 'יותר מדי בקשות כרגע. המתן דקה ונסה שוב.',
      networkError: 'אין חיבור לשרת. בדוק את החיבור לאינטרנט ונסה שוב.',
      recentSongs: 'שירים אחרונים',
      noChords: 'לא נמצאו אקורדים לשיר הזה.',
      noDiagram: 'אין תרשים לאקורד הזה',
      chordDiagram: 'אקורד {{name}}',
      close: 'סגור',
      moreOptions: 'אפשרויות נוספות',
      chordsSource: 'מקור האקורדים',
      sourceUnavailable: 'לא נמצאו אקורדים ב-{{name}}',
      fret: 'סריג {{n}}',
      switchLanguage: 'English',
    },
  },
} as const

export type UiLang = keyof typeof resources

function applyDocumentLang(lang: string) {
  document.documentElement.lang = lang
  document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr'
}

export function initI18n(lang: UiLang = 'he') {
  if (!i18n.isInitialized) {
    i18n.on('languageChanged', applyDocumentLang)
    void i18n.use(initReactI18next).init({
      resources,
      lng: lang,
      fallbackLng: 'en',
      interpolation: { escapeValue: false },
      initAsync: false,
    })
    applyDocumentLang(lang)
  }
  return i18n
}

export default i18n
