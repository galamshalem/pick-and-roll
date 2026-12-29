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
  /** Only its cross closes it: no Escape, and no back gesture. */
  onlyX?: boolean;
  /** It closed. The page returns the focus to the button that opened it, and stops rendering it. */
  onClose: () => void;
}

/** A window over the page. It opens when it is rendered, and closes with `dialogRef`'s close(). */
export function Modal({
  dialogRef,
  focusRef,
  isSending,
  closesOutside = false,
  onlyX = false,
  className = '',
  ...rest
}: Props) {
  const isHeld = isSending || onlyX;
  // Selecting text can end outside, and that is no press outside.
  const startedOutside = useRef(false);
  // Until the first press of its own. The second one of a double click on the button that opened the
  // window is not meant for what happens to be there now: the page around it, the cross, or a day.
  const isNew = useRef(true);

  // Escape. A browser lets `cancel` refuse only the first one, and not every browser knows `closedby`.
  useEffect(() => {
    if (!isHeld) return;
    const refuse = (event: KeyboardEvent) => {
      if (event.key === 'Escape') event.preventDefault();
    };
    document.addEventListener('keydown', refuse, true);
    return () => document.removeEventListener('keydown', refuse, true);
  }, [isHeld]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    if (dialog) keepRestOfDoubleClick(dialog);
    focusRef.current?.focus();
  }, [dialogRef, focusRef]);

  return (
    <dialog
      {...rest}
      ref={dialogRef}
      className={`modal ${className}`}
      // Also refuses the back gesture of a phone, which closes a window too.
      closedby={isHeld ? 'none' : undefined}
      onCancel={(event) => {
        if (isHeld) event.preventDefault();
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

/**
 * The other presses of the double click that closes a window are not meant for the page under it. This
 * listens from the start, because the second press can come before the page hears that it closed. It ends
 * with the first press after that.
 */
function keepRestOfDoubleClick(dialog: HTMLDialogElement) {
  const check = (event: globalThis.MouseEvent) => {
    if (dialog.contains(event.target as Node)) return;
    // The browser counts the presses of one double click.
    if (event.detail > 1) swallow(event);
    else if (event.type === 'mousedown' && !(dialog.isConnected && dialog.open)) {
      document.removeEventListener('mousedown', check, true);
      document.removeEventListener('click', check, true);
    }
  };
  document.addEventListener('mousedown', check, true);
  document.addEventListener('click', check, true);
}

function swallow(event: Pick<MouseEvent, 'preventDefault' | 'stopPropagation'>) {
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
