import { WayBack } from '../components/WayBack';

export function NotFoundPage() {
  return (
    <div className="hero">
      <title>Page not found | Pick & Roll</title>
      <WayBack />
      <h1>Out of bounds</h1>
      <p className="hero-date">There is no page at this address.</p>
    </div>
  );
}
