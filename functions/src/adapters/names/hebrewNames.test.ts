import { describe, expect, it, vi } from 'vitest';
import { createHebrewNameFinder, pickHebrewTitle, wikidataHebrewArtist } from './hebrewNames';

const yareach = { title: 'Yareach', artist: 'Shlomo Artzi', lang: 'en' as const };
const listing = [
  { title: 'תתארו לכם', artist: 'שלמה ארצי' },
  { title: 'ירח', artist: 'שלמה ארצי' },
  { title: 'ירח', artist: 'זמר אחר לגמרי' },
];

describe('pickHebrewTitle', () => {
  it("picks the artist's song that sounds like the transliterated title", () => {
    expect(pickHebrewTitle(listing, 'Yareach', 'שלמה ארצי')).toEqual({ title: 'ירח', artist: 'שלמה ארצי' });
    expect(pickHebrewTitle(listing, 'Tarzan', 'שלמה ארצי')).toBeNull();
  });

  it('takes a translated title ("Beautiful Days" = "ימים יפים") only when the lyrics are the same song', () => {
    const words = ['שורה ראשונה של השיר', 'ושורה שנייה בא', 'שורה שלישית כאן', 'ורביעית'];
    const songs = [
      { title: 'שיר אחר', artist: 'שלמה ארצי', lines: ['משהו אחר לגמרי', 'גם זה לא', 'וגם לא זה'] },
      { title: 'ימים יפים', artist: 'שלמה ארצי', lines: ['שורה ראשונה של השיר', 'ושורה שניה בא', 'שורה שלישית כאן!', 'ורביעית'] },
      { title: 'ימים יפים', artist: 'זמר אחר לגמרי', lines: words },
    ];
    expect(pickHebrewTitle(songs, 'Beautiful Days', 'שלמה ארצי', words)).toEqual({ title: 'ימים יפים', artist: 'שלמה ארצי' });
    // Without the words a translated title can't be told.
    expect(pickHebrewTitle(songs, 'Beautiful Days', 'שלמה ארצי')).toBeNull();
    expect(pickHebrewTitle(songs, 'Beautiful Days', 'שלמה ארצי', ['שורה ראשונה של השיר', 'אבל המשך שונה', 'לגמרי שונה', 'ממש'])).toBeNull();
  });
});

describe('createHebrewNameFinder', () => {
  it('finds the Hebrew artist once (cached) and the title in the listings; skips Hebrew queries', async () => {
    const findArtist = vi.fn(async () => 'שלמה ארצי');
    const failing = vi.fn(async () => Promise.reject(new Error('down')));
    const find = createHebrewNameFinder({ listSongs: [failing, async () => listing], findArtist });
    expect(await find(yareach)).toEqual({ title: 'ירח', artist: 'שלמה ארצי' });
    expect(await find({ ...yareach, title: 'Tetaru Lachem' })).toEqual({ title: 'תתארו לכם', artist: 'שלמה ארצי' });
    expect(findArtist).toHaveBeenCalledTimes(1);
    expect(await find({ ...yareach, title: 'ירח' })).toBeNull();
    expect(await createHebrewNameFinder({ listSongs: [async () => listing], findArtist: async () => null })(yareach)).toBeNull();
    // The words found for the asked names reach the listing check (translated title).
    const lines = ['א ב ג ד', 'ה ו ז ח', 'ט י כ ל'];
    const withWords = createHebrewNameFinder({ listSongs: [async () => [{ title: 'ימים יפים', artist: 'שלמה ארצי', lines }]], findArtist });
    expect(await withWords({ ...yareach, title: 'Beautiful Days' }, lines)).toEqual({ title: 'ימים יפים', artist: 'שלמה ארצי' });
  });
});

describe('wikidataHebrewArtist', () => {
  const json = (body: unknown) => new Response(JSON.stringify(body));
  it('returns the Hebrew label of the matching artist entity, skipping albums and other-sounding labels', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) =>
      String(url).includes('wbsearchentities')
        ? json({ search: [{ id: 'Q2' }, { id: 'Q3' }, { id: 'Q1' }] })
        : json({
            entities: {
              Q1: { labels: { he: { value: 'שלמה ארצי' } }, claims: { P31: [{ mainsnak: { datavalue: { value: { id: 'Q5' } } } }] } },
              Q2: { labels: { he: { value: 'שלמה ארצי (אלבום)' } }, claims: { P31: [{ mainsnak: { datavalue: { value: { id: 'Q482994' } } } }] } },
              Q3: { labels: { he: { value: 'משה כהן' } }, claims: { P31: [{ mainsnak: { datavalue: { value: { id: 'Q5' } } } }] } },
            },
          }),
    );
    expect(await wikidataHebrewArtist('Shlomo Artzi', { fetchFn })).toBe('שלמה ארצי');
    expect(String(fetchFn.mock.calls[0]![0])).toContain('search=Shlomo+Artzi');
  });
});
