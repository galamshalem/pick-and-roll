import type { PicksPage } from '../api/types';
import { formatCount } from '../lib/botReport';
import { WORTH } from '../lib/points';

type Sources = PicksPage['sources'];

const KINDS: { key: keyof Sources; name: string; what: string; worth: number }[] = [
  {
    key: 'correct_picks',
    name: 'Correct picks',
    what: 'Your team won.',
    worth: WORTH.correct,
  },
  {
    key: 'upsets',
    name: 'Upset bonuses',
    what: 'It won, and the Sixth Man gave it less than 40%.',
    worth: WORTH.upset,
  },
  {
    key: 'heat_checks',
    name: 'Heat Checks',
    what: 'Your 3rd correct pick in a row, and every one after it.',
    worth: WORTH.heatCheck,
  },
];

/** Where the points of all picks came from. The server counts and adds up. */
export function PointSources({ sources, total }: { sources: Sources; total: number }) {
  return (
    <section className="board sources" aria-labelledby="sources">
      <h2 id="sources">How you got your points</h2>
      <table aria-labelledby="sources">
        <thead className="visually-hidden">
          <tr>
            <th scope="col">For</th>
            <th scope="col">Times</th>
            <th scope="col">Points</th>
          </tr>
        </thead>
        <tbody>
          {KINDS.map(({ key, name, what, worth }) => (
            <tr key={key}>
              <th scope="row">
                {name} <small>{what}</small>
              </th>
              <td className="sources-times">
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
