import type { Player } from '../api/types';

// Letters that Unicode doesn't split into a base letter and an accent.
const PLAIN: Record<string, string> = { ł: 'l', ø: 'o', đ: 'd', ð: 'd', ı: 'i', ß: 'ss', æ: 'ae' };

/** Lower case, without accents, apostrophes or dots. */
function simplify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\p{M}'’‘ʼ`´.]/gu, '')
    .replace(/[łøđðıßæ]/g, (letter) => PLAIN[letter]!);
}

const HYPHENS = /[-‐‑–]/g;

/** The words to look for. None means there is nothing to search for. */
export function searchWords(query: string): string[] {
  return simplify(query)
    .replace(HYPHENS, ' ')
    .split(/[\s,]+/)
    .filter(Boolean);
}

/** Every word must be somewhere in the name, in any order. */
export function matchesName({ name }: Player, words: string[]): boolean {
  const simple = simplify(name);
  // "Lowry-Vance" is found as "lowry vance" and as "lowryvance".
  const text = `${simple.replace(HYPHENS, ' ')} ${simple.replace(HYPHENS, '')}`;
  return words.every((word) => text.includes(word));
}
