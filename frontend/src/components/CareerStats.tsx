import { useState, type ReactNode } from 'react';
import type { Career, CareerStats as Stats } from '../api/types';
import { playedFor, seasonRows } from '../lib/career';
import { STATS } from '../lib/roster';
import { StatValue } from './StatValue';

const KINDS = [
  { value: 'regular_season', label: 'Regular season', empty: 'No regular-season games yet.' },
  { value: 'playoffs', label: 'Playoffs', empty: 'No playoff games yet.' },
] as const;

const BOTH = [
  { key: 'points', label: 'Points' },
  { key: 'rebounds', label: 'Rebounds' },
  { key: 'assists', label: 'Assists' },
  { key: 'steals', label: 'Steals' },
  { key: 'blocks', label: 'Blocks' },
] as const;

const count = (value: number) => value.toLocaleString('en-US');

export function CareerStats({ career }: { career: Career }) {
  const [shown, setShown] = useState<(typeof KINDS)[number]['value']>('regular_season');
  const { label, empty } = KINDS.find(({ value }) => value === shown)!;
  const { averages, totals, seasons } = career[shown];

  return (
    <section className="board career-stats" aria-labelledby="stats">
      <h2 id="stats">Stats</h2>
      <fieldset className="stats-switch">
        <legend className="visually-hidden">Which games</legend>
        {KINDS.map(({ value, label }) => (
          <label key={value}>
            <input
              type="radio"
              name="stats"
              checked={value === shown}
              onChange={() => setShown(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {!averages && seasons.length === 0 && <p className="quiet">{empty}</p>}
      {averages && totals && <WholeCareer averages={averages} totals={totals} label={label} />}
      {seasons.length > 0 && <Seasons seasons={seasons} label={label} />}
    </section>
  );
}

function WholeCareer({
  averages,
  totals,
  label,
}: {
  averages: NonNullable<Stats['averages']>;
  totals: NonNullable<Stats['totals']>;
  label: string;
}) {
  return (
    <div className="whole-career">
      <table>
        <caption>Career, {label.toLowerCase()}</caption>
        <thead>
          <tr>
            <td />
            <th scope="col">Per game</th>
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          {BOTH.map(({ key, label }) => (
            <tr key={key}>
              <th scope="row">{label}</th>
              <td>{averages[key].toFixed(1)}</td>
              <td>{count(totals[key])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="facts">
        <Figure label="Games">{count(totals.games)}</Figure>
        <Figure label="Minutes per game">{averages.minutes.toFixed(1)}</Figure>
        {(['field_goal_pct', 'three_point_pct', 'free_throw_pct'] as const).map((key) => (
          <Figure key={key} label={SHOOTING[key]}>
            <StatValue stat={key} value={averages[key]} />
            {averages[key] !== null && '%'}
          </Figure>
        ))}
        {totals.double_doubles !== null && (
          <Figure label="Double-doubles">{count(totals.double_doubles)}</Figure>
        )}
        {totals.triple_doubles !== null && (
          <Figure label="Triple-doubles">{count(totals.triple_doubles)}</Figure>
        )}
      </dl>
    </div>
  );
}

const SHOOTING = {
  field_goal_pct: 'Field goals',
  three_point_pct: 'Three-pointers',
  free_throw_pct: 'Free throws',
};

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Seasons({ seasons, label }: { seasons: Stats['seasons']; label: string }) {
  return (
    <>
      <h3 id="by-season">Season by season</h3>
      <p className="scroll-hint small-print">Scroll the table sideways for more.</p>
      {/* Only this box scrolls sideways. It takes the focus so that the arrow keys can do it too. */}
      <div className="table-scroll" role="region" aria-labelledby="by-season" tabIndex={0}>
        <table className="seasons">
          <caption className="visually-hidden">Averages per game, {label.toLowerCase()}</caption>
          <thead>
            <tr>
              <th scope="col">Season</th>
              <th scope="col">Team</th>
              {STATS.map(({ key, short, name }) => (
                <th key={key} scope="col" className="number">
                  <span aria-hidden="true">{short}</span>
                  <span className="visually-hidden">{name}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {seasonRows(seasons).map(({ line, team, kind }) => (
              <tr key={`${line.season} ${team}`} className={`season-${kind}`}>
                <th scope="row">
                  {line.season}
                  {/* The team column scrolls away; without this the season looks repeated. */}
                  {kind === 'part' && <small className="played-for"> {playedFor(team)}</small>}
                </th>
                <td>{team}</td>
                {STATS.map(({ key }) => (
                  <td key={key} className="number">
                    <StatValue stat={key} value={line.averages[key]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
