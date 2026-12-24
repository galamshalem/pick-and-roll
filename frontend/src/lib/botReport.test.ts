import type { BotReport } from '../api/types';
import { describeAccuracy, describeBrier } from './botReport';

function report(changes: Partial<BotReport>): BotReport {
  return {
    season: '2025-26',
    games: 1000,
    accuracy: 0.7,
    always_home_accuracy: 0.55,
    better_record_accuracy: 0.65,
    brier_score: 0.2,
    home_rate_brier_score: 0.245,
    tuned_on: [],
    ...changes,
  };
}

const headline = (accuracy: number, home: number, record: number) =>
  describeAccuracy(report({ accuracy, always_home_accuracy: home, better_record_accuracy: record }))
    .headline;

it.each([
  [0.7, 0.55, 0.65, 'ahead of both simple rules'],
  [0.66, 0.65, 0.64, 'slightly ahead of both simple rules'],
  [0.5, 0.55, 0.65, 'behind both simple rules'],
  [0.6, 0.61, 0.62, 'slightly behind both simple rules'],
  [0.6, 0.6, 0.6, 'level with both simple rules'],
  [0.6, 0.55, 0.65, 'ahead of “always the home team” but behind “always the better record”'],
  [
    0.64,
    0.55,
    0.63,
    'ahead of “always the home team” and slightly ahead of “always the better record”',
  ],
  [
    0.64,
    0.55,
    0.65,
    'ahead of “always the home team” but slightly behind “always the better record”',
  ],
  [0.6, 0.55, 0.6, 'ahead of “always the home team” but level with “always the better record”'],
])('says where %f stands next to %f and %f', (bot, home, record, words) => {
  expect(headline(bot, home, record)).toBe(`The Sixth Man was ${words}`);
});

it('counts the difference, and calls a small one possible luck', () => {
  const sentences = (accuracy: number, home: number, record: number) =>
    describeAccuracy(
      report({ accuracy, always_home_accuracy: home, better_record_accuracy: record }),
    ).rules.map(({ sentence }) => sentence);

  expect(sentences(0.7, 0.55, 0.699)).toEqual([
    '150 more correct picks than always the home team.',
    '1 more correct pick than always the better record. A gap this small could be luck.',
  ]);
  expect(sentences(0.55, 0.55, 0.65)).toEqual([
    'Exactly as many correct picks as always the home team.',
    '100 fewer correct picks than always the better record.',
  ]);
});

it('needs a wider gap when there were fewer games', () => {
  const few = report({ games: 100, accuracy: 0.65, better_record_accuracy: 0.6 });
  expect(describeAccuracy(few).rules[1]!.gap).toBe('slightly ahead');
  const many = report({ games: 5000, accuracy: 0.65, better_record_accuracy: 0.6 });
  expect(describeAccuracy(many).rules[1]!.gap).toBe('ahead');
});

it('adds decimals until different results look different', () => {
  const close = report({
    games: 1230,
    accuracy: 795 / 1230,
    always_home_accuracy: 677 / 1230,
    better_record_accuracy: 794 / 1230,
  });
  expect(describeAccuracy(close).percents).toEqual(['64.63%', '55.04%', '64.55%']);
  expect(describeAccuracy(report({})).percents).toEqual(['70.0%', '55.0%', '65.0%']);
});

it('treats shares that the server rounded to four decimals as the same whole games', () => {
  const rounded = report({ games: 1230, accuracy: 0.6463, better_record_accuracy: 795 / 1230 });
  expect(describeAccuracy(rounded).rules[1]!.gap).toBe('level');
});

it.each([
  [0.2, 0.245, '0.200', '0.245', "The Sixth Man's chances were better than that."],
  [0.243, 0.245, '0.243', '0.245', "The Sixth Man's chances were slightly better than that."],
  [0.248, 0.245, '0.248', '0.245', "The Sixth Man's chances were slightly worse than that."],
  [0.2404, 0.2401, '0.2404', '0.2401', "The Sixth Man's chances were slightly worse than that."],
  [0.245, 0.245, '0.245', '0.245', "The Sixth Man's chances were exactly as good as that."],
  [
    0.26,
    0.245,
    '0.260',
    '0.245',
    "The Sixth Man's chances were worse than that. Saying 50% every time would have scored better.",
  ],
])('compares the Brier scores %f and %f', (bot, baseline, botText, baselineText, sentence) => {
  expect(describeBrier(report({ brier_score: bot, home_rate_brier_score: baseline }))).toEqual({
    bot: botText,
    baseline: baselineText,
    sentence,
  });
});
