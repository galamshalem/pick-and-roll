import { useEffect, useRef, useState } from 'react';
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
import { arePicksOpen, gameLabels, gameTitle, isRevealed, sidesOf } from '../lib/game';
import { BotCall } from './BotCall';
import { MyResult } from './MyResult';
import { PickForm } from './PickForm';
import { TeamMark } from './TeamMark';

interface Props {
  game: Game;
  now: number;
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

export function GameCard({ game, now, choice, onChoose, onGame }: Props) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [outdated, setOutdated] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  const focusResult = useRef(false);

  const { status, pick } = game;
  const started = status === 'live' || status === 'final';
  // Two labels don't fit beside a team, so then both teams have them below.
  const hasCrowdedTeam = sidesOf(game).some(([side]) => gameLabels(game, side).length > 1);
  const canPick = !pick && arePicksOpen(game, now);

  // The form is gone after a pick or when picks close, so move keyboard focus to what replaced it.
  useEffect(() => {
    if (!focusResult.current || canPick) return;
    focusResult.current = false;
    resultRef.current?.focus();
  });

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
    const isRefused = error instanceof ApiError && error.code === 'game_locked';
    try {
      const fresh = await getGame(game.id);
      // An older backend doesn't say that picks are closed, but it has just refused one.
      onGame(isRefused ? { ...fresh, picks_open: fresh.picks_open ?? false } : fresh);
      focusResult.current = isRefused || fresh.pick !== null || !arePicksOpen(fresh, Date.now());
      if (!(lostAnswer && fresh.pick?.side === side)) setProblem(explain(error));
    } catch {
      if (isRefused) onGame({ ...game, picks_open: false });
      focusResult.current = isRefused;
      setProblem(
        lostAnswer
          ? explainLost(error)
          : `${explain(error)} We couldn't load the latest version of this game.`,
      );
      setOutdated(true);
    }
  }

  async function reload() {
    setSaving(true);
    try {
      const fresh = await getGame(game.id);
      onGame(fresh);
      // "Check the game" goes away too.
      focusResult.current = fresh.pick !== null || !arePicksOpen(fresh, Date.now());
      setProblem(null);
      setOutdated(false);
    } catch (error) {
      setProblem(describeError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className={`card card-${status}`} aria-label={gameTitle(game)}>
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
          onChoose={onChoose}
          onLock={(side) => void lock(side)}
          onFocusLost={() => (focusResult.current = true)}
        />
      ) : (
        <div className={hasCrowdedTeam ? 'matchup matchup-crowded' : 'matchup'}>
          <TeamMark game={game} side="away" />
          <span className="versus">{game.neutral_site ? 'vs' : 'at'}</span>
          <TeamMark game={game} side="home" />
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
          <MyResult game={game} now={now} />
          {(pick || isRevealed(game) || game.bot) && <BotCall game={game} />}
        </div>
      )}
    </article>
  );
}

function explainLost(error: unknown): string {
  if (error instanceof NetworkError && error.reason) {
    return `${error.reason} We don't know if your pick was saved, so check the game before you go on.`;
  }
  return "We lost the connection, so we don't know if your pick was saved. Check the game before you go on.";
}

function explain(error: unknown): string {
  if (error instanceof ApiError && error.code === 'game_locked') {
    return "Picks closed before your pick arrived, so it wasn't saved.";
  }
  if (error instanceof ApiError && error.code === 'already_picked') {
    return 'You had already locked a pick for this game. The first one counts.';
  }
  return `Your pick wasn't saved. ${describeError(error)}`;
}
