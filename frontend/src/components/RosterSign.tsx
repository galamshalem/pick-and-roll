import type { RosterStatus } from '../api/types';
import { ROSTER_SIGN } from '../lib/roster';

/** Where a team's name stands otherwise. A server from before step 5.4 sends no status: all have a team. */
export function RosterSign({ status = 'on_team' }: { status?: RosterStatus }) {
  const words = ROSTER_SIGN[status];
  return words ? <span className="roster-sign">{words}</span> : null;
}
