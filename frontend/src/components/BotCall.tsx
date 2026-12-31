import { Link } from 'react-router';
import type { Game } from '../api/types';
import { formatChances, isRevealed } from '../lib/game';
import { useFromGame } from '../lib/wayBack';

/** The bot's side of the card. Only shown once the server may reveal it. */
export function BotCall({ game }: { game: Game }) {
  const { bot, pick, winner } = game;
  const reportLink = (
    <Link className="bot-link" to="/bot" {...useFromGame(game)}>
      How good is the Sixth Man?
    </Link>
  );
  if (!bot) {
    return (
      <div className="bot-call">
        <p>{(isRevealed(game) ? NO_FORECAST_CLOSED : NO_FORECAST)[game.status]}</p>
        {reportLink}
      </div>
    );
  }

  const chances = formatChances(bot.home_win_probability);
  const homeWidth = bot.home_win_probability * 100;

  return (
    <section className="bot-call" aria-label="The Sixth Man's pick">
      <p className="bot-headline">
        <span>
          The Sixth Man {winner ? 'picked' : 'picks'} <b>{game[bot.side].name}</b>
        </span>
        <span className="bot-chance">
          {chances[bot.side]}
          <span className="visually-hidden"> chance to win</span>
        </span>
      </p>
      <div className="chance" aria-hidden="true">
        <div className="chance-bar">
          <span
            className={bot.side === 'away' ? 'chance-picked' : ''}
            style={{ width: `${100 - homeWidth}%` }}
          />
          <span
            className={bot.side === 'home' ? 'chance-picked' : ''}
            style={{ width: `${homeWidth}%` }}
          />
        </div>
        <div className="chance-labels">
          <span>
            {game.away.abbreviation} {chances.away}
          </span>
          <span>
            {game.home.abbreviation} {chances.home}
          </span>
        </div>
      </div>
      {bot.reasons.length > 0 && (
        <>
          <ul className="reasons" aria-label="Reasons">
            {bot.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          {/* Whatever the reasons say: saved forecasts keep their old words, "higher rating". */}
          <p className="rating-note">
            The Sixth Man rating is its own score for each team, not the win-loss record. Bigger
            wins and stronger opponents count for more.
          </p>
        </>
      )}
      <p className="bot-versus">
        {winner
          ? `The Sixth Man was ${bot.side === winner ? 'right' : 'wrong'}.`
          : pick &&
            (pick.side === bot.side
              ? 'You and the Sixth Man agree.'
              : 'You are going against the Sixth Man.')}
      </p>
      {reportLink}
    </section>
  );
}

// The bot makes each forecast once, on game day. Not having one yet is normal.
const NO_FORECAST: Record<Game['status'], string> = {
  scheduled: 'The Sixth Man picks on game day. Its pick will appear here.',
  postponed: 'The Sixth Man picks on game day. This game needs a new date first.',
  live: 'The Sixth Man had no forecast for this game.',
  final: 'The Sixth Man had no forecast for this game.',
  cancelled: 'The Sixth Man made no forecast before this game was cancelled.',
};

/** After tip-off it makes none, also when the game is still to be played. */
const NO_FORECAST_CLOSED: typeof NO_FORECAST = {
  ...NO_FORECAST,
  scheduled: 'The Sixth Man made no pick for this game.',
  postponed: 'The Sixth Man made no pick for this game.',
};
