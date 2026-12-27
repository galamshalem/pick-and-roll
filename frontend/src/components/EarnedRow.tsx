import { Link, useLocation } from 'react-router';
import type { Game, Pick } from '../api/types';
import { formatCount } from '../lib/botReport';
import { formatGameDate } from '../lib/dates';
import { formatChances, formatPoints, gameTitle } from '../lib/game';
import { useLinkToGame, type WayBackState } from '../lib/wayBack';
import { PickTeams } from './PickTeams';

/** One game on My points, with a line for every bonus. */
export function EarnedRow({ game, isFirst }: { game: Game; isFirst: boolean }) {
  const { pathname, search } = useLocation();
  const link = useLinkToGame(game);
  const { pick } = game;
  // An older backend sends every pick.
  if (!pick?.points?.total) return null;
  const { points } = pick;
  const cameFrom: WayBackState = {
    fromList: { path: `${pathname}${search}#${link.id}`, label: 'My points' },
  };
  const bonuses: [string, number][] = [
    [upsetReason(game, pick), points.upset],
    [heatCheckReason(pick), points.heat_check],
  ];
  const earned = bonuses.filter(([, value]) => value > 0);

  return (
    <li className="pick-row earned-row">
      <p className="pick-when">
        <Link {...link} state={cameFrom}>
          {formatGameDate(game.date, 'short')}
          <span className="visually-hidden">, {gameTitle(game)}</span>
        </Link>
      </p>
      <PickTeams game={game} isFirst={isFirst} only="mine" />
      <p className="earned-total">{formatPoints(points.total)}</p>
      {earned.length > 0 && (
        <ul className="earned-parts" aria-label="Where the points came from">
          <li>
            <span>Correct pick</span> <b>+{points.base}</b>
          </li>
          {earned.map(([reason, value]) => (
            <li key={reason} className="earned-bonus">
              <span>
                <b>Bonus:</b> {reason}
              </span>{' '}
              <b>+{value}</b>
            </li>
          ))}
        </ul>
      )}
      <p className="earned-after">
        Total after this game <b>{formatCount(pick.points_after ?? 0)}</b>
      </p>
    </li>
  );
}

function upsetReason(game: Game, { side }: Pick): string {
  if (!game.bot) return 'an upset';
  const chance = formatChances(game.bot.home_win_probability)[side];
  return `the Sixth Man gave ${game[side].name} only ${chance} (upset)`;
}

function heatCheckReason({ streak }: Pick): string {
  return streak == null ? 'Heat Check' : `${streak} correct picks in a row (Heat Check)`;
}
