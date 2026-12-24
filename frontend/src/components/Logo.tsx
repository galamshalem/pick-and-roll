/**
 * A white P with a basketball in its bowl. On the header, which has the color of the tile, only the
 * mark is drawn. public/favicon.svg is the same drawing with the tile and two seams.
 */
export function Logo({ tile = false }: { tile?: boolean }) {
  return (
    <span className="logo">
      <svg
        className={tile ? 'logo-tiled' : undefined}
        viewBox={tile ? '0 0 64 64' : '12 5 46 54'}
        aria-hidden="true"
      >
        {tile && <rect className="logo-tile" width="64" height="64" rx="14" />}
        <g transform={tile ? 'translate(32 32) scale(.82) translate(-35 -32)' : undefined}>
          <path
            className="logo-letter"
            d="M12 8a3 3 0 0 1 3-3h22a21 21 0 0 1 0 42H26v9a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3z"
          />
          <circle className="logo-ball" cx="37" cy="26" r="17" />
          <path
            className="logo-seams"
            d="M20 26h34M37 9v34M25.5 13.5q8.5 12.5 0 25M48.5 13.5q-8.5 12.5 0 25"
          />
        </g>
      </svg>
      <span>
        Pick <span className="logo-and">&</span> Roll
      </span>
    </span>
  );
}
