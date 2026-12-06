import type { Source } from '@chordear/core';

/** Result of every chords adapter. `chordPro` is normalized ChordPro text (see @chordear/core). */
export interface ChordsResult {
  chordPro: string;
  /** Page the chords came from (for attribution / "open source" link). */
  url: string;
  title?: string;
  artist?: string;
  /** Key as written on the source, if given. */
  key?: string;
  /** Capo suggested by the source, if given. */
  capo?: number;
}

export type ChordsSourceId = 'tab4u' | 'nagnu' | 'ultimate-guitar' | 'e-chords' | 'tavimlekulam' | 'unichord' | 'tabs4acoustic';

/** One search hit of a chord site (for the user-facing candidate list). */
export interface ChordsSearchHit {
  title: string;
  artist: string;
  url: string;
  rating?: number;
  votes?: number;
}

/** Chord site adapter: automatic lookup (`fetch`) plus the pieces for a manual pick. */
export interface ChordsSource extends Source<ChordsResult> {
  id: ChordsSourceId;
  /** Raw search hits for free text, in the site's order. Throws SourceError on failures. */
  searchCandidates(query: string): Promise<ChordsSearchHit[]>;
  /** Loads one sheet by URL; rejects URLs that are not on this site's hosts. */
  fetchByUrl(url: string): Promise<ChordsResult | null>;
}
