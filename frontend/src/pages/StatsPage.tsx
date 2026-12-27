import { Link } from 'react-router';
import { getMyStats } from '../api/client';
import { describeError } from '../api/errors';
import type { BestTeam as BestTeamData, Stats } from '../api/types';
import { ErrorNotice } from '../components/ErrorNotice';
import { Loading } from '../components/Loading';
import { TeamLogo } from '../components/RoundImage';
import { WayBack } from '../components/WayBack';
import { formatCount } from '../lib/botReport';
import { comparePercents, describeHeat, describeLead, finished, percent } from '../lib/stats';
import { useLoad } from '../lib/useLoad';
import { useVisibleRefresh } from '../lib/useVisibleRefresh';
import { FROM_STATS, useMarkPlace, useReturnToPlace } from '../lib/wayBack';

const REFRESH_MS = 5 * 60_000;
const BEST_TEAM = 'best-team-link';

export function StatsPage() {
  const { data: stats, error, refresh } = useLoad(getMyStats);
  // The numbers change with every finished game.
  useVisibleRefresh(refresh, REFRESH_MS);
  // Coming back from the best team.
  useReturnToPlace(stats !== undefined);

  return (
    <>
      <title>My stats | Pick & Roll</title>
      <div className="hero">
        <WayBack first={{ path: '/picks', label: 'My picks' }} firstOnly />
        <h1>My stats</h1>
        <p className="hero-date">Only finished games count.</p>
      </div>

      {!stats && error === null && <Loading label="Loading your stats" />}
      {!stats && error !== null && <ErrorNotice error={error} onRetry={() => void refresh()} />}
      {stats && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>This page may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}

      {stats && finished(stats.me) === 0 && (
        <div className="notice">
          <h2>No finished picks yet</h2>
          <p>
            Your stats start with the first game you picked that ends. Then you see how often you
            are right, your streaks, and how you do against the Sixth Man.
          </p>
          <Link className="button" to="/">
            Pick a winner
          </Link>
        </div>
      )}
      {stats && finished(stats.me) > 0 && (
        <div className="stats">
          <MyRecord me={stats.me} />
          <Versus games={stats.same_games} />
          <Streaks current={stats.current_streak} best={stats.best_streak} />
          <BestTeam team={stats.best_team} />
        </div>
      )}
    </>
  );
}

function MyRecord({ me }: { me: Stats['me'] }) {
  const count = finished(me);
  return (
    <section className="board" aria-labelledby="my-record">
      <h2 id="my-record">My record</h2>
      <p>
        <span className="stats-big">{percent(me)}</span> <b>correct</b>
      </p>
      <p>
        Right in {formatCount(me.correct)} of {formatCount(count)} finished{' '}
        {count === 1 ? 'pick' : 'picks'}
      </p>
      <p>
        <b>{formatCount(me.points)}</b> {me.points === 1 ? 'point' : 'points'}
      </p>
    </section>
  );
}

function Versus({ games }: { games: Stats['same_games'] }) {
  const { me, bot } = games;
  const count = finished(me);
  const [mine, its] = comparePercents(me, bot);
  return (
    <section className="board" aria-labelledby="versus">
      <h2 id="versus">You vs. the Sixth Man</h2>
      {count === 0 ? (
        <p>
          There is nothing to compare yet. Only finished games that you both picked count, and the
          Sixth Man had no pick for yours.
        </p>
      ) : (
        <>
          <p>
            <b>{describeLead(games)}</b>
          </p>
          <table className="duel" aria-labelledby="versus">
            <thead>
              <tr>
                <td />
                <th scope="col">You</th>
                <th scope="col">Sixth Man</th>
              </tr>
            </thead>
            <tbody>
              <tr className="duel-percent">
                <th scope="row">Correct</th>
                <td>{mine}</td>
                <td>{its}</td>
              </tr>
              <tr>
                <th scope="row">Right</th>
                <td>{formatCount(me.correct)}</td>
                <td>{formatCount(bot.correct)}</td>
              </tr>
              <tr>
                <th scope="row">Wrong</th>
                <td>{formatCount(me.wrong)}</td>
                <td>{formatCount(bot.wrong)}</td>
              </tr>
              <tr>
                <th scope="row">Points</th>
                <td>{formatCount(me.points)}</td>
                <td>{formatCount(bot.points)}</td>
              </tr>
            </tbody>
          </table>
          <p className="small-print">
            From {formatCount(count)} finished {count === 1 ? 'game' : 'games'}. Only games you both
            picked count, so these numbers can differ from your record and from a league.
          </p>
        </>
      )}
    </section>
  );
}

function Streaks({ current, best }: { current: number; best: number }) {
  const heat = describeHeat(current);
  return (
    <section className="board" aria-labelledby="streaks">
      <h2 id="streaks">Correct picks in a row</h2>
      <dl className="streaks">
        <div>
          <dt>Current streak</dt>
          <dd>{formatCount(current)}</dd>
        </div>
        <div>
          <dt>Best streak</dt>
          <dd>{formatCount(best)}</dd>
        </div>
      </dl>
      <p className={heat.isOn ? 'heat-on' : undefined}>
        {heat.isOn && <b>Heat Check is on! </b>}
        {heat.text}
      </p>
    </section>
  );
}

function BestTeam({ team }: { team: BestTeamData | null }) {
  const markPlace = useMarkPlace();
  return (
    <section className="board" aria-labelledby="best-team">
      <h2 id="best-team">Best team</h2>
      {team === null ? (
        <p>
          None yet. It takes 3 finished games in which you picked the same team to win, and at least
          one of them right.
        </p>
      ) : (
        <>
          <div className="best-team">
            <TeamLogo team={team} />
            <div>
              <Link
                id={BEST_TEAM}
                to={`/teams/${encodeURIComponent(team.id)}`}
                state={FROM_STATS}
                onClick={markPlace(BEST_TEAM)}
              >
                {team.name}
              </Link>
              <p>
                Right {formatCount(team.correct)} of {formatCount(team.correct + team.wrong)}
              </p>
            </div>
          </div>
          <p className="small-print">
            The team you are right about most often when you pick it to win, from 3 finished picks.
          </p>
        </>
      )}
    </section>
  );
}
