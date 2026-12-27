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
      // Escape.
      onCancel={(event) => {
        if (isSending) event.preventDefault();
      }}
      onMouseDown={(event) => {
        startedOutside.current = isOutside(event);
      }}
      onClick={(event) => {
        if (closesOutside && !isSending && startedOutside.current && isOutside(event)) {
          dialogRef.current?.close();
        }
      }}
    />
  );
}

/** What is around a dialog belongs to it, so only the place tells. */
function isOutside({ target, currentTarget, clientX, clientY }: MouseEvent<HTMLDialogElement>) {
  const { left, right, top, bottom } = currentTarget.getBoundingClientRect();
  return (
    target === currentTarget &&
    (clientX < left || clientX > right || clientY < top || clientY > bottom)
  );
}
