import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

interface Props {
  title: string;
  /** What will happen. */
  children: ReactNode;
  confirm: string;
  busy: string;
  /** For something that can't be undone. */
  isDanger?: boolean;
  /** Text to show here when it fails; nothing when somebody else shows what happened. */
  onConfirm: () => Promise<string | undefined>;
  /** The dialog closed without it. The page returns the focus to the button that opened this. */
  onCancel: () => void;
}

/** Asks before something is done. It opens when it is rendered, on Cancel. */
export function ConfirmDialog(props: Props) {
  const { title, children, confirm, busy, isDanger = false, onConfirm, onCancel } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [problem, setProblem] = useState<string>();
  const [sending, setSending] = useState(false);
  const id = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    cancelRef.current?.focus();
  }, []);

  async function handleConfirm() {
    if (sending) return;
    setProblem(undefined);
    setSending(true);
    setProblem(await onConfirm());
    setSending(false);
  }

  return (
    <dialog
      ref={dialogRef}
      className="confirm"
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      // Escape. Once it is sent, closing would hide the outcome.
      onCancel={(event) => {
        if (sending) event.preventDefault();
      }}
      onClose={onCancel}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      <div id={`${id}-text`} className="confirm-text">
        {children}
      </div>
      {problem && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="confirm-buttons">
        <button
          ref={cancelRef}
          type="button"
          className="button"
          aria-disabled={sending}
          onClick={() => {
            if (!sending) dialogRef.current?.close();
          }}
        >
          Cancel
        </button>
        {/* Not `disabled`, which would lose the keyboard's place. */}
        <button
          type="button"
          className={`button ${isDanger ? 'button-danger' : ''}`}
          aria-disabled={sending}
          onClick={() => void handleConfirm()}
        >
          {isDanger && <BinIcon />}
          {sending ? busy : confirm}
        </button>
      </div>
    </dialog>
  );
}

export function BinIcon() {
  return (
    <svg className="bin" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3 5.5h14M7.5 5.5V3h5v2.5M5 5.5l.8 11.5h8.4L15 5.5M8.3 8.5v5.5M11.7 8.5v5.5" />
    </svg>
  );
}
