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
