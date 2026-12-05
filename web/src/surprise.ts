import type { SearchResult } from './api/types'

interface PoolSong {
  lang: 'he' | 'en'
  title: string
  artist: string
}

/**
 * Songs checked against the live server (synced lyrics + chords on ≥ 70% of the lines). Add songs only after
 * checking them the same way, so "Surprise me" never offers a song without chords.
 */
export const SURPRISE_POOL: readonly PoolSong[] = [
  { lang: 'he', title: 'אהבת נעוריי', artist: 'אריק איינשטיין' },
  { lang: 'he', title: 'לו יהי', artist: 'נעמי שמר' },
  { lang: 'he', title: 'על כל אלה', artist: 'נעמי שמר' },
  { lang: 'he', title: 'אני ואתה', artist: 'אריק איינשטיין' },
  { lang: 'he', title: 'סע לאט', artist: 'אריק איינשטיין' },
  { lang: 'he', title: 'יושב על הגדר', artist: 'אריק איינשטיין' },
  { lang: 'he', title: 'שיר לשלום', artist: 'להקת הנח"ל' },
  { lang: 'he', title: 'אין לי ארץ אחרת', artist: 'גלי עטרי' },
  { lang: 'he', title: 'ירח', artist: 'שלמה ארצי' },
  { lang: 'he', title: 'עוף גוזל', artist: 'אריק איינשטיין' },
  { lang: 'he', title: 'כשאלוהים אמר בפעם הראשונה', artist: 'מתי כספי' },
  { lang: 'en', title: 'Let It Be', artist: 'The Beatles' },
  { lang: 'en', title: 'Hotel California', artist: 'Eagles' },
  { lang: 'en', title: "Knockin' on Heaven's Door", artist: 'Bob Dylan' },
  { lang: 'en', title: 'Creep', artist: 'Radiohead' },
  { lang: 'en', title: 'Yellow', artist: 'Coldplay' },
  { lang: 'en', title: 'Viva La Vida', artist: 'Coldplay' },
  { lang: 'en', title: 'Fix You', artist: 'Coldplay' },
  { lang: 'en', title: 'Perfect', artist: 'Ed Sheeran' },
  { lang: 'en', title: 'Thinking Out Loud', artist: 'Ed Sheeran' },
  { lang: 'en', title: 'Imagine', artist: 'John Lennon' },
  { lang: 'en', title: 'Stand By Me', artist: 'Ben E. King' },
  { lang: 'en', title: 'Wonderful Tonight', artist: 'Eric Clapton' },
  { lang: 'en', title: 'Tears in Heaven', artist: 'Eric Clapton' },
  { lang: 'en', title: 'Riptide', artist: 'Vance Joy' },
  { lang: 'en', title: 'Someone Like You', artist: 'Adele' },
  { lang: 'en', title: 'Hey There Delilah', artist: "Plain White T's" },
  { lang: 'en', title: 'Let Her Go', artist: 'Passenger' },
  { lang: 'en', title: 'House of the Rising Sun', artist: 'The Animals' },
  { lang: 'en', title: 'Brown Eyed Girl', artist: 'Van Morrison' },
  { lang: 'en', title: 'Zombie', artist: 'The Cranberries' },
  { lang: 'en', title: 'Losing My Religion', artist: 'R.E.M.' },
  { lang: 'en', title: "Free Fallin'", artist: 'Tom Petty' },
  { lang: 'en', title: 'Take Me Home, Country Roads', artist: 'John Denver' },
  { lang: 'en', title: "Blowin' in the Wind", artist: 'Bob Dylan' },
  { lang: 'en', title: 'The Sound of Silence', artist: 'Simon & Garfunkel' },
  { lang: 'en', title: 'Counting Stars', artist: 'OneRepublic' },
  { lang: 'en', title: 'Boulevard of Broken Dreams', artist: 'Green Day' },
  { lang: 'en', title: 'Good Riddance (Time of Your Life)', artist: 'Green Day' },
  { lang: 'en', title: 'Africa', artist: 'Toto' },
  { lang: 'en', title: 'Wake Me Up', artist: 'Avicii' },
  { lang: 'en', title: 'Shallow', artist: 'Lady Gaga' },
  { lang: 'en', title: "Sweet Child O' Mine", artist: "Guns N' Roses" },
  { lang: 'en', title: 'Ring of Fire', artist: 'Johnny Cash' },
]

export const SURPRISE_COUNT = 5

const toResult = (song: PoolSong): SearchResult => ({
  id: `surprise:${song.artist}|${song.title}`,
  title: song.title,
  artist: song.artist,
  lang: song.lang,
  source: 'surprise',
  available: { chords: true, lyrics: 'synced' },
})

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

/**
 * `count` random songs, mostly in the UI language (Hebrew UI: 3 Hebrew + 2 English), skipping the ids in `exclude`
 * (the previous draw) while enough others are left.
 */
export function pickSurprise(
  lang: 'he' | 'en',
  count = SURPRISE_COUNT,
  exclude: ReadonlySet<string> = new Set(),
  random: () => number = Math.random,
): SearchResult[] {
  const fresh = SURPRISE_POOL.filter((s) => !exclude.has(toResult(s).id))
  const pool = fresh.length >= count ? fresh : [...SURPRISE_POOL]
  const own = shuffled(pool.filter((s) => s.lang === lang), random)
  const other = shuffled(pool.filter((s) => s.lang !== lang), random)
  const ownCount = Math.min(own.length, Math.ceil((count * 3) / 5))
  const picked = [...own.slice(0, ownCount), ...other.slice(0, count - ownCount)]
  // Too few of one language: fill up from the other.
  for (const s of [...own.slice(ownCount), ...other.slice(count - ownCount)]) {
    if (picked.length >= count) break
    picked.push(s)
  }
  return shuffled(picked, random).map(toResult)
}
