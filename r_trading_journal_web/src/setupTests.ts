import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});

// jsdom does not implement ResizeObserver, scrollIntoView or scrollTo;
// polyfill them so components that depend on them (e.g. cmdk's Command, the
// AI import chat) don't crash in tests.
if (typeof window !== 'undefined') {
  if (!window.ResizeObserver) {
    window.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }

  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = function () {};
  }

  if (!Element.prototype.scrollTo) {
    Element.prototype.scrollTo = function () {};
  }
}
