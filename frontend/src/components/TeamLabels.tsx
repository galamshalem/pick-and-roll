import type { LabelKind } from '../lib/game';

const TEXT: Record<LabelKind, string> = {
  winner: 'Winner',
  mine: 'Your pick',
  bot: 'Sixth Man',
  selected: 'Selected',
};

/** Small labels beside a team: who picked it, and whether it won. */
export function TeamLabels({ kinds }: { kinds: LabelKind[] }) {
  return (
    <span className="labels">
      {kinds.map((kind) => (
        // The radio button already says that its team is selected.
        <span key={kind} className={`label label-${kind}`} aria-hidden={kind === 'selected'}>
          {TEXT[kind]}
        </span>
      ))}
    </span>
  );
}
