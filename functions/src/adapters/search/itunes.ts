import { getJson, type HttpOptions } from '../../http';

/** One song of the keyless iTunes Search API (`entity=song`). */
export interface ItunesSong {
  trackId: number;
  trackName: string;
  artistName: string;
  collectionName?: string;
  trackTimeMillis?: number;
  artworkUrl100?: string;
  primaryGenreName?: string;
}

const SEARCH_URL = 'https://itunes.apple.com/search';

function isSong(value: unknown): value is ItunesSong {
  const v = value as ItunesSong;
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.trackId === 'number' &&
    typeof v.trackName === 'string' &&
    typeof v.artistName === 'string' &&
    v.trackName.trim() !== ''
  );
}

/** Songs from the `results` of an iTunes search response (malformed entries dropped). */
export function readItunesSongs(body: unknown): ItunesSong[] {
  const results = (body as { results?: unknown } | null)?.results;
  return Array.isArray(results) ? results.filter(isSong) : [];
}

/** Searches one store front (`IL`, `US`, …) for songs. */
export async function searchItunes(term: string, country: string, http: HttpOptions = {}): Promise<ItunesSong[]> {
  const params = new URLSearchParams({ term, entity: 'song', limit: '15', country });
  return readItunesSongs(await getJson<unknown>(`${SEARCH_URL}?${params}`, 'itunes', http));
}

/** 100×100 artwork URL → a sharper 300×300 one (same CDN path scheme). https only. */
export function artworkUrl(song: ItunesSong): string | undefined {
  const url = song.artworkUrl100;
  if (typeof url !== 'string' || !url.startsWith('https://')) return undefined;
  return url.replace(/\/100x100bb\.(jpg|png|webp)$/, '/300x300bb.$1');
}
