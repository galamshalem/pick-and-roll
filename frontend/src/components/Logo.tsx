/** A pick and roll as a coach draws it: the screen, and the run around it. */
export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path className="logo-screen" d="M17 5v12M11 5h12" />
        <path className="logo-run" d="M6 26c1-9 18 3 19-8M21 21l4-3.5 3.5 3.5" />
      </svg>
      Pick and Roll
    </span>
  );
}
