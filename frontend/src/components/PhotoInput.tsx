import type { RefObject } from 'react';
import { PICTURE_TYPES } from '../lib/leaguePicture';

interface Props {
  inputRef: RefObject<HTMLInputElement | null>;
  onChoose: (file: File) => void;
}

/** Opens the choice of a photo when a button calls click() on it. Nobody sees the input itself. */
export function PhotoInput({ inputRef, onChoose }: Props) {
  return (
    <input
      ref={inputRef}
      type="file"
      hidden
      accept={PICTURE_TYPES}
      onChange={({ target }) => {
        const file = target.files?.[0];
        // So that choosing the same file again counts as a change.
        target.value = '';
        if (file) onChoose(file);
      }}
    />
  );
}
