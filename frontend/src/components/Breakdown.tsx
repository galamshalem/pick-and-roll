import type { Pick } from '../api/types';

const HEAT_CHECK = 'Heat Check';

/** What a correct pick earned, part by part. */
export function Breakdown({ pick: { points, streak } }: { pick: Pick }) {
  if (!points || points.total === 0) return null;
  const parts: [string, number][] = [
    ['Correct pick', points.base],
    ['Upset bonus', points.upset],
    [HEAT_CHECK, points.heat_check],
  ];
  return (
    <ul className="breakdown" aria-label="Points">
      {parts
        .filter(([, value]) => value > 0)
        .map(([label, value]) => (
          <li key={label}>
            {label} <b>+{value}</b>
            {label === HEAT_CHECK && streak != null && ` · ${streak} in a row`}
          </li>
        ))}
    </ul>
  );
}
