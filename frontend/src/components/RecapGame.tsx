import { Link } from 'react-router';
import type { Game, GameDetails, GameRecap, Side } from '../api/types';
import { gameTitle, isMoving, sidesOf } from '../lib/game';
import { gameLine } from '../lib/gameLine';
import { eventLines, periodName, periodWords, scoreOf, statLine } from '../lib/recap';
import { gameAnchor, gamePath, playerPath, useLinkFromRecap } from '../lib/wayBack';
import { PlayerPhoto, TeamLogo } from './RoundImage';

interface Props {
  recap: GameRecap;
  /** The day on the page, for the way back. */
  date: string;
  /** Images on the first screen load at once. */
  isFirst: boolean;
}

/** One game that is on or over: the score by quarter, the best players and what was unusual. */
export function RecapGame({ recap: { game, details }, date, isFirst }: Props) {
  const link = useLinkFromRecap(date);
  const lines = details ? eventLines(details.events, game) : [];

  return (
    <article className="board recap-game" aria-label={gameTitle(game)}>
      <h2>
        <Link {...link(gameAnchor(game.id), gamePath(game))}>{gameTitle(game)}</Link>
      </h2>
      <Scores game={game} periods={details?.periods ?? []} isFirst={isFirst} />
      {game.status === 'live' && <p className="recap-note">Still playing</p>}
      {game.status === 'final' && !details && (
        <p className="recap-note">The details are not here yet.</p>
      )}
      {details && (
        <div className="recap-part">
          <h3>Best players</h3>
          <ul className="recap-best">
            <Best best={details.away_best} side="away" {...{ game, date, isFirst }} />
            <Best best={details.home_best} side="home" {...{ game, date, isFirst }} />
          </ul>
        </div>
      )}
      {/* Without any it says nothing: a small injury may be missing. */}
      {lines.length > 0 && (
        <div className="recap-part">
          <h3>Unusual events</h3>
          <ul className="recap-events">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

interface ScoresProps {
  game: Game;
  /** Empty while we only know the score. */
  periods: GameDetails['periods'];
  isFirst: boolean;
}

function Scores({ game, periods, isFirst }: ScoresProps) {
  return (
    <table
      className="recap-scores"
      data-overtimes={periods.length > 5 ? 'many' : periods.length === 5 ? 'one' : undefined}
    >
      <caption className="visually-hidden">
        {periods.length > 0 ? 'Points in each quarter' : 'Score'}
      </caption>
      <thead>
        <tr>
          <th scope="col">
            <span className="visually-hidden">Team</span>
          </th>
          {periods.map((_, index) => (
            <th key={index} scope="col">
              <span aria-hidden="true">{periodName(index + 1)}</span>
              <span className="visually-hidden">{periodWords(index + 1)}</span>
            </th>
          ))}
          <th scope="col">{game.status === 'live' ? 'Score' : 'Total'}</th>
        </tr>
      </thead>
      <tbody>
        {sidesOf(game).map(([side, team]) => (
          <tr key={side} className={game.winner === side ? 'recap-winner' : undefined}>
            <th scope="row">
              <span className="recap-team">
                <TeamLogo team={team} lazy={!isFirst} />
                <span aria-hidden="true">{team.abbreviation}</span>
                <span className="visually-hidden">{team.name}</span>
                {game.winner === side && <span className="label label-winner">Won</span>}
              </span>
            </th>
            {periods.map((period, index) => (
              <td key={index}>{period[side]}</td>
            ))}
            <td>{scoreOf(game, side) ?? '–'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface BestProps {
  best: GameDetails['home_best'];
  side: Side;
  game: Game;
  date: string;
  isFirst: boolean;
}

function Best({ best, side, game, date, isFirst }: BestProps) {
  const link = useLinkFromRecap(date);
  const { player } = best;
  return (
    <li>
      <PlayerPhoto player={player} lazy={!isFirst} />
      <p>
        {player.has_page ? (
          <Link {...link(`${gameAnchor(game.id)}-${side}`, playerPath(player.id))}>
            {player.name}
          </Link>
        ) : (
          <b>{player.name}</b>
        )}{' '}
        <span className="recap-of">{game[side].name}</span>
        <span className="recap-stats">{statLine(best)}</span>
      </p>
    </li>
  );
}

/** A game without a result: only what became of it. */
export function RecapLine({ game, date, now }: { game: Game; date: string; now: number }) {
  const link = useLinkFromRecap(date);
  const { state } = gameLine(game, now);
  const isAhead = game.status === 'scheduled' && !isMoving(game);
  return (
    <li>
      <Link {...link(gameAnchor(game.id), gamePath(game))}>{gameTitle(game)}</Link>{' '}
      <span>{isAhead ? `Not started, tip-off ${state}` : state}</span>
    </li>
  );
}
