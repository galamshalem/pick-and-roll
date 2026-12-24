import type { Availability } from '../api/types';
import { formatDateTime, formatGameDate } from '../lib/dates';
import { STATUS_LABEL } from '../lib/roster';

export function AvailabilityLabel({ availability }: { availability: Availability }) {
  const { status, reason, expected_return, updated_at } = availability;
  return (
    <>
      <span className={`availability availability-${status}`}>{STATUS_LABEL[status]}</span>
      {reason && <span className="availability-reason">{reason}</span>}
      {expected_return && (
        <span>Expected back {formatGameDate(expected_return, 'date')} (estimate)</span>
      )}
      {updated_at && (
        <span className="availability-changed">
          Status changed {formatDateTime(updated_at, { weekday: false })}
        </span>
      )}
    </>
  );
}
