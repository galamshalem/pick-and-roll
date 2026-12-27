/** As many as there are --badge-… colors in index.css. */
export const BADGE_COLORS = 6;

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
// What a reader sees as one character: an emoji of several parts stays whole.
const charactersOf = (text: string) => [...graphemes.segment(text)].map(({ segment }) => segment);

/** The first letters of the first two words. A name without letters gives its first character. */
export function badgeLetters(name: string): string {
  const letters = name
    .split(/\s+/)
    .map((word) => charactersOf(word).find((character) => /[\p{L}\p{N}]/u.test(character)))
    .filter((letter) => letter !== undefined)
    .slice(0, 2)
    .map(capital);
  return letters.length > 0 ? letters.join('') : (charactersOf(name.trim())[0] ?? '');
}

/** Some letters have no single capital: ß would become SS. */
function capital(letter: string): string {
  const upper = letter.toUpperCase();
  return charactersOf(upper).length === 1 ? upper : letter;
}
