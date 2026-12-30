import type { AllTimePlace } from '../api/types';
import { allTimeTitle, allTimeTotal } from '../lib/career';

/** The player's places in the top ten of all time. A server from before step 5.2 sends none. */
export function AllTimePlaces({ places = [] }: { places?: AllTimePlace[] }) {
  if (places.length === 0) return null;
  return (
    <div className="all-time">
      <ul aria-label="All-time places">
        {places.map((place) => {
          const [total, unit] = allTimeTotal(place);
          return (
            <li key={place.stat} className={place.rank === 1 ? 'all-time-leader' : undefined}>
              <b>
                {/* "3-pointers" never breaks at its hyphen. */}
                {allTimeTitle(place)
                  .split(/(3-pointers)/)
                  .map((part, index) =>
                    index % 2 ? (
                      <span key={index} className="unbroken">
                        {part}
                      </span>
                    ) : (
                      part
                    ),
                  )}
              </b>{' '}
              <span>
                <span className="all-time-total">{total}</span> {unit}
              </span>
            </li>
          );
        })}
      </ul>
      <p>Counts the regular season only.</p>
    </div>
  );
}
