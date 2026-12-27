import { useLayoutEffect, useRef, useState } from 'react';
import { deleteLeague, leaveLeague, renameLeague } from '../api/client';
import { ApiError, describeError } from '../api/errors';
import type { League } from '../api/types';
import { countPeople, leagueNameProblem } from '../lib/leagues';
import { BinIcon, ConfirmDialog } from './ConfirmDialog';
import { LeagueForm } from './LeagueForm';
import { LeaguePicture } from './LeaguePicture';

interface Props {
  league: League;
  /** It has a new name or picture. */
  onChanged: (league: League) => void;
  /** I am no longer in the league. The message says why. */
  onGone: (message: string) => void;
  onReload: () => void;
}

export function ManageLeague({ league, onChanged, onGone, onReload }: Props) {
  const { id, name, member_count, is_manager } = league;
  const { picture_url }: Partial<League> = league;
  const [asking, setAsking] = useState<'leave' | 'delete' | null>(null);
  const [notManager, setNotManager] = useState(false);
  const leaveRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const explanationRef = useRef<HTMLParagraphElement>(null);

  // What I pressed is about to disappear, so the explanation takes the focus, in the same step.
  useLayoutEffect(() => {
    if (notManager) explanationRef.current?.focus();
  }, [notManager]);

  function ask(what: 'leave' | 'delete') {
    setAsking(what);
    // The dialog says how many people there are and who manages, so make sure of it.
    onReload();
  }

  function cancel() {
    (asking === 'delete' ? deleteRef : leaveRef).current?.focus();
    setAsking(null);
  }

  /** What every change here can answer. False when it is something else. */
  function handleProblem(error: unknown): boolean {
    if (!(error instanceof ApiError)) return false;
    if (error.status === 404) {
      onGone(`“${name}” was already gone from your leagues.`);
      return true;
    }
    if (error.code === 'not_manager') {
      setAsking(null);
      setNotManager(true);
      onReload();
      return true;
    }
    return false;
  }

  async function run(send: (leagueId: number) => Promise<void>, message: string) {
    try {
      await send(id);
    } catch (error) {
      return handleProblem(error) ? undefined : describeError(error);
    }
    onGone(message);
    return undefined;
  }

  return (
    <section className="board manage" aria-labelledby="manage">
      <h2 id="manage">{is_manager ? 'Manage this league' : 'Leave this league'}</h2>
      {notManager && (
        <p ref={explanationRef} className="form-note" role="alert" tabIndex={-1}>
          You don't manage this league now, so nothing was changed. Only its manager can change or
          delete it.
        </p>
      )}
      {is_manager && (
        <LeagueForm
          label="League name"
          name="name"
          hint="Up to 50 characters. Everybody in the league sees it."
          button="Rename"
          busy="Saving…"
          initial={name}
          check={leagueNameProblem}
          send={(newName) => renameLeague(id, newName)}
          onDone={(renamed) => {
            setNotManager(false);
            onChanged(renamed);
          }}
          done="Saved. Everybody sees the new name."
          onProblem={handleProblem}
        />
      )}
      {/* A backend that doesn't send this can't keep a picture either. */}
      {is_manager && picture_url !== undefined && (
        <LeaguePicture
          league={league}
          onChanged={(changed) => {
            setNotManager(false);
            onChanged(changed);
          }}
          onProblem={handleProblem}
        />
      )}
      <div className="manage-buttons">
        <button ref={leaveRef} type="button" className="button" onClick={() => ask('leave')}>
          Leave league
        </button>
        {is_manager && (
          <button
            ref={deleteRef}
            type="button"
            className="button button-danger-quiet"
            onClick={() => ask('delete')}
          >
            <BinIcon />
            Delete league
          </button>
        )}
      </div>

      {asking === 'leave' && (
        <ConfirmDialog
          title={`Leave “${name}”?`}
          confirm={member_count === 1 ? 'Leave and delete' : 'Leave league'}
          busy="Leaving…"
          isDanger={member_count === 1}
          onConfirm={() => run(leaveLeague, `You left “${name}”.`)}
          onCancel={cancel}
        >
          {member_count === 1 ? (
            <p>
              You are the only one in this league, so leaving <b>deletes it</b>. That can't be
              undone.
            </p>
          ) : (
            <>
              <p>
                You disappear from its table. You can come back with the code{' '}
                <b>{league.invite_code}</b>.
              </p>
              {is_manager && (
                <p>The member who has been in it longest after you will manage the league.</p>
              )}
            </>
          )}
          <p>Your picks and points stay in My picks.</p>
        </ConfirmDialog>
      )}
      {asking === 'delete' && (
        <ConfirmDialog
          title={`Delete “${name}”?`}
          confirm={member_count === 1 ? 'Delete league' : 'Delete for everybody'}
          busy="Deleting…"
          isDanger
          onConfirm={() => run(deleteLeague, `“${name}” was deleted.`)}
          onCancel={cancel}
        >
          <p>
            {member_count === 1
              ? 'You are the only one in this league.'
              : `The league disappears for everybody in it: ${countPeople(member_count)}, with you.`}{' '}
            <b>This can't be undone.</b>
          </p>
          <p>
            {member_count === 1 ? 'Your picks and points stay' : 'All picks and points stay'} in My
            picks.
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}
