import '@testing-library/jest-dom/vitest';

// jsdom has no layout, so it can't scroll.
window.scrollTo = () => {};
Element.prototype.scrollIntoView = () => {};

// jsdom has no modal dialogs either. The browser's own focus and Escape are tested in e2e.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  if (!this.open) return;
  this.open = false;
  this.dispatchEvent(new Event('close'));
};
