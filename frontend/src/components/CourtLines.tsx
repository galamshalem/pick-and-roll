/** Half a court seen from above, painted behind page headings. */
export function CourtLines() {
  return (
    <svg className="court-lines" viewBox="0 0 500 300" aria-hidden="true">
      <path d="M0 0h500v300H0zM170 0h160v190H170z" />
      <path d="M30 0v90a220 220 0 0 0 440 0V0" />
      <circle cx="250" cy="190" r="60" />
      <path d="M220 40h60M210 52a40 40 0 0 0 80 0" />
      <circle cx="250" cy="52" r="9" />
    </svg>
  );
}
