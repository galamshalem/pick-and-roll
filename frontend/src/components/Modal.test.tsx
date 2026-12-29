import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { Modal } from './Modal';

const onClose = vi.fn();
beforeEach(() => onClose.mockReset());

function Example({ isSending = false, onPress = () => {} }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const focusRef = useRef<HTMLButtonElement>(null);
  return (
    <Modal {...{ dialogRef, focusRef, isSending, onClose }} closesOutside aria-label="Window">
      <button ref={focusRef} onClick={onPress}>
        Inside
      </button>
    </Modal>
  );
}
const dialog = () => screen.getByRole('dialog');
/** In the test browser every box is empty, so any place is outside. */
const pressOutside = (detail: number) => {
  const place = { clientX: 5, clientY: 5, detail };
  const keepsFocus = !fireEvent.mouseDown(dialog(), place);
  fireEvent.click(dialog(), place);
  return keepsFocus;
};
const escape = () => fireEvent.keyDown(document.body, { key: 'Escape' });

it('stays open on the second press of the double click that opened it', () => {
  render(<Example />);
  // The focus stays where it is, too.
  expect(pressOutside(2)).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
  pressOutside(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('does not press what appears under that second press, but does later', () => {
  const onPress = vi.fn();
  render(<Example onPress={onPress} />);
  const button = screen.getByRole('button');
  const press = (detail: number) => {
    fireEvent.mouseDown(button, { detail });
    fireEvent.click(button, { detail });
  };
  press(2);
  expect(onPress).not.toHaveBeenCalled();
  press(1);
  press(2);
  expect(onPress).toHaveBeenCalledTimes(2);
});

it('refuses every Escape while something is being sent, and none after that', () => {
  const { rerender } = render(<Example isSending />);
  expect([escape(), escape()]).toEqual([false, false]);
  expect(dialog()).toHaveAttribute('closedby', 'none');
  rerender(<Example />);
  expect(escape()).toBe(true);
  expect(dialog()).not.toHaveAttribute('closedby');
});

it('keeps the second press of the double click that closed it from the page, and no other', () => {
  const onPress = vi.fn();
  const page = <a href="#leagues" onMouseDown={onPress} onClick={onPress} children="Leagues" />;
  const { rerender } = render(
    <>
      {page}
      <Example />
    </>,
  );
  const press = (detail: number) => {
    const link = screen.getByRole('link');
    const goesOn = [fireEvent.mouseDown(link, { detail }), fireEvent.click(link, { detail })];
    const presses = onPress.mock.calls.length;
    onPress.mockReset();
    return [...goesOn, presses];
  };
  rerender(<>{page}</>);
  expect(press(2)).toEqual([false, false, 0]);
  expect(press(3)).toEqual([false, false, 0]);
  // The next one is meant for the page, and so is a double click there.
  expect(press(1)).toEqual([true, true, 2]);
  expect(press(2)).toEqual([true, true, 2]);
});

it('lets the keyboard press the page after it closed', () => {
  const onPress = vi.fn();
  const page = <button onClick={onPress}>Page</button>;
  const { rerender } = render(
    <>
      {page}
      <Example />
    </>,
  );
  rerender(<>{page}</>);
  fireEvent.click(screen.getByRole('button'), { detail: 0 });
  expect(onPress).toHaveBeenCalledTimes(1);
});
