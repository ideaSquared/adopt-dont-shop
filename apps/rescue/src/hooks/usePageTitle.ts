import { useEffect } from 'react';
import { useLocation } from 'react-router';

const SITE_TITLE = "Rescue Portal | Adopt Don't Shop";

// Menu words, so the tab title matches what the person tapped to get here.
// Longest prefix wins; `/` only matches exactly.
const PAGE_TITLES: ReadonlyArray<readonly [string, string]> = [
  ['/user-settings', 'My Settings'],
  ['/applications', 'Applications'],
  ['/communication', 'Messages'],
  ['/visit-slots', 'Visit slots'],
  ['/my-visits', 'My visits'],
  ['/check-ins', 'Check-ins'],
  ['/analytics', 'Analytics'],
  ['/settings', 'Settings'],
  ['/foster', 'Foster'],
  ['/staff', 'Staff'],
  ['/pets', 'Pets'],
  ['/plan', 'Plan'],
];

export const pageTitleFor = (pathname: string): string => {
  if (pathname === '/') {
    return `Dashboard | ${SITE_TITLE}`;
  }
  const match = PAGE_TITLES.find(
    ([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  return match ? `${match[1]} | ${SITE_TITLE}` : SITE_TITLE;
};

/** Keeps the browser tab title in step with the page, so tabs and history are told apart. */
export const usePageTitle = (): void => {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = pageTitleFor(pathname);
  }, [pathname]);
};
