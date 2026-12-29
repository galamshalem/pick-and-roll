import { useId, useRef, useState } from 'react';
import { deleteLeague, renameLeague } from '../api/client';
import { describeError } from '../api/errors';
import type { League } from '../api/types';
import { countPeople, leagueNameProblem } from '../lib/leagues';
import { BinIcon, ConfirmDialog } from './ConfirmDialog';
import { LeagueBadge } from './LeagueBadge';
import { LeagueForm } from './LeagueForm';
import { Modal } from './Modal';
import { ModalTitle } from './ModalTitle';
import { PhotoInput } from './PhotoInput';

interface Props {
  league: League;
  onRenamed: (league: League) => void;
  /** Another window takes the place of this one: a photo was chosen, or null to look at the picture. */
  onPicture: (photo: File | null) => void;
  /** The same, to confirm. */
  onDelete: () => void;
  /** True when the page deals with this error, and closes the window. */
  onProblem: (error: unknown) => boolean;
  onClose: () => void;
}

/** Everything the manager of a league can do. */
export function ManageDialog(props: Props) {
  const { league, onRenamed, onPicture, onDelete, onProblem, onClose } = props;
  // An older backend sends no picture, and can't keep one either.
  const { picture_url }: Partial<League> = league;
  const [isSending, setIsSending] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Not the text box: on a phone its keyboard would hide the rest.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();

  return (
    <Modal
      dialogRef={dialogRef}
      focusRef={titleRef}
      isSending={isSending}
      closesOutside
      className="manage"
      aria-labelledby={id}
      onClose={onClose}
    >
      <ModalTitle id={id} titleRef={titleRef} dialogRef={dialogRef} isSending={isSending}>
        Manage the league
      </ModalTitle>
      <LeagueForm
        label="League name"
        name="name"
        hint="Up to 50 characters. Everybody in the league sees it."
        button="Rename"
        busy="Saving…"
        initial={league.name}
        check={leagueNameProblem}
        send={(name) => renameLeague(league.id, name)}
        onDone={onRenamed}
        done="Saved. Everybody sees the new name."
        onSending={setIsSending}
        onProblem={onProblem}
      />
      {picture_url !== undefined && (
        <div className="manage-picture">
          <LeagueBadge league={league} />
          <button
            type="button"
            className="button"
            aria-disabled={isSending}
            onClick={() => {
              if (isSending) return;
              if (picture_url) onPicture(null);
              else inputRef.current?.click();
            }}
          >
            {picture_url ? 'Change or remove picture' : 'Add a picture'}
          </button>
          <PhotoInput inputRef={inputRef} onChoose={onPicture} />
        </div>
      )}
      <div className="manage-delete">
        <button
          type="button"
          className="button button-danger-quiet"
          aria-disabled={isSending}
          onClick={() => {
            if (!isSending) onDelete();
          }}
        >
          <BinIcon />
          Delete league
        </button>
      </div>
    </Modal>
  );
}

interface DeleteProps {
  league: League;
  onDeleted: () => void;
  onProblem: (error: unknown) => boolean;
  onCancel: () => void;
}

export function DeleteLeagueDialog({ league, onDeleted, onProblem, onCancel }: DeleteProps) {
  const { id, name, member_count } = league;
  const isAlone = member_count === 1;

  async function send() {
    try {
      await deleteLeague(id);
    } catch (error) {
      return onProblem(error) ? undefined : describeError(error);
    }
    onDeleted();
    return undefined;
  }

  return (
    <ConfirmDialog
      title={`Delete “${name}”?`}
      confirm={isAlone ? 'Delete league' : 'Delete for everybody'}
      busy="Deleting…"
      isDanger
      onConfirm={send}
      onCancel={onCancel}
    >
      <p>
        {isAlone
          ? 'You are the only one in this league.'
          : `The league disappears for everybody in it: ${countPeople(member_count)}, with you.`}{' '}
        <b>This can't be undone.</b>
      </p>
      <p>{isAlone ? 'Your picks and points stay' : 'All picks and points stay'} in My picks.</p>
    </ConfirmDialog>
  );
}
