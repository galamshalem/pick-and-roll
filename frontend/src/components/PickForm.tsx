import { useId } from 'react';
import type { Game, Side } from '../api/types';
import { sidesOf } from '../lib/game';
import { PickRing } from './TeamMark';

interface Props {
  game: Game;
  choice: Side | null;
  saving: boolean;
  tipoffPassed: boolean;
  onChoose: (side: Side) => void;
  onLock: (side: Side) => void;
}

export function PickForm({ game, choice, saving, tipoffPassed, onChoose, onLock }: Props) {
  const name = useId();
  const hintId = useId();

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (choice && !saving) onLock(choice);
      }}
    >
      <fieldset className="matchup" disabled={saving}>
        <legend className="visually-hidden">Who wins?</legend>
        {sidesOf(game).map(([side, team]) => (
          <label key={side} className="team team-choice">
            <input
              type="radio"
              className="visually-hidden"
              name={name}
              value={side}
              checked={choice === side}
              onChange={() => onChoose(side)}
            />
            <span className="team-code" aria-hidden="true">
              {team.abbreviation}
              {choice === side && <PickRing />}
            </span>
            <span className="team-name">{team.name}</span>
            <span className="team-record">
              <span className="visually-hidden">Record: </span>
              {team.wins}-{team.losses}
            </span>
          </label>
        ))}
        <span className="versus" aria-hidden="true">
          {game.neutral_site ? 'vs' : 'at'}
        </span>
      </fieldset>
      <button
        type="submit"
        className="button button-lock"
        disabled={!choice || saving}
        aria-describedby={hintId}
      >
        {saving ? 'Locking in…' : choice ? `Lock in ${game[choice].name}` : 'Lock in'}
      </button>
      <p id={hintId} className="card-hint">
        {tipoffPassed
          ? 'Tip-off time has passed, so this game may already be closed for picks.'
          : choice
            ? "Not saved yet. Lock in is final: you can't change it afterwards."
            : 'Choose the team you think will win.'}
      </p>
    </form>
  );
}
