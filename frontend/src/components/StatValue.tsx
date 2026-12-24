import type { Stat } from '../lib/roster';

export function StatValue({ stat, value }: { stat: Stat; value: number | null }) {
  if (value === null) {
    return (
      <>
        <span aria-hidden="true">–</span>
        <span className="visually-hidden">No attempts</span>
      </>
    );
  }
  return stat === 'games' ? value : value.toFixed(1);
}
