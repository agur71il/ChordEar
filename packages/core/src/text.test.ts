import { describe, expect, it } from 'vitest';
import { cleanArtist, cleanSongTitle, containsHebrew, detectDirection, detectLang, normalizeText, soundKey, soundSimilarity } from './text';

describe('soundSimilarity', () => {
  it.each([
    ['Shlomo Artzi', 'שלמה ארצי'],
    ['Arik Einstein', 'אריק איינשטיין'],
    ['Yareach', 'ירח'],
    ['Al Kol Ele', 'על כל אלה'],
    ['Hadag Nahash', 'הדג נחש'],
    ['Matti Caspi', 'מתי כספי'],
  ])('matches %s with its Hebrew spelling', (latin, hebrew) => {
    expect(soundKey(latin)).toBe(soundKey(hebrew));
    expect(soundSimilarity(latin, hebrew)).toBe(1);
  });

  it('tells different names apart', () => {
    expect(soundSimilarity('Radiohead', 'הכוכב הבא & אור כהן')).toBeLessThan(0.45);
    expect(soundSimilarity('Shlomo Artzi', 'אריק איינשטיין')).toBeLessThan(0.45);
    expect(soundSimilarity('', 'ירח')).toBe(0);
  });
});

describe('detectDirection', () => {
  it.each([
    ['שלום עולם', 'rtl'],
    ['Hello world', 'ltr'],
    ['', 'ltr'],
    ['123 !?', 'ltr'],
    ['אני אוהב rock', 'rtl'],
    ['I love the word שיר', 'ltr'],
    ['Am F C G', 'ltr'],
  ] as const)('%j -> %s', (text, expected) => {
    expect(detectDirection(text)).toBe(expected);
  });
});

describe('containsHebrew / detectLang', () => {
  it('detects any Hebrew letter', () => {
    expect(containsHebrew('Song - שיר')).toBe(true);
    expect(containsHebrew('Song')).toBe(false);
    expect(detectLang('Song - שיר')).toBe('he');
    expect(detectLang('Song')).toBe('en');
  });
});

describe('normalizeText', () => {
  it('strips niqqud, punctuation and case', () => {
    expect(normalizeText('שָׁלוֹם, עוֹלָם!')).toBe('שלום עולם');
    expect(normalizeText("  Don't   STOP  ")).toBe('don t stop');
    expect(normalizeText('Café')).toBe('cafe');
  });
});

describe('cleanSongTitle', () => {
  it.each([
    ['More Than A Woman (From "Saturday Night Fever" Soundtrack)', 'More Than A Woman'],
    ['Hey Jude - Remastered 2015', 'Hey Jude'],
    ['Yesterday [Remastered 2009]', 'Yesterday'],
    ['Shallow (Radio Edit)', 'Shallow'],
    ['Señorita (feat. Camila Cabello)', 'Señorita'],
    ['Hallelujah (Live) - 2019 Remaster', 'Hallelujah'],
    ['ירושלים של זהב (מתוך הסרט)', 'ירושלים של זהב'],
    ['שיר לשלום - גרסה חדשה', 'שיר לשלום'],
  ])('%s -> %s', (input, expected) => {
    expect(cleanSongTitle(input)).toBe(expected);
  });

  it.each([
    "(I Can't Get No) Satisfaction",
    'Hotel California',
    'Smells Like Teen Spirit',
    'Who Says (You Can\'t Go Home)',
    'Rock - Paper - Scissors',
  ])('keeps meaningful titles: %s', (title) => {
    expect(cleanSongTitle(title)).toBe(title);
  });

  it('never returns an empty title', () => {
    expect(cleanSongTitle('(Live)')).toBe('(Live)');
  });
});

describe('cleanArtist', () => {
  it.each([
    ['Shawn Mendes feat. Camila Cabello', 'Shawn Mendes'],
    ['Lady Gaga (ft. Bradley Cooper)', 'Lady Gaga'],
    ['Bee Gees', 'Bee Gees'],
    ['שלמה ארצי', 'שלמה ארצי'],
  ])('%s -> %s', (input, expected) => {
    expect(cleanArtist(input)).toBe(expected);
  });
});