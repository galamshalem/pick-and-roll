import { useEffect, useRef, useState } from 'react';
import { copyText } from '../lib/copyText';

/** How long the button says it. */
const COPIED_MS = 2000;

/** The code to send to friends. It can always be selected by hand. */
export function InviteCode({ code }: { code: string }) {
  const codeRef = useRef<HTMLElement>(null);
  const presses = useRef(0);
  const lastPress = useRef<AbortController>(null);
  const [answer, setAnswer] = useState<{ id: number; isCopied: boolean } | null>(null);
  const [isFresh, setIsFresh] = useState(false);

  useEffect(() => () => lastPress.current?.abort(), []);

  useEffect(() => {
    if (!isFresh) return;
    const timer = setTimeout(() => setIsFresh(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [isFresh, answer]);

  async function copy() {
    const element = codeRef.current;
    if (!element) return;
    lastPress.current?.abort();
    const press = new AbortController();
    lastPress.current = press;
    setAnswer(null);
    setIsFresh(false);
    const isCopied = await copyText(element, press.signal);
    // Pressed again, or the page is gone.
    if (press.signal.aborted) return;
    if (!isCopied) window.getSelection()?.selectAllChildren(element);
    setAnswer({ id: ++presses.current, isCopied });
    setIsFresh(isCopied);
  }

  return (
    <section className="board invite" aria-labelledby="invite">
      <h2 id="invite">Invite friends</h2>
      <p>Friends join with this code on their Leagues page.</p>
      <div className="invite-code">
        <code ref={codeRef}>{code}</code>
        <button type="button" className="button" onClick={() => void copy()}>
          {/* Both words keep their room, so the width stays. The button keeps its name: only the
              line below is announced. */}
          <span className="copy-words" data-copied={isFresh}>
            <span>Copy code</span>
            <span aria-hidden="true">Copied</span>
          </span>
        </button>
      </div>
      {/* Always here: screen readers announce only what changes inside it. */}
      <p className="invite-answer" role="status">
        {/* A new element for every press, so the same answer is announced again. */}
        {answer && (
          <span key={answer.id}>
            {answer.isCopied
              ? 'Copied. Send it to a friend.'
              : "Your browser didn't allow copying. The code is selected, so copy it yourself."}
          </span>
        )}
      </p>
    </section>
  );
}
