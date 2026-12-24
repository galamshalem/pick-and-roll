// Words and numbers for the bot report. Everything is derived from the measured numbers, so the
// page is as ready to say that the bot lost as that it won.
import type { BotReport } from '../api/types';

export type Gap = 'ahead' | 'slightly ahead' | 'level' | 'slightly behind' | 'behind';

export interface Rule {
  name: string;
  correct: number;
  gap: Gap;
  /** For example "50 more correct picks than always the better record." */
  sentence: string;
}

export interface Accuracy {
  headline: string;
  correct: number;
  rules: Rule[];
  /** Percentages in the order bot, then rules, with enough decimals to tell them apart. */
  percents: string[];
}

/**
 * Two ways of picking agree on most games, and only the others can separate them. If about 30% of
 * the games differ, luck alone moves the gap by up to twice the square root of that many games:
 * about 38 games, or 3 points, in a full season. Below that we call the gap slight.
 */
function isSlight(difference: number, games: number): boolean {
  return Math.abs(difference) < 2 * Math.sqrt(0.3 * games);
}

function gapOf(difference: number, slight: boolean): Gap {
  if (difference === 0) return 'level';
  if (difference > 0) return slight ? 'slightly ahead' : 'ahead';
  return slight ? 'slightly behind' : 'behind';
}

const GAP_WORDS: Record<Gap, string> = {
  ahead: 'ahead of',
  'slightly ahead': 'slightly ahead of',
  level: 'level with',
  'slightly behind': 'slightly behind',
  behind: 'behind',
};

export function describeAccuracy(report: BotReport): Accuracy {
  const { games } = report;
  // Accuracy is a share of whole games. Comparing the counts makes a tie a real tie.
  const count = (share: number) => Math.round(share * games);
  const correct = count(report.accuracy);

  const rule = (name: string, share: number): Rule => {
    const ruleCorrect = count(share);
    const difference = correct - ruleCorrect;
    const slight = isSlight(difference, games);
    return {
      name,
      correct: ruleCorrect,
      gap: gapOf(difference, slight),
      sentence: describeDifference(name, difference, slight),
    };
  };
  const home = rule('Always the home team', report.always_home_accuracy);
  const record = rule('Always the better record', report.better_record_accuracy);
  const counts = [correct, home.correct, record.correct];

  return {
    headline: headlineFor(home, record),
    correct,
    rules: [home, record],
    percents: distinct(
      counts.map((value) => (100 * value) / games),
      1,
    ).map((text) => `${text}%`),
  };
}

function headlineFor(home: Rule, record: Rule): string {
  if (home.gap === record.gap) return `The Sixth Man was ${GAP_WORDS[home.gap]} both simple rules`;
  const side = ({ gap }: Rule) => (gap === 'level' ? 0 : gap.endsWith('ahead') ? 1 : -1);
  const joint = side(home) === side(record) ? 'and' : 'but';
  const part = ({ gap, name }: Rule) => `${GAP_WORDS[gap]} “${name.toLowerCase()}”`;
  return `The Sixth Man was ${part(home)} ${joint} ${part(record)}`;
}

function describeDifference(name: string, difference: number, slight: boolean): string {
  const rule = name.toLowerCase();
  if (difference === 0) return `Exactly as many correct picks as ${rule}.`;
  const size = Math.abs(difference);
  const amount = `${formatCount(size)} ${difference > 0 ? 'more' : 'fewer'} correct ${size === 1 ? 'pick' : 'picks'}`;
  return `${amount} than ${rule}${slight ? '. A gap this small could be luck.' : '.'}`;
}

export interface Brier {
  bot: string;
  baseline: string;
  sentence: string;
}

/** Below this the two scores are the same apart from floating point noise. */
const SAME_SCORE = 1e-6;
const SLIGHT_SCORE = 0.005;
const COIN_FLIP = 0.25;

export function describeBrier({ brier_score, home_rate_brier_score }: BotReport): Brier {
  const difference = home_rate_brier_score - brier_score; // Positive: the bot is better.
  const same = Math.abs(difference) < SAME_SCORE;
  const [bot, baseline] = distinct(
    [brier_score, same ? brier_score : home_rate_brier_score],
    3,
  ) as [string, string];
  const slightly = Math.abs(difference) < SLIGHT_SCORE ? 'slightly ' : '';
  const verdict = same
    ? "The Sixth Man's chances were exactly as good as that."
    : `The Sixth Man's chances were ${slightly}${difference > 0 ? 'better' : 'worse'} than that.`;
  const worseThanCoin =
    brier_score - COIN_FLIP > SAME_SCORE ? ' Saying 50% every time would have scored better.' : '';
  return { bot, baseline, sentence: verdict + worseThanCoin };
}

/** Rounds all values alike, adding decimals until different values also look different. */
function distinct(values: number[], minDigits: number): string[] {
  for (let digits = minDigits; ; digits += 1) {
    const texts = values.map((value) => value.toFixed(digits));
    if (digits >= 7 || new Set(texts).size === new Set(values).size) return texts;
  }
}

export function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

/** "2023-24 and 2024-25" */
export function listSeasons(seasons: string[]): string {
  return new Intl.ListFormat('en-US').format(seasons);
}
