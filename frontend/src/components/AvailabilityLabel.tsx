import type { Availability } from '../api/types';
import { formatDateTime, formatGameDate } from '../lib/dates';
import { absenceLines, STATUS_LABEL } from '../lib/roster';

export function AvailabilityLabel({ availability }: { availability: Availability }) {
  const { status, reason, absence, expected_return, updated_at } = availability;
  const [missed, lastPlayed] = absence ? absenceLines(absence) : [];
  return (
    <>
      <span className={`availability availability-${status}`}>{STATUS_LABEL[status]}</span>
      {reason && <span className="availability-reason">{reason}</span>}
      {missed && <span>{missed}</span>}
      {lastPlayed && <span className="availability-quiet">{lastPlayed}</span>}
      {expected_return && (
        <span>Expected back {formatGameDate(expected_return, 'date')} (estimate)</span>
      )}
      {updated_at && (
        <span className="availability-quiet">
          Status changed {formatDateTime(updated_at, { weekday: false })}
        </span>
      )}
    </>
  );
}
