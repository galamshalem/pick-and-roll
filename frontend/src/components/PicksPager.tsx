import { Link } from 'react-router';
import type { PicksPage } from '../api/types';
import { PAGE_SIZE } from '../lib/usePicksPage';

/** Links to the pages before and after this one, when there is more than one. */
export function PicksPager({ path, page, data }: { path: string; page: number; data: PicksPage }) {
  if (data.total <= PAGE_SIZE) return null;
  const linkTo = (target: number) => (target === 1 ? path : `${path}?page=${target}`);
  const offset = (page - 1) * PAGE_SIZE;
  const last = offset + data.games.length;
  return (
    <nav className="painted pager" aria-label="Pages">
      {page > 1 && <Link to={linkTo(page - 1)}>Newer picks</Link>}
      <span>
        {offset + 1} to {last} of {data.total}
      </span>
      {last < data.total && <Link to={linkTo(page + 1)}>Older picks</Link>}
    </nav>
  );
}
