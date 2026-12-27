// The people in the demo account's leagues, and what they picked. All made up.
import type { Side } from '../src/api/types';

/** The longest username there can be is among them. */
export const FRIENDS = ['dana_k', 'omer', 'BuzzerBeater_Tamir99'];

/** A game that no friend picked: Bulls vs Bucks. */
const NOBODY = 't-live';

export function friendPick(friend: number, gameId: string, index: number): Side | null {
  if (gameId === NOBODY || (index + friend * 2) % (4 + friend) === 0) return null;
  return (index * 3 + friend) % (3 + friend) === 0 ? 'away' : 'home';
}

export const DEMO_LEAGUES = [
  {
    name: 'Friday night hoops',
    invite_code: 'FRDAYHPS',
    daysAgo: 12,
    friends: [0, 1, 2],
    isMine: true,
  },
  // As long as a name can be, and so new that no game has counted.
  {
    name: 'The Very Serious Office Championship of Winter 26!',
    invite_code: 'NEWSTART',
    daysAgo: 0,
    friends: [2],
    isMine: false,
  },
];

/** Joining with this code answers that the league is full. */
export const FULL_CODE = 'PACKED22';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function inviteCode(n: number): string {
  let code = '';
  for (let rest = 7919 * (n + 1), place = 0; place < 8; place += 1) {
    code += LETTERS[rest % LETTERS.length];
    rest = Math.floor(rest / 3) + 101 * (place + n);
  }
  return code;
}
