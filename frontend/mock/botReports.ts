// Made-up results, not the real test. They cover every outcome the page has to describe.
import type { BotReport } from '../src/api/types';

export type BotCase = 'ahead' | 'behind' | 'mixed' | 'close' | 'tie' | 'none';

function report(
  games: number,
  [bot, home, record]: [bot: number, home: number, record: number],
  [brier, homeRateBrier]: [bot: number, homeRate: number],
): BotReport {
  return {
    season: '2025-26',
    games,
    accuracy: bot / games,
    always_home_accuracy: home / games,
    better_record_accuracy: record / games,
    brier_score: brier,
    home_rate_brier_score: homeRateBrier,
    tuned_on: ['2023-24', '2024-25'],
  };
}

export const BOT_REPORTS: Record<BotCase, BotReport | null> = {
  ahead: report(1000, [700, 550, 650], [0.2, 0.245]),
  behind: report(1000, [500, 550, 650], [0.26, 0.245]),
  mixed: report(1000, [600, 550, 650], [0.243, 0.245]),
  // One pick apart: 64.6% and 64.6% with one decimal.
  close: report(1230, [795, 677, 794], [0.2404, 0.2401]),
  tie: report(1000, [600, 550, 600], [0.245, 0.245]),
  none: null,
};

export function isBotCase(value: string): value is BotCase {
  return Object.hasOwn(BOT_REPORTS, value);
}
