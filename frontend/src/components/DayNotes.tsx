import { userTimeZone } from '../lib/dates';
import { PointsGuide } from './PointsGuide';

/** What someone about to pick may want to look up. */
export function DayNotes({ showsTimes }: { showsTimes: boolean }) {
  return (
    <div className="painted">
      {showsTimes && (
        <p>
          Tip-off times are in your time zone ({userTimeZone()}). Game days follow US Eastern time.
        </p>
      )}
      <PointsGuide />
    </div>
  );
}
