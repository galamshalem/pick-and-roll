import { shiftGameDate } from '../lib/dates';
import { DayLinks } from './DayLinks';

interface Props {
  /** The day on the page. Null until the server has said what today is. */
  shown: string | null;
  today: string | null;
  isToday: boolean;
}

/** The days on Vote: every day of the calendar, with today between the arrows. */
export function DayNav({ shown, today, isToday }: Props) {
  return (
    <DayLinks
      shown={shown}
      today={today}
      previous={shown && shiftGameDate(shown, -1)}
      next={shown && shiftGameDate(shown, 1)}
      home={{ label: 'Today', path: '/', isHere: isToday }}
      pathOf={pathOf}
    />
  );
}

/**
 * Always with the date, also for today: the plain address is another day after midnight, and a link must
 * not lead to another day than it said.
 */
const pathOf = (date: string) => `/?date=${date}`;
