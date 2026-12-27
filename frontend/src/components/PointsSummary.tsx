import type { PicksPage } from '../api/types';
import { formatCount } from '../lib/botReport';
import { WORTH } from '../lib/points';

type Sources = PicksPage['sources'];

const KINDS: { key: keyof Sources; name: string; worth: number }[] = [
  {
    key: 'correct_picks',
    name: 'Correct picks',
    worth: WORTH.correct,
  },
  {
    key: 'upsets',
    name: 'Upset bonuses',
    worth: WORTH.upset,
  },
  {
    key: 'heat_checks',
    name: 'Heat Checks',
    worth: WORTH.heatCheck,
  },
];

/** What the total is made of. The server counts and adds up. */
export function PointsSummary({ sources, total }: { sources: Sources; total: number }) {
  return (
    <section className="board points-summary" aria-labelledby="summary">
      <h2 id="summary">Points summary</h2>
      <table aria-labelledby="summary">
        <thead className="visually-hidden">
          <tr>
            <th scope="col">For</th>
            <th scope="col">Times</th>
            <th scope="col">Points</th>
          </tr>
        </thead>
        <tbody>
          {KINDS.map(({ key, name, worth }) => (
            <tr key={key}>
              <th scope="row">{name}</th>
              <td className="summary-times">
                {formatCount(sources[key].count)} × {worth}
              </td>
              <td>{formatCount(sources[key].points)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={2}>
              Total
            </th>
            <td>{formatCount(total)}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}
