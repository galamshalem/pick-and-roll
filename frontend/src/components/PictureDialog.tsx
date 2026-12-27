import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { removeLeaguePicture, setLeaguePicture } from '../api/client';
import { ApiError, describeError } from '../api/errors';
import type { League } from '../api/types';
import {
  makeSmallPicture,
  PICTURE_HINT,
  PictureError,
  type SmallPicture,
} from '../lib/leaguePicture';
import { LeagueBadge } from './LeagueBadge';
import { Modal } from './Modal';
import { ModalTitle } from './ModalTitle';
import { PhotoInput } from './PhotoInput';

interface Props {
  league: League;
  /** The photo that was chosen on the page. Without one it shows the picture as it is now. */
  photo: Promise<SmallPicture> | null;
  /** The league as it is now, and what happened, in words. The window closes. */
  onDone: (league: League, message: string) => void;
  /** True when the page deals with this error. The window closes. */
  onProblem: (error: unknown) => boolean;
  onClose: () => void;
}

/** The window that adds, changes or removes the picture of a league. */
export function PictureDialog({ league, photo, onDone, onProblem, onClose }: Props) {
  // `choose` offers a photo, `reading` prepares it, `preview` offers to save it.
  const [view, setView] = useState<'choose' | 'reading' | 'preview'>(photo ? 'reading' : 'choose');
  const [small, setSmall] = useState<SmallPicture | null>(null);
  const [sending, setSending] = useState<'save' | 'remove' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The photo itself is the problem, so only another one helps. */
  const [needsOther, setNeedsOther] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();

  // The button I pressed is replaced by others, so the focus goes to the first of those.
  useLayoutEffect(() => {
    ({ choose: chooseRef, reading: titleRef, preview: saveRef })[view].current?.focus();
  }, [view]);

  const refuse = useCallback((message: string) => {
    setProblem(message);
    setNeedsOther(true);
    setSmall(null);
    setView('choose');
  }, []);

  const show = useCallback(
    (reading: Promise<SmallPicture>) =>
      reading.then(
        (picture) => {
          setSmall(picture);
          setView('preview');
        },
        (error: unknown) =>
          refuse(error instanceof PictureError ? error.message : describeError(error)),
      ),
    [refuse],
  );
  useEffect(() => {
    if (photo) void show(photo);
  }, [photo, show]);

  function choose(file: File) {
    setProblem(null);
    setNeedsOther(false);
    setView('reading');
    void show(makeSmallPicture(file));
  }

  async function send(what: 'save' | 'remove', work: () => Promise<League>, message: string) {
    if (sending) return;
    setSending(what);
    setProblem(null);
    try {
      onDone(await work(), message);
      dialogRef.current?.close();
    } catch (error) {
      const refusal = refusalOf(error);
      if (onProblem(error)) dialogRef.current?.close();
      else if (refusal) refuse(refusal);
      else setProblem(describeError(error));
    } finally {
      setSending(null);
    }
  }

  const save = ({ file }: SmallPicture) =>
    send(
      'save',
      () => setLeaguePicture(league.id, file),
      'Saved. Everybody in the league sees the new picture.',
    );
  const remove = () =>
    send(
      'remove',
      () => removeLeaguePicture(league.id),
      'Removed. The league has its letters again.',
    );

  const isSending = sending !== null;
  const showsCurrent = view === 'choose' && !needsOther;
  return (
    <Modal
      dialogRef={dialogRef}
      focusRef={photo ? titleRef : chooseRef}
      isSending={isSending}
      closesOutside
      aria-labelledby={`${id}-title`}
      onClose={onClose}
    >
      <ModalTitle
        id={`${id}-title`}
        titleRef={titleRef}
        dialogRef={dialogRef}
        isSending={isSending}
      >
        League picture
      </ModalTitle>
      {problem && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
      {view !== 'reading' && (
        <div className="picture-large">
          <LeagueBadge league={small ? { ...league, picture_url: small.url } : league} />
        </div>
      )}
      <p id={`${id}-help`} className="field-hint" role="status">
        {view === 'reading'
          ? 'Opening the photo…'
          : view === 'preview'
            ? 'This is how everybody in the league will see it.'
            : PICTURE_HINT}
      </p>
      <div className="confirm-buttons">
        {/* Not `disabled`, which would lose the keyboard's place. */}
        {view === 'choose' && (
          <button
            ref={chooseRef}
            type="button"
            className="button"
            aria-disabled={isSending}
            aria-describedby={`${id}-help`}
            onClick={() => {
              if (!isSending) inputRef.current?.click();
            }}
          >
            {needsOther ? 'Choose another photo' : 'Change picture'}
          </button>
        )}
        {showsCurrent && (
          <button
            type="button"
            className="button"
            aria-disabled={isSending}
            onClick={() => void remove()}
          >
            {sending === 'remove' ? 'Removing…' : 'Remove picture'}
          </button>
        )}
        {view === 'preview' && small && (
          <button
            ref={saveRef}
            type="button"
            className="button"
            aria-disabled={isSending}
            aria-describedby={`${id}-help`}
            onClick={() => void save(small)}
          >
            {isSending ? 'Saving…' : 'Save picture'}
          </button>
        )}
        {!showsCurrent && (
          <button
            type="button"
            className="button"
            aria-disabled={isSending}
            onClick={() => {
              if (!isSending) dialogRef.current?.close();
            }}
          >
            Cancel
          </button>
        )}
      </div>
      <PhotoInput inputRef={inputRef} onChoose={choose} />
    </Modal>
  );
}

/** What the server has against the photo itself. */
function refusalOf(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === 'bad_picture') return "The server can't read this picture.";
  if (error.code === 'picture_too_large') return 'This picture is too large.';
  return null;
}
