import { useId, useRef, useState } from 'react';
import { createLeague, joinLeague } from '../api/client';
import type { League } from '../api/types';
import { inviteCodeProblem, leagueNameProblem } from '../lib/leagues';
import { LeagueForm } from './LeagueForm';
import { Modal } from './Modal';
import { ModalTitle } from './ModalTitle';

type Choice = 'create' | 'join';

const CHOICES: [Choice, string][] = [
  ['create', 'Create a league'],
  ['join', 'Join a league'],
];

/** The round +, and the window it opens. */
export function AddLeague({ onDone }: { onDone: (league: League) => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="add-league"
        aria-label="Create or join a league"
        aria-haspopup="dialog"
        onClick={() => setIsOpen(true)}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M10 3v14M3 10h14" />
        </svg>
      </button>
      {isOpen && (
        <AddLeagueDialog
          onDone={onDone}
          onClose={() => {
            buttonRef.current?.focus();
            setIsOpen(false);
          }}
        />
      )}
    </>
  );
}

function AddLeagueDialog(props: { onDone: (league: League) => void; onClose: () => void }) {
  const [choice, setChoice] = useState<Choice>('create');
  const [isSending, setIsSending] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Not the text box: on a phone its keyboard would hide that there is a choice.
  const firstRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const shared = { onDone: props.onDone, onSending: setIsSending };

  return (
    <Modal
      dialogRef={dialogRef}
      focusRef={firstRef}
      isSending={isSending}
      closesOutside
      className="add-dialog"
      aria-labelledby={id}
      onClose={props.onClose}
    >
      <ModalTitle id={id} dialogRef={dialogRef} isSending={isSending}>
        Create or join a league
      </ModalTitle>
      <fieldset className="add-choices" disabled={isSending}>
        <legend className="visually-hidden">What do you want to do?</legend>
        {CHOICES.map(([value, label], index) => (
          <label key={value}>
            <input
              ref={index === 0 ? firstRef : undefined}
              type="radio"
              className="visually-hidden"
              name={`${id}-choice`}
              checked={choice === value}
              onChange={() => setChoice(value)}
            />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>
      {/* Both stay, so what was typed is still there after switching. */}
      <div hidden={choice !== 'create'}>
        <LeagueForm
          label="League name"
          name="name"
          hint="Up to 50 characters. You get a code for your friends."
          button="Create league"
          busy="Creating…"
          check={leagueNameProblem}
          send={createLeague}
          {...shared}
        />
      </div>
      <div hidden={choice !== 'join'}>
        <LeagueForm
          label="Code"
          name="invite_code"
          hint="8 letters and digits. Capitals, spaces and hyphens don't matter."
          button="Join league"
          busy="Joining…"
          check={inviteCodeProblem}
          send={joinLeague}
          {...shared}
        />
      </div>
    </Modal>
  );
}
