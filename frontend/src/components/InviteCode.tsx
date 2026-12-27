import { useRef, useState } from 'react';

/** The code to send to friends. It can always be selected by hand. */
export function InviteCode({ code }: { code: string }) {
  const codeRef = useRef<HTMLElement>(null);
  const [answer, setAnswer] = useState('');

  async function copy() {
    setAnswer('');
    try {
      // Browsers leave the clipboard out on a page without HTTPS, and people can refuse it.
      await navigator.clipboard.writeText(code);
      setAnswer('Copied. Send it to a friend.');
    } catch {
      if (codeRef.current) window.getSelection()?.selectAllChildren(codeRef.current);
      setAnswer("Your browser didn't allow copying. The code is selected, so copy it yourself.");
    }
  }

  return (
    <section className="board invite" aria-labelledby="invite">
      <h2 id="invite">Invite friends</h2>
      <p>Friends join with this code on their Leagues page.</p>
      <div className="invite-code">
        <code ref={codeRef}>{code}</code>
        <button type="button" className="button" onClick={() => void copy()}>
          Copy code
        </button>
      </div>
      {/* Always here: screen readers announce only what changes inside it. */}
      <p className="invite-answer" role="status">
        {answer}
      </p>
    </section>
  );
}
