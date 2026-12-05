import { alignChordsToLyrics, parseChordPro, parseLrc } from '@chordear/core'
import type { Api, Candidates, SongData } from './types'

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

/** Alternatives offered by the demo helper search. */
export const demoCandidates: Candidates = {
  chords: [
    {
      id: 'demo-tab4u',
      source: 'tab4u',
      title: demoSong.title,
      artist: demoSong.artist,
      url: 'https://www.tab4u.com/',
      rating: 4.5,
      votes: 12,
    },
    { id: 'demo-nagnu', source: 'nagnu', title: demoSong.title, artist: demoSong.artist, url: 'https://nagnu.co.il/' },
  ],
  lyrics: [
    { id: 'demo-lrclib-1', source: 'lrclib', title: demoSong.title, artist: demoSong.artist, durationMs: 30_000, synced: true },
    { id: 'demo-lrclib-2', source: 'lrclib', title: demoSong.title, artist: demoSong.artist, synced: false },
  ],
}

/** Offline stand-in until the backend functions are deployed. */
export const demoApi: Api = {
  async recognize() {
    return { title: demoSong.title, artist: demoSong.artist, durationMs: demoSong.durationMs, offsetMs: 0 }
  },
  async getSong(query) {
    if (!query.chordsId && !query.lyricsId) return demoSong
    const chords = demoCandidates.chords.find((c) => c.id === query.chordsId)
    return {
      ...demoSong,
      sources: {
        ...demoSong.sources,
        ...(chords ? { chords: chords.source, chordsUrl: chords.url } : {}),
        ...(query.lyricsId ? { lyrics: 'lrclib', lyricsId: query.lyricsId } : {}),
      },
    }
  },
  async search() {
    return [
      {
        id: 'demo-1',
        title: demoSong.title,
        artist: demoSong.artist,
        album: 'דמו',
        durationMs: demoSong.durationMs,
        lang: 'he',
        source: 'itunes',
        available: { chords: true, lyrics: 'synced' },
      },
    ]
  },
  async candidates() {
    return demoCandidates
  },
  async video() {
    return { provider: 'youtube', id: 'demo-video', title: demoSong.title, channel: demoSong.artist, durationMs: demoSong.durationMs }
  },
  async videos() {
    return [
      { provider: 'youtube', id: 'demo-video', title: demoSong.title, channel: demoSong.artist, durationMs: demoSong.durationMs },
      { provider: 'youtube', id: 'demo-live01', title: `${demoSong.title} (Live)`, channel: demoSong.artist, durationMs: 300_000 },
    ]
  },
}
