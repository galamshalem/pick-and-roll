import { useId, useLayoutEffect, useRef } from 'react';
import type { Game, Side } from '../api/types';
import { sidesOf } from '../lib/game';
import { PlayersLink } from './PlayersLink';
import { TeamLabels } from './TeamLabels';
import { TeamHead, TeamRecord } from './TeamMark';

interface Props {
  game: Game;
  choice: Side | null;
  saving: boolean;
  onChoose: (side: Side) => void;
  onLock: (side: Side) => void;
  /** The form is going away while the keyboard is in it. */
  onFocusLost: () => void;
}

export function PickForm(props: Props) {
  const { game, choice, saving, onChoose, onLock, onFocusLost } = props;
  const name = useId();
  const hintId = useId();
  const formRef = useRef<HTMLFormElement>(null);

  const lastOnFocusLost = useRef(onFocusLost);
  useLayoutEffect(() => {
    lastOnFocusLost.current = onFocusLost;
  });
  useLayoutEffect(() => {
    const form = formRef.current;
    // Runs before the form leaves the page, so the focus is still where it was.
    return () => {
      if (form?.contains(document.activeElement)) lastOnFocusLost.current();
    };
  }, []);

  return (
    <form
      ref={formRef}
      onSubmit={(event) => {
        event.preventDefault();
        if (choice && !saving) onLock(choice);
      }}
    >
      <fieldset className="matchup" disabled={saving}>
        <legend className="visually-hidden">Who wins?</legend>
        {sidesOf(game).map(([side, team]) => (
          // The link is beside the label, not in it, so pressing it doesn't choose the team.
          <div key={side} className="team-side">
            <label className="team-choice">
              <input
                type="radio"
                className="visually-hidden"
                name={name}
                value={side}
                checked={choice === side}
                onChange={() => onChoose(side)}
              />
              <TeamHead team={team} />
              <span className="team-name">{team.name}</span>
              <TeamLabels kinds={choice === side ? ['selected'] : []} />
              <TeamRecord team={team} />
            </label>
            <PlayersLink game={game} side={side} />
          </div>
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
      <p id={hintId} className="card-hint pick-hint">
        {choice
          ? "Not saved yet. Lock in is final: you can't change it afterwards."
          : 'Choose the team you think will win.'}
      </p>
      <p className="card-hint">The Sixth Man can't see injuries.</p>
    </form>
  );
}
