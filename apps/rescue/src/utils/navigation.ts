// A full-page navigation, behind a function so tests can observe it (jsdom does not let a test
// replace window.location.assign).
export const redirectTo = (url: string): void => {
  window.location.assign(url);
};
