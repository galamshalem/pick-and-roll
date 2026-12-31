import { useId, useRef } from 'react';
import type { League } from '../api/types';
import { LeagueBadge } from './LeagueBadge';
import { Modal } from './Modal';
import { ModalTitle } from './ModalTitle';

/** The whole picture of a league, large. Everybody in the league can look at it. */
export function PictureWindow({ league, onClose }: { league: League; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const id = useId();
  return (
    <Modal
      dialogRef={dialogRef}
      // Not the X: an Enter that is held down would close it at once.
      focusRef={titleRef}
      isSending={false}
      closesOutside
      className="picture-window"
      aria-labelledby={id}
      onClose={onClose}
    >
      <ModalTitle id={id} titleRef={titleRef} dialogRef={dialogRef} isSending={false}>
        {league.name}
      </ModalTitle>
      <div className="picture-whole">
        <LeagueBadge league={league} />
      </div>
    </Modal>
  );
}
