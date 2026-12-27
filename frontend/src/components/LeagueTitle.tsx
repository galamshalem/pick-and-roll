import { useRef, useState } from 'react';
import { ApiError } from '../api/errors';
import type { League } from '../api/types';
import { makeSmallPicture, type SmallPicture } from '../lib/leaguePicture';
import { alreadyGone } from '../lib/leagues';
import { LeagueBadge } from './LeagueBadge';
import { PhotoInput } from './PhotoInput';
import { PictureDialog } from './PictureDialog';

interface Props {
  league: League;
  onChanged: (league: League) => void;
  /** I am no longer in the league. The message says why. */
  onGone: (message: string) => void;
  onReload: () => void;
}

/** The picture and the name of a league. The manager has a + or a pencil on the picture. */
export function LeagueTitle({ league, onChanged, onGone, onReload }: Props) {
  // An older backend sends no picture, and can't keep one either.
  const { picture_url }: Partial<League> = league;
  const [dialog, setDialog] = useState<{ photo: Promise<SmallPicture> | null } | null>(null);
  const [message, setMessage] = useState('');
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const losesButton = useRef(false);

  function open(photo: Promise<SmallPicture> | null) {
    losesButton.current = false;
    setMessage('');
    setDialog({ photo });
  }

  function handleProblem(error: unknown): boolean {
    if (!(error instanceof ApiError)) return false;
    if (error.status === 404) {
      onGone(alreadyGone(league.name));
      return true;
    }
    if (error.code === 'not_manager') {
      losesButton.current = true;
      setMessage("You don't manage this league now, so the picture wasn't changed.");
      onReload();
      return true;
    }
    return false;
  }

  return (
    <>
      <div className="league-title">
        <div className="badge-spot">
          <LeagueBadge league={league} />
          {league.is_manager && picture_url !== undefined && (
            <>
              <button
                ref={buttonRef}
                type="button"
                className="badge-edit"
                aria-label={picture_url ? 'Edit league picture' : 'Add league picture'}
                aria-haspopup={picture_url ? 'dialog' : undefined}
                onClick={() => {
                  if (picture_url) open(null);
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
              <PhotoInput inputRef={inputRef} onChoose={(file) => open(makeSmallPicture(file))} />
            </>
          )}
        </div>
        <h1>{league.name}</h1>
      </div>
      {/* Always here: screen readers announce only what changes inside it. */}
      <p ref={messageRef} role="status" tabIndex={-1}>
        {message}
      </p>
      {dialog && (
        <PictureDialog
          league={league}
          photo={dialog.photo}
          onDone={(changed, said) => {
            onChanged(changed);
            setMessage(said);
          }}
          onProblem={handleProblem}
          onClose={() => {
            (losesButton.current ? messageRef : buttonRef).current?.focus();
            setDialog(null);
          }}
        />
      )}
    </>
  );
}
