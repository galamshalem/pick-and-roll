import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <div className="notice">
      <title>Page not found | Pick and Roll</title>
      <h1>Out of bounds</h1>
      <p>There is no page at this address.</p>
      <Link className="button" to="/">
        Go to tonight
      </Link>
    </div>
  );
}
