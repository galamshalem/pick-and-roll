import { useRef, useState } from 'react';
import { leaveLeague } from '../api/client';
import { ApiError, describeError } from '../api/errors';
import type { League } from '../api/types';
import { alreadyGone } from '../lib/leagues';
import { ConfirmDialog } from './ConfirmDialog';

interface Props {
  league: League;
  /** I am no longer in the league. The message says why. */
  onGone: (message: string) => void;
  onReload: () => void;
}

/** For everybody in the league, at the end of its page. */
export function LeaveLeague({ league, onGone, onReload }: Props) {
  const { id, name, member_count, is_manager, invite_code } = league;
  const [isAsking, setIsAsking] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const isLast = member_count === 1;

  async function leave() {
    try {
      await leaveLeague(id);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) return describeError(error);
      onGone(alreadyGone(name));
      return undefined;
    }
    onGone(`You left “${name}”.`);
    return undefined;
  }

  return (
    <div className="leave-league">
      <button
        ref={buttonRef}
        type="button"
        className="button"
        onClick={() => {
          setIsAsking(true);
          // The dialog says how many people there are and who manages, so make sure of it.
          onReload();
        }}
      >
        Leave league
      </button>
      {isAsking && (
        <ConfirmDialog
          title={`Leave “${name}”?`}
          confirm={isLast ? 'Leave and delete' : 'Leave league'}
          busy="Leaving…"
          isDanger={isLast}
          onConfirm={leave}
          onCancel={() => {
            buttonRef.current?.focus();
            setIsAsking(false);
          }}
        >
          {isLast ? (
            <p>
              You are the only one in this league, so leaving <b>deletes it</b>. That can't be
              undone.
            </p>
          ) : (
            <>
              <p>
                You disappear from its table. You can come back with the code <b>{invite_code}</b>.
              </p>
              {is_manager && (
                <p>The member who has been in it longest after you will manage the league.</p>
              )}
            </>
          )}
          <p>Your picks and points stay in My picks.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
