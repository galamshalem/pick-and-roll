import type { ReactNode } from 'react';

/** The floor every page stands on: parquet, the painted half court, and the small print. */
export function Court({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="court">
        {/* Half an NBA court in tenths of a foot, seen from above with the basket at the top. */}
        <div className="court-floor">
          <svg className="court-lines" viewBox="0 0 500 470" aria-hidden="true">
            <path d="M170 0v190h160V0" />
            <path d="M1 0v469h498V0M30 0v142a237.5 237.5 0 0 0 440 0V0" />
            <circle cx="250" cy="190" r="60" />
            <path d="M190 469a60 60 0 0 1 120 0" />
          </svg>
        </div>
        {children}
      </div>
      <footer className="footer">
        <p>Not connected to the NBA. Team logos and player photos belong to their owners.</p>
      </footer>
    </>
  );
}
