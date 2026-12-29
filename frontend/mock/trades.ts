import type { Trade, TradeMove } from '../src/api/types';
import { portrait } from './rosters.ts';

type Move = [name: string, position: string | null, from: string, to: string];

const HOUR = 60 * 60_000;

/** Made-up players. The first trade has two teams, the second three. Letters stand for the teams. */
const TRADES: {
  hoursAgo: number;
  teams: string[];
  moves: Move[];
  picks: boolean;
  cash: boolean;
}[] = [
  {
    hoursAgo: 2,
    teams: ['GS', 'MIA'],
    moves: [
      ['Dorian Wexler', 'F', 'MIA', 'GS'],
      ['Tobias Renn', 'G', 'MIA', 'GS'],
      ['Malik Osterhaus', 'C', 'GS', 'MIA'],
    ],
    picks: true,
    cash: false,
  },
  {
    hoursAgo: 30,
    teams: ['CHI', 'DAL', 'POR'],
    moves: [
      ['Isaiah Fontenrose', 'G', 'POR', 'CHI'],
      ['Konstantinos Papadimitropoulos-Whitfield', 'F', 'CHI', 'DAL'],
      ['Jory Blaine', 'G', 'DAL', 'POR'],
      ['Caspian Holt', null, 'CHI', 'POR'],
    ],
    picks: true,
    cash: true,
  },
];

export function tradesOf(now: number, summary: (team: string) => Trade['teams'][number]): Trade[] {
  return TRADES.map(({ hoursAgo, teams, moves, picks, cash }, index) => ({
    id: TRADES.length - index,
    version: 1,
    found_at: new Date(now - hoursAgo * HOUR).toISOString(),
    teams: teams.map(summary),
    moves: moves.map(([name, position, from, to], n): TradeMove => ({
      player_id: `trade-${index}-${n}`,
      name,
      photo_url: n === 1 ? '/api/mock/broken-photo.png' : portrait(index * 3 + n),
      position,
      from_team_id: summary(from).id,
      to_team_id: summary(to).id,
    })),
    with_draft_picks: picks,
    with_cash: cash,
  }));
}
