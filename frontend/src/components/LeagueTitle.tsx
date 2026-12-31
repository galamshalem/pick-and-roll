import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ApiError } from '../api/errors';
import type { League } from '../api/types';
import { makeSmallPicture, type SmallPicture } from '../lib/leaguePicture';
import { alreadyGone } from '../lib/leagues';
import { LeagueBadge } from './LeagueBadge';
import { DeleteLeagueDialog, ManageDialog } from './ManageDialog';
import { PhotoInput } from './PhotoInput';
import { PictureDialog } from './PictureDialog';
import { PictureWindow } from './PictureWindow';

interface Props {
  league: League;
  onChanged: (league: League) => void;
  /** I am no longer in the league. The message says why. */
  onGone: (message: string) => void;
  onReload: () => void;
}

/** One at a time: a window that opens another one makes room for it. */
type OpenWindow =
  { name: 'manage' | 'delete' | 'look' } | { name: 'picture'; photo: Promise<SmallPicture> | null };

/**
 * The picture and the name of a league. Pressing the picture shows it large. The manager also has a + or a pencil on the picture, and the
 * button to everything else they can do.
 */
export function LeagueTitle({ league, onChanged, onGone, onReload }: Props) {
  // An older backend sends no picture, and can't keep one either.
  const { picture_url }: Partial<League> = league;
  const [open, setOpen] = useState<OpenWindow | null>(null);
  const [message, setMessage] = useState('');
  const manageRef = useRef<HTMLButtonElement>(null);
  const badgeRef = useRef<HTMLButtonElement>(null);
  const lookRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  /** What gets the focus when the last window has closed. */
  const returnTo = useRef<RefObject<HTMLElement | null>>(null);

  useLayoutEffect(() => {
    if (open || !returnTo.current) return;
    // The button is gone when somebody else manages the league by now.
    (returnTo.current.current ?? messageRef.current)?.focus();
    returnTo.current = null;
  }, [open]);

  function start(from: RefObject<HTMLElement | null>, what: OpenWindow) {
    returnTo.current = from;
    setMessage('');
    setOpen(what);
  }
  const showPicture = (photo: File | null): OpenWindow => ({
    name: 'picture',
    photo: photo && makeSmallPicture(photo),
  });
  const close = () => setOpen(null);

  /** What every change here can answer. False when it is something else. */
  function handleProblem(error: unknown): boolean {
    if (!(error instanceof ApiError)) return false;
    if (error.status === 404) {
      onGone(alreadyGone(league.name));
      return true;
    }
    if (error.code === 'not_manager') {
      returnTo.current = messageRef;
      setMessage("You don't manage this league now, so nothing was changed.");
      close();
      onReload();
      return true;
    }
    return false;
  }

  return (
    <>
      {league.is_manager && (
        <button
          ref={manageRef}
          type="button"
          className="manage-button"
          aria-haspopup="dialog"
          onClick={() => start(manageRef, { name: 'manage' })}
        >
          Manage the league
        </button>
      )}
      <div className="league-title">
        <div className="badge-spot">
          {picture_url ? (
            <button
              ref={lookRef}
              type="button"
              className="badge-look"
              aria-label={`Show the picture of ${league.name}`}
              aria-haspopup="dialog"
              onClick={() => start(lookRef, { name: 'look' })}
            >
              <LeagueBadge league={league} />
            </button>
          ) : (
            <LeagueBadge league={league} />
          )}
          {league.is_manager && picture_url !== undefined && (
            <>
              <button
                ref={badgeRef}
                type="button"
                className="badge-edit"
                aria-label={picture_url ? 'Edit league picture' : 'Add league picture'}
                aria-haspopup={picture_url ? 'dialog' : undefined}
                onClick={() => {
                  if (picture_url) start(badgeRef, showPicture(null));
                  else inputRef.current?.click();
                }}
              >
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path
                    d={
                      picture_url
                        ? 'M4 16l.8-3.6L13 4.2l2.8 2.8-8.2 8.2zM11 6.2L13.8 9'
                        : 'M10 4v12M4 10h12'
                    }
                  />
                </svg>
              </button>
              <PhotoInput
                inputRef={inputRef}
                onChoose={(file) => start(badgeRef, showPicture(file))}
              />
            </>
          )}
        </div>
        <h1>{league.name}</h1>
      </div>
      {/* Always here: screen readers announce only what changes inside it. */}
      <p ref={messageRef} className="league-message" role="status" tabIndex={-1}>
        {message}
      </p>
      {open?.name === 'look' && <PictureWindow league={league} onClose={close} />}
      {open?.name === 'manage' && (
        <ManageDialog
          league={league}
          onRenamed={onChanged}
          onPicture={(photo) => setOpen(showPicture(photo))}
          onDelete={() => {
            setOpen({ name: 'delete' });
            // It says how many people there are, so make sure of it.
            onReload();
          }}
          onProblem={handleProblem}
          onClose={close}
        />
      )}
      {open?.name === 'delete' && (
        <DeleteLeagueDialog
          league={league}
          onDeleted={() => onGone(`“${league.name}” was deleted.`)}
          onProblem={handleProblem}
          onCancel={close}
        />
      )}
      {open?.name === 'picture' && (
        <PictureDialog
          league={league}
          photo={open.photo}
          onDone={(changed, said) => {
            onChanged(changed);
            setMessage(said);
          }}
          onProblem={handleProblem}
          onClose={close}
        />
      )}
    </>
  );
}
