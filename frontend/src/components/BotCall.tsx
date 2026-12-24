import { Link } from 'react-router';
import type { Game } from '../api/types';
import { useLinkFromGame } from '../lib/wayBack';

/** The bot's side of the card. Only shown once the server may reveal it. */
export function BotCall({ game }: { game: Game }) {
  const { bot, pick, winner } = game;
  const reportLink = (
    <Link className="bot-link" to="/bot" {...useLinkFromGame(game)}>
      How good is the Sixth Man?
    </Link>
  );
  if (!bot) {
    return (
      <div className="bot-call">
        <p>The Sixth Man has no forecast for this game.</p>
        {reportLink}
      </div>
    );
  }

  const homeChance = Math.round(bot.home_win_probability * 100);
  const chance = bot.side === 'home' ? homeChance : 100 - homeChance;

  return (
    <section className="bot-call" aria-label="The Sixth Man's pick">
      <p className="bot-headline">
        <span>
          The Sixth Man {winner ? 'picked' : 'picks'} <b>{game[bot.side].name}</b>
        </span>
        <span className="bot-chance">
          {chance}%<span className="visually-hidden"> chance to win</span>
        </span>
      </p>
      <div className="chance" aria-hidden="true">
        <div className="chance-bar">
          <span
            className={bot.side === 'away' ? 'chance-picked' : ''}
            style={{ width: `${100 - homeChance}%` }}
          />
          <span
            className={bot.side === 'home' ? 'chance-picked' : ''}
            style={{ width: `${homeChance}%` }}
          />
        </div>
        <div className="chance-labels">
          <span>
            {game.away.abbreviation} {100 - homeChance}%
          </span>
          <span>
            {game.home.abbreviation} {homeChance}%
          </span>
        </div>
      </div>
      {bot.reasons.length > 0 && (
        <ul className="reasons" aria-label="Reasons">
          {bot.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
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
