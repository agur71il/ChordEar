import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { capoFromText } from './capo';
import { parseSongPage as parseTab4u } from './tab4u';

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8');

describe('capoFromText', () => {
  it.each([
    ['Capo on the second fret', 2],
    ['Capo 3', 3],
    ['CAPO: IV', 4],
    ['{c: Capo 1}', 1],
    ['capo on fret 5', 5],
    ['קאפו 2', 2],
    ['קאפו על שריג 3', 3],
    ['קאפו בסריג השני', 2],
    ['קאפו: 4', 4],
  ])('%s → %i', (text, capo) => {
    expect(capoFromText(`[G]Some intro\n${text}\n[C]lyrics`)).toBe(capo);
  });

  it.each([['No capo'], ['ללא קאפו'], ['Capo'], ['[Am]a long lyric line that mentions a capo 2 somewhere in the middle of the song text']])(
    'ignores %s',
    (text) => {
      expect(capoFromText(text)).toBeUndefined();
    },
  );
});

describe('tab4u capo', () => {
  const url = 'https://www.tab4u.com/tabs/songs/1.html';

  it('reads the capo line from the song body (as on the live Wonderwall page)', () => {
    const html = fixture('tab4u-song.html').replace(
      /(<div id="songContentTPL"[^>]*>)/,
      '$1<table><tr><td class="song">Capo&nbsp;on&nbsp;the&nbsp;second&nbsp;fret</td></tr></table><br />',
    );
    expect(parseTab4u(html, url).capo).toBe(2);
  });

  it('has no capo when the page does not mention one', () => {
    expect(parseTab4u(fixture('tab4u-song.html'), url)).not.toHaveProperty('capo');
  });
});
