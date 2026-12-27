import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { removeLeaguePicture, setLeaguePicture } from '../api/client';
import { ApiError, describeError } from '../api/errors';
import type { League } from '../api/types';
import {
  makeSmallPicture,
  PICTURE_HINT,
  PICTURE_TYPES,
  PictureError,
  type SmallPicture,
} from '../lib/leaguePicture';
import { LeagueBadge } from './LeagueBadge';

interface Props {
  league: League;
  onChanged: (league: League) => void;
  /** True when the page itself deals with this error. */
  onProblem: (error: unknown) => boolean;
}

/** For the manager: adds, changes or removes the picture of the league. */
export function LeaguePicture({ league, onChanged, onProblem }: Props) {
  const [chosen, setChosen] = useState<SmallPicture | null>(null);
  const [busy, setBusy] = useState<'reading' | 'saving' | 'removing' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState('');
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);

  // What I pressed was replaced by other buttons, so the focus goes to the first of those.
  const hasPicture = Boolean(league.picture_url);
  const shown = `${chosen !== null} ${hasPicture}`;
  const shownBefore = useRef(shown);
  const movesFocus = useRef(false);
  useLayoutEffect(() => {
    if (shown === shownBefore.current) return;
    shownBefore.current = shown;
    if (movesFocus.current) (saveRef.current ?? inputRef.current)?.focus();
    movesFocus.current = false;
  }, [shown]);

  // A large photo can take a while, and I may be on another page by then.
  const isHere = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  /** One thing at a time. */
  async function run(what: NonNullable<typeof busy>, work: () => Promise<void>) {
    if (busy) return;
    setBusy(what);
    setProblem(null);
    setDone('');
    try {
      await work();
    } catch (error) {
      if (isHere.current && !onProblem(error)) setProblem(explain(error));
    } finally {
      setBusy(null);
    }
  }

  function choose(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    void run('reading', async () => {
      const small = await makeSmallPicture(file);
      movesFocus.current = true;
      setChosen(small);
    });
    // So that choosing the same file again counts as a change.
    input.value = '';
  }

  const save = ({ file }: SmallPicture) =>
    run('saving', async () => {
      const changed = await setLeaguePicture(league.id, file);
      movesFocus.current = true;
      setChosen(null);
      onChanged(changed);
      setDone('Saved. Everybody in the league sees the new picture.');
    });

  const remove = () =>
    run('removing', async () => {
      const changed = await removeLeaguePicture(league.id);
      movesFocus.current = true;
      onChanged(changed);
      setDone('Removed. The league has its letters again.');
    });

  function cancel() {
    if (busy) return;
    movesFocus.current = true;
    setProblem(null);
    setChosen(null);
  }

  return (
    <div className="league-picture" role="group" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>League picture</h3>
      {problem && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="picture-choice">
        <LeagueBadge league={chosen ? { ...league, picture_url: chosen.url } : league} />
        <div>
          {chosen ? (
            <>
              <p id={`${id}-help`}>This is how it will look.</p>
              <div className="manage-buttons">
                <button
                  ref={saveRef}
                  type="button"
                  className="button"
                  aria-disabled={busy !== null}
                  aria-describedby={`${id}-help`}
                  onClick={() => void save(chosen)}
                >
                  {busy === 'saving' ? 'Saving…' : 'Save picture'}
                </button>
                <button
                  type="button"
                  className="button"
                  aria-disabled={busy !== null}
                  onClick={cancel}
                >
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="manage-buttons">
                <span className="file-button">
                  <input
                    ref={inputRef}
                    id={`${id}-file`}
                    className="visually-hidden"
                    type="file"
                    accept={PICTURE_TYPES}
                    aria-describedby={`${id}-help`}
                    onChange={(event) => choose(event.target)}
                  />
                  <label htmlFor={`${id}-file`} className="button">
                    {busy === 'reading'
                      ? 'Reading…'
                      : hasPicture
                        ? 'Change picture'
                        : 'Add picture'}
                  </label>
                </span>
                {hasPicture && (
                  <button
                    type="button"
                    className="button"
                    aria-disabled={busy !== null}
                    onClick={() => void remove()}
                  >
                    {busy === 'removing' ? 'Removing…' : 'Remove picture'}
                  </button>
                )}
              </div>
              <p id={`${id}-help`} className="field-hint">
                {PICTURE_HINT}
              </p>
            </>
          )}
        </div>
      </div>
      {/* Always here: screen readers announce only what changes inside it. */}
      <p role="status">{done}</p>
    </div>
  );
}

function explain(error: unknown): string {
  if (error instanceof PictureError) return error.message;
  if (error instanceof ApiError && error.code === 'bad_picture') {
    return "The server can't read this picture. Choose another one.";
  }
  if (error instanceof ApiError && error.code === 'picture_too_large') {
    return 'This picture is too large. Choose another one.';
  }
  return describeError(error);
}
