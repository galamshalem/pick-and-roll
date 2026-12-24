import { Link } from 'react-router';

export function PointsGuide() {
  return (
    <details className="guide">
      <summary>How points work</summary>
      <dl>
        <div>
          <dt>Correct pick</dt>
          <dd>10</dd>
        </div>
        <div>
          <dt>Upset bonus, when the Sixth Man gave your winner less than a 40% chance</dt>
          <dd>+5</dd>
        </div>
        <div>
          <dt>Heat Check, from your third correct pick in a row</dt>
          <dd>+2</dd>
        </div>
        <div>
          <dt>Wrong pick, or no pick</dt>
          <dd>0</dd>
        </div>
      </dl>
      <p>
        The <Link to="/bot">Sixth Man</Link> is the bot you play against. You see its pick after you
        lock in yours, or after tip-off. It doesn't know who is injured. The{' '}
        <Link to="/teams">team pages</Link> do, and that's your edge.
      </p>
    </details>
  );
}
