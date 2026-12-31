/** Some in-app browsers never answer. Nobody waits longer than this for a button. */
const ANSWER_LIMIT_MS = 1500;

/**
 * Puts the text of an element on the clipboard. Call it directly in the click, before any await:
 * browsers allow copying only as an answer to the user. False: no way worked, or it was aborted.
 */
export async function copyText(element: HTMLElement, signal: AbortSignal): Promise<boolean> {
  const text = element.textContent;
  return copyNow(element, text) || (await writeText(text, signal));
}

/**
 * execCommand is deprecated, but every browser still has it. It also works where the newer clipboard
 * is missing, refused or silent, as inside other apps, and it answers at once.
 */
function copyNow(element: HTMLElement, text: string): boolean {
  const selection = window.getSelection();
  const before =
    selection && Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i));
  let written = false;
  const write = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    written = true;
  };
  document.addEventListener('copy', write, { once: true });
  try {
    // Safari copies only when something is selected.
    selection?.selectAllChildren(element);
    // Its answer alone isn't enough: some browsers say true and copy nothing.
    return document.execCommand('copy') && written;
  } catch {
    return false;
  } finally {
    document.removeEventListener('copy', write);
    selection?.removeAllRanges();
    before?.forEach((range) => selection?.addRange(range));
  }
}

function writeText(text: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (isCopied: boolean) => {
      clearTimeout(limit);
      signal.removeEventListener('abort', stop);
      resolve(isCopied);
    };
    const stop = () => finish(false);
    const limit = setTimeout(stop, ANSWER_LIMIT_MS);
    signal.addEventListener('abort', stop);
    try {
      // Browsers leave the clipboard out on a page without HTTPS, and people can refuse it.
      navigator.clipboard.writeText(text).then(() => finish(true), stop);
    } catch {
      stop();
    }
  });
}
