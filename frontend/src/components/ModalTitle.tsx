import type { Ref, RefObject } from 'react';

interface Props {
  id: string;
  children: string;
  dialogRef: RefObject<HTMLDialogElement | null>;
  isSending: boolean;
  /** To give the title the focus when nothing else can have it. */
  titleRef?: Ref<HTMLHeadingElement>;
  /** Only for this cross, before the window closes. A browser may close a window in other ways. */
  onX?: () => void;
}

/** The title of a window, with the cross that closes it. */
export function ModalTitle({ id, children, dialogRef, isSending, titleRef, onX }: Props) {
  return (
    <div className="modal-title">
      <h2 id={id} ref={titleRef} tabIndex={titleRef ? -1 : undefined}>
        {children}
      </h2>
      <button
        type="button"
        className="modal-close"
        aria-label="Close"
        aria-disabled={isSending}
        onClick={() => {
          if (isSending) return;
          onX?.();
          dialogRef.current?.close();
        }}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M4.5 4.5l11 11M15.5 4.5l-11 11" />
        </svg>
      </button>
    </div>
  );
}
