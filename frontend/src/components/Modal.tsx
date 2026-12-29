import {
  useEffect,
  useRef,
  type DialogHTMLAttributes,
  type MouseEvent,
  type RefObject,
} from 'react';

interface Props extends DialogHTMLAttributes<HTMLDialogElement> {
  dialogRef: RefObject<HTMLDialogElement | null>;
  /** Gets the focus when it opens. */
  focusRef: RefObject<HTMLElement | null>;
  /** Something was sent. Closing would hide the outcome. */
  isSending: boolean;
  closesOutside?: boolean;
  /** It closed. The page returns the focus to the button that opened it, and stops rendering it. */
  onClose: () => void;
}

/** A window over the page. It opens when it is rendered, and closes with `dialogRef`'s close(). */
export function Modal(props: Props) {
  const { dialogRef, focusRef, isSending, closesOutside = false, className = '', ...rest } = props;
  // Selecting text can end outside, and that is no press outside.
  const startedOutside = useRef(false);
  // Until the first press of its own. The second one of a double click on the button that opened the
  // window is not meant for what happens to be there now: the page around it, the cross, or a day.
  const isNew = useRef(true);

  // Escape. A browser lets `cancel` refuse only the first one, and not every browser knows `closedby`.
  useEffect(() => {
    if (!isSending) return;
    const refuse = (event: KeyboardEvent) => {
      if (event.key === 'Escape') event.preventDefault();
    };
    document.addEventListener('keydown', refuse, true);
    return () => document.removeEventListener('keydown', refuse, true);
  }, [isSending]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    focusRef.current?.focus();
  }, [dialogRef, focusRef]);

  return (
    <dialog
      {...rest}
      ref={dialogRef}
      className={`modal ${className}`}
      // Also refuses the back gesture of a phone, which closes a window too.
      closedby={isSending ? 'none' : undefined}
      onCancel={(event) => {
        if (isSending) event.preventDefault();
      }}
      onMouseDownCapture={(event) => {
        if (event.detail < 2) isNew.current = false;
        else if (isNew.current) swallow(event);
      }}
      onClickCapture={(event) => {
        if (event.detail > 1 && isNew.current) swallow(event);
      }}
      onMouseDown={(event) => {
        startedOutside.current = isOutside(event);
        // It would take the focus from what has it in the window.
        if (isOutside(event)) event.preventDefault();
      }}
      onClick={(event) => {
        if (closesOutside && !isSending && startedOutside.current && isOutside(event)) {
          dialogRef.current?.close();
        }
      }}
    />
  );
}

function swallow(event: MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
}

/** What is around a dialog belongs to it, so only the place tells. */
function isOutside({ target, currentTarget, clientX, clientY }: MouseEvent<HTMLDialogElement>) {
  const { left, right, top, bottom } = currentTarget.getBoundingClientRect();
  return (
    target === currentTarget &&
    (clientX < left || clientX > right || clientY < top || clientY > bottom)
  );
}
