import { alignChordsToLyrics, parseChordPro, parseLrc } from '@chordear/core'
import type { Api, SongData } from './types'

// Original placeholder text – not a real song.
const DEMO_LRC = `[00:02.00]שורה ראשונה של השיר
[00:06.00]שורה שנייה כאן מודגשת
[00:10.00]השורה הבאה בתור
[00:14.00]ועוד שורה אחת
[00:18.00]פזמון שחוזר שוב
[00:22.00]שורה שנייה כאן מודגשת
[00:26.00]פזמון שחוזר שוב`

const DEMO_CHORDPRO = `{title: שיר לדוגמה}
{artist: אמן לדוגמה}
[Am]שורה ראשונה [F]של השיר
[C]שורה שנייה כאן [G]מודגשת
[Am]השורה הבאה [Em]בתור
[F]ועוד שורה [G]אחת
{soc}
[C]פזמון שחוזר [G/B]שוב
{eoc}`

export const demoSong: SongData = {
  title: 'שיר לדוגמה',
  artist: 'אמן לדוגמה',
  lang: 'he',
  synced: true,
  durationMs: 30_000,
  lines: alignChordsToLyrics(parseLrc(DEMO_LRC).lines, parseChordPro(DEMO_CHORDPRO)),
  sources: { lyrics: 'demo', chords: 'demo' },
}

/** Offline stand-in until the backend functions are deployed. */
export const demoApi: Api = {
  async recognize() {
    return { title: demoSong.title, artist: demoSong.artist, durationMs: demoSong.durationMs, offsetMs: 0 }
  },
  async getSong() {
    return demoSong
  },
}
