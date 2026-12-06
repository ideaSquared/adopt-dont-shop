// How a rescue reaches us about its plan. The address is deployment config
// (VITE_SUPPORT_EMAIL), never written into the code. Unset or malformed, there is
// no address and the page just says the team manages plans.

// One plain mailbox. No whitespace, commas, semicolons, '?' or angle brackets, so a
// value cannot add recipients or mail headers to the link built from it.
const SINGLE_MAILBOX = /^[^\s@<>"',;?&]+@[^\s@<>"',;?&]+\.[^\s@<>"',;?&]+$/;

export const getSupportEmail = (): string | undefined => {
  const value = import.meta.env.VITE_SUPPORT_EMAIL?.trim();
  return value && SINGLE_MAILBOX.test(value) ? value : undefined;
};

export const supportMailtoHref = (address: string, subject: string): string =>
  `mailto:${address}?subject=${encodeURIComponent(subject)}`;
