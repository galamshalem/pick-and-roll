import type { Game } from '../api/types';
import { pickLabels, sidesOf, type LabelKind } from '../lib/game';
import { TeamLogo } from './RoundImage';
import { TeamLabels } from './TeamLabels';

interface Props {
  game: Game;
  /** On the first screen, so its logos load at once. */
  isFirst: boolean;
  /** Leaves out every other label. */
  only?: LabelKind;
}

/** Both teams of a picked game, one above the other, with their score. */
export function PickTeams({ game, isFirst, only }: Props) {
  return (
    <p className="pick-teams">
      {sidesOf(game).map(([side, team]) => {
        const score = side === 'home' ? game.home_score : game.away_score;
        const labels = pickLabels(game, side);
        return (
          <span key={side} className="pick-team">
            <TeamLogo team={team} lazy={!isFirst} />
            <span className="team-code" aria-hidden="true">
              {team.abbreviation}
            </span>
            <span className="visually-hidden">{team.name}</span>
            {score !== null && <span className="pick-score">{score}</span>}
            <TeamLabels kinds={only ? labels.filter((kind) => kind === only) : labels} />
          </span>
        );
      })}
    </p>
  );
}
