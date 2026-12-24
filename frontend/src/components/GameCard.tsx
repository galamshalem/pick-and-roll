import { useEffect, useId, useRef, useState } from 'react';
import { getGame, lockPick } from '../api/client';
import {
  ApiError,
  describeError,
  NetworkError,
  ServerError,
  SessionExpiredError,
} from '../api/errors';
import type { Game, Side } from '../api/types';
import { formatDateTime } from '../lib/dates';
import { gameAnchor } from '../lib/wayBack';
import { BotCall } from './BotCall';
import { MyResult } from './MyResult';
import { PickForm } from './PickForm';
import { TeamLinks } from './TeamLinks';
import { TeamMark } from './TeamMark';

interface Props {
  game: Game;
  now: number;
  /** On the first screen, so its logos load at once. */
  isFirst: boolean;
  choice: Side | null;
  onChoose: (side: Side) => void;
  onGame: (game: Game) => void;
}

const STATUS_LABEL: Record<Game['status'], string> = {
  scheduled: 'Tip-off',
  live: 'Live',
  final: 'Final',
  postponed: 'Postponed',
  cancelled: 'Cancelled',
};

export function GameCard({ game, now, isFirst, choice, onChoose, onGame }: Props) {
  const titleId = useId();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [outdated, setOutdated] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  const focusResult = useRef(false);

  const { status, pick, bot } = game;
  const started = status === 'live' || status === 'final';
  const canPick = status === 'scheduled' && !pick;

  // The Lock in button is gone after a pick, so move keyboard focus to what replaced it.
  useEffect(() => {
    if (!focusResult.current || !pick) return;
    focusResult.current = false;
    resultRef.current?.focus();
  }, [pick]);

  async function lock(side: Side) {
    setSaving(true);
    setProblem(null);
    setOutdated(false);
    focusResult.current = true;
    try {
      onGame(await lockPick(game.id, side));
    } catch (error) {
      if (!(error instanceof SessionExpiredError)) await recover(error, side);
    } finally {
      setSaving(false);
    }
  }

  /** The pick failed, or we lost the answer. The server knows which, so ask for the game. */
  async function recover(error: unknown, side: Side) {
    const lostAnswer = error instanceof NetworkError || error instanceof ServerError;
    try {
      const fresh = await getGame(game.id);
      onGame(fresh);
      focusResult.current = fresh.pick !== null;
      if (!(lostAnswer && fresh.pick?.side === side)) setProblem(explain(error));
    } catch {
      focusResult.current = false;
      setProblem(
        lostAnswer
          ? "We lost the connection, so we don't know if your pick was saved. Check the game before you go on."
          : `${explain(error)} We couldn't load the latest version of this game.`,
      );
      setOutdated(true);
    }
  }

  async function reload() {
    setSaving(true);
    try {
      onGame(await getGame(game.id));
      setProblem(null);
      setOutdated(false);
    } catch (error) {
      setProblem(describeError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <article
      id={gameAnchor(game.id)}
      className={`card card-${status}`}
      aria-labelledby={titleId}
      tabIndex={-1}
    >
      <h2 id={titleId} className="visually-hidden">
        {game.away.name} {game.neutral_site ? 'vs' : 'at'} {game.home.name}
      </h2>
      <header className="card-head">
        <strong className={`status status-${status}`}>{STATUS_LABEL[status]}</strong>
        {(status === 'scheduled' || started) && (
          <time dateTime={game.tipoff_at}>{formatDateTime(game.tipoff_at)}</time>
        )}
      </header>

      {canPick ? (
        <PickForm
          game={game}
          choice={choice}
          saving={saving}
          isFirst={isFirst}
          tipoffPassed={Date.parse(game.tipoff_at) <= now}
          onChoose={onChoose}
          onLock={(side) => void lock(side)}
        />
      ) : (
        <div className="matchup">
          <TeamMark
            team={game.away}
            score={game.away_score}
            isMyPick={pick?.side === 'away'}
            isBotPick={bot?.side === 'away'}
            isWinner={game.winner === 'away'}
            isFirst={isFirst}
          />
          <span className="versus">{game.neutral_site ? 'vs' : 'at'}</span>
          <TeamMark
            team={game.home}
            score={game.home_score}
            isMyPick={pick?.side === 'home'}
            isBotPick={bot?.side === 'home'}
            isWinner={game.winner === 'home'}
            isFirst={isFirst}
          />
        </div>
      )}
      {game.neutral_site && <p className="card-note">Played on a neutral court.</p>}

      {problem && (
        <div className="card-problem" role="alert">
          <p>{problem}</p>
          {outdated && (
            <button
              type="button"
              className="button"
              disabled={saving}
              onClick={() => void reload()}
            >
              Check the game
            </button>
          )}
        </div>
      )}

      {!canPick && (
        <div ref={resultRef} tabIndex={-1} className="card-result">
          <MyResult game={game} />
          {(pick || started) && <BotCall game={game} />}
        </div>
      )}
      <TeamLinks game={game} />
    </article>
  );
}

function explain(error: unknown): string {
  if (error instanceof ApiError && error.code === 'game_locked') {
    return "This game is closed for picks, so your pick wasn't saved.";
  }
  if (error instanceof ApiError && error.code === 'already_picked') {
    return 'You had already locked a pick for this game. The first one counts.';
  }
  return `Your pick wasn't saved. ${describeError(error)}`;
}
