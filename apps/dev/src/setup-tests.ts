import '@testing-library/jest-dom/vitest';

// jsdom lacks the pointer-capture and scroll APIs Radix Select calls when it opens.
Object.assign(window.HTMLElement.prototype, {
  hasPointerCapture: () => false,
  setPointerCapture: () => undefined,
  releasePointerCapture: () => undefined,
  scrollIntoView: () => undefined,
});
