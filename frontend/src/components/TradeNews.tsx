import { useId, useRef, useState } from 'react';
import type { Trade, TradeMove } from '../api/types';
import { formatLocalDate } from '../lib/dates';
import { useTradeNews } from '../lib/useTradeNews';
import { Modal } from './Modal';
import { ModalTitle } from './ModalTitle';
import { PlayerPhoto, TeamLogo } from './RoundImage';

/** Opens by itself when there are trades the user hasn't closed yet, on whatever page that is. */
export function TradeNews() {
  const { shown, hide, confirm } = useTradeNews();
  return shown && <TradeWindow trades={shown} onX={confirm} onClose={hide} />;
}

interface Props {
  trades: Trade[];
  onX: () => void;
  onClose: () => void;
}

function TradeWindow({ trades, onX, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const id = useId();
  // No button opened it, so this is the only one who knows where the user was.
  const [cameFrom] = useState(() => document.activeElement);

  function handleClose() {
    if (cameFrom instanceof HTMLElement && cameFrom !== document.body) {
      const place = cameFrom.isConnected ? cameFrom : document.getElementById('main');
      place?.focus({ preventScroll: true });
    }
    onClose();
  }

  return (
    <Modal
      dialogRef={dialogRef}
      // Not the X: an Enter or Space meant for the page would close it unread.
      focusRef={titleRef}
      isSending={false}
      onlyX
      className="trades"
      aria-labelledby={id}
      onClose={handleClose}
    >
      <ModalTitle id={id} dialogRef={dialogRef} titleRef={titleRef} isSending={false} onX={onX}>
        Trade news
      </ModalTitle>
      {trades.map((trade) => (
        <TradeStory key={trade.id} trade={trade} />
      ))}
      <p className="trade-source">
        Found by comparing team rosters, so it can be up to an hour late.
      </p>
    </Modal>
  );
}

function TradeStory({ trade }: { trade: Trade }) {
  const { teams, moves, found_at, with_draft_picks, with_cash } = trade;
  const id = useId();
  const extras = [with_draft_picks && 'Draft picks', with_cash && 'Cash'].filter(Boolean);
  // With two teams there is only one other.
  const origin = ({ from_team_id }: TradeMove) =>
    teams.length > 2 ? teams.find((team) => team.id === from_team_id)?.name : undefined;

  return (
    <section className="trade" aria-labelledby={id}>
      <h3 id={id}>{formatLocalDate(found_at)}</h3>
      {teams.map((team) => {
        const players = moves.filter(({ to_team_id }) => to_team_id === team.id);
        if (players.length === 0) return null;
        return (
          <div key={team.id} className="trade-team">
            <h4>
              <TeamLogo team={team} lazy={false} />
              <span>{team.name} get</span>
            </h4>
            <ul>
              {players.map((move) => (
                <li key={move.player_id}>
                  <PlayerPhoto player={move} />
                  <p>
                    <b>{move.name}</b>
                    {move.position && <span>, {move.position}</span>}
                    {origin(move) && <span className="trade-from"> from {origin(move)}</span>}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {extras.length > 0 && (
        <p>
          {extras.length === 2 ? 'Draft picks and cash' : extras[0]}{' '}
          {with_draft_picks ? 'were' : 'was'} also part of this trade.
        </p>
      )}
    </section>
  );
}
