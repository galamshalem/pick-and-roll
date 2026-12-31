import { act, fireEvent, render, screen } from '@testing-library/react';
import { InviteCode } from './InviteCode';

const CODE = 'FRDAYHPS';
const COPIED = 'Copied. Send it to a friend.';
const BY_HAND = "Your browser didn't allow copying. The code is selected, so copy it yourself.";

const refused = () => Promise.reject(new DOMException('No', 'NotAllowedError'));
const silent = () => new Promise<void>(() => {});

let pasted: string | null;

beforeEach(() => {
  vi.useFakeTimers();
  pasted = null;
});

afterEach(() => {
  vi.useRealTimers();
  // jsdom has neither of them.
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(document, 'execCommand');
  window.getSelection()?.removeAllRanges();
});

function setClipboard(writeText?: (text: string) => Promise<void>) {
  const value = writeText && { writeText };
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

/** As a browser does it: the page's listener decides what is copied. */
function setExecCommand({ answer = true, fires = true } = {}) {
  const value = vi.fn(() => {
    const setData = (_type: string, text: string) => (pasted = text);
    const event = new Event('copy', { bubbles: true, cancelable: true });
    if (fires) document.body.dispatchEvent(Object.assign(event, { clipboardData: { setData } }));
    return answer;
  });
  Object.defineProperty(document, 'execCommand', { value, configurable: true });
  return value;
}

const button = () => screen.getByRole('button', { name: 'Copy code' });
const words = () => button().querySelector('[data-copied]')!.getAttribute('data-copied');
const status = () => screen.getByRole('status');
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function press(wait = 0) {
  fireEvent.click(button());
  await pass(wait);
}

describe.each([
  ['refused', refused],
  ['missing', undefined],
  ['silent', silent],
])('with a clipboard that is %s', (_, writeText) => {
  beforeEach(() => setClipboard(writeText));

  it('copies the older way, at once', async () => {
    setExecCommand();
    render(<InviteCode code={CODE} />);
    await press();
    expect(pasted).toBe(CODE);
    expect(status()).toHaveTextContent(COPIED);
    expect(words()).toBe('true');
    expect(window.getSelection()?.toString()).toBe('');
  });

  it.each([
    ['is missing', () => {}],
    ['answers no', () => setExecCommand({ answer: false })],
    ['says yes but copies nothing', () => setExecCommand({ fires: false })],
  ])('selects the code when the older way %s', async (_name, prepare) => {
    prepare();
    render(<InviteCode code={CODE} />);
    await press(1500);
    expect(status()).toHaveTextContent(BY_HAND);
    expect(window.getSelection()?.toString()).toBe(CODE);
    expect(words()).toBe('false');
  });
});

it('uses the clipboard when only that works', async () => {
  const writeText = vi.fn(() => Promise.resolve());
  setClipboard(writeText);
  setExecCommand({ answer: false });
  render(<InviteCode code={CODE} />);
  await press();
  expect(writeText).toHaveBeenCalledWith(CODE);
  expect(status()).toHaveTextContent(COPIED);
});

it('says "Copied" on the button for two seconds after the last press, and announces each', async () => {
  const copy = setExecCommand();
  render(<InviteCode code={CODE} />);
  await press();
  await pass(1500);
  const first = status().firstElementChild;
  await press();
  await pass(1500);
  expect(copy).toHaveBeenCalledTimes(2);
  expect(status()).toHaveTextContent(COPIED);
  expect(status().firstElementChild).not.toBe(first);
  expect(words()).toBe('true');
  await pass(500);
  expect(words()).toBe('false');
  expect(status()).toHaveTextContent(COPIED);
});

it('forgets a press without an answer when the next one works', async () => {
  setClipboard(silent);
  render(<InviteCode code={CODE} />);
  await press(1000);
  setExecCommand();
  await press(1000);
  expect(status()).toHaveTextContent(COPIED);
});

it("leaves the page's own copying alone afterwards", async () => {
  setExecCommand({ fires: false });
  render(<InviteCode code={CODE} />);
  await press(1500);
  expect(fireEvent.copy(document.body, { clipboardData: { setData: vi.fn() } })).toBe(true);
});

it.each([
  ['waiting for an answer', () => setClipboard(silent)],
  ['saying "Copied"', () => void setExecCommand()],
])('leaves no timer when the page closes while %s', async (_, prepare) => {
  prepare();
  const { unmount } = render(<InviteCode code={CODE} />);
  await press();
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
