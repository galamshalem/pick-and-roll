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

/** The name to search in. "Lowry-Vance" is found as "lowry vance" and as "lowryvance". */
function searchText(name: string): string {
  const simple = simplify(name);
  return `${simple.replace(HYPHENS, ' ')} ${simple.replace(HYPHENS, '')}`;
}

/** Every word must be somewhere in the name, in any order. */
export function matchesName({ name }: { name: string }, words: string[]): boolean {
  const text = searchText(name);
  return words.every((word) => text.includes(word));
}

/** The matches in their own order, but first those where a part of the name starts that way. */
export function findPlayers<T extends { name: string }>(players: T[], words: string[]): T[] {
  const found = players.filter((player) => matchesName(player, words));
  const starts = ({ name }: T) => {
    const text = ` ${searchText(name)}`;
    return words.every((word) => text.includes(` ${word}`));
  };
  return [...found.filter(starts), ...found.filter((player) => !starts(player))];
}
