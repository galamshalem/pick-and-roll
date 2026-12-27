// The words and percentages of My stats. The server counts; nothing here adds up picks of its own.
import type { PickRecord, Stats } from '../api/types';

/** The third correct pick in a row, and every one after it, earns the bonus. */
const HEAT_CHECK = 3;

export const finished = ({ correct, wrong }: PickRecord) => correct + wrong;

/** Whole percentages. Two different ones that round to the same get a decimal more. */
export function comparePercents(me: PickRecord, bot: PickRecord): [string, string] {
  const texts = (digits: number): [string, string] => [percent(me, digits), percent(bot, digits)];
  const whole = texts(0);
  return whole[0] === whole[1] && me.correct !== bot.correct ? texts(1) : whole;
}

/** Null without finished picks: that is no 0%. */
export function percent({ accuracy }: PickRecord, digits = 0): string {
  return accuracy === null ? '–' : `${(accuracy * 100).toFixed(digits)}%`;
}

/** Both records cover the same games, so the counts can be compared. */
export function describeLead({ me, bot }: Stats['same_games']): string {
  const lead = me.correct - bot.correct;
  if (lead === 0) return `You and the Sixth Man are level, with ${countCorrect(me.correct)} each.`;
  return `${lead > 0 ? 'You are' : 'The Sixth Man is'} ahead by ${countCorrect(Math.abs(lead))}.`;
}

function countCorrect(count: number): string {
  return `${count} correct ${count === 1 ? 'pick' : 'picks'}`;
}

export function describeHeat(streak: number): { isOn: boolean; text: string } {
  if (streak >= HEAT_CHECK) {
    return { isOn: true, text: 'Every correct pick earns +2 until you get one wrong.' };
  }
  const missing = HEAT_CHECK - streak;
  return {
    isOn: false,
    text:
      missing === 1
        ? 'Get your next one right and the Heat Check is on, with +2 for that pick too.'
        : `The Heat Check needs ${missing} more correct picks in a row. From the third one, each earns +2.`,
  };
}
