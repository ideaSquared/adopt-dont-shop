import { useEffect } from 'react';
import { useLocation } from 'react-router';

const SITE_TITLE = "Admin Dashboard - Adopt Don't Shop";

const PAGE_TITLES: ReadonlyArray<readonly [string, string]> = [
  ['/login', 'Sign in'],
  ['/register', 'Create an account'],
  ['/forgot-password', 'Forgot password'],
  ['/reset-password', 'Reset password'],
  ['/users', 'Users'],
  ['/rescues', 'Rescues'],
  ['/pets', 'Pets'],
  ['/applications', 'Applications'],
  ['/inbox', 'Inbox'],
  ['/moderation', 'Moderation'],
  ['/support', 'Support'],
  ['/messages', 'Messages'],
  ['/notifications/broadcast', 'Broadcast notifications'],
  ['/analytics', 'Analytics'],
  ['/reports', 'Reports'],
  ['/content-management', 'Content management'],
  ['/field-permissions', 'Field permissions'],
  ['/privacy-tools', 'Privacy tools'],
  ['/audit', 'Audit log'],
  ['/account', 'Account settings'],
  ['/security', 'Security centre'],
];

const matchesPrefix = (pathname: string, prefix: string): boolean =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

export const pageTitleFor = (pathname: string): string => {
  if (pathname === '/') {
    return `Dashboard | ${SITE_TITLE}`;
  }
  const match = PAGE_TITLES.find(([prefix]) => matchesPrefix(pathname, prefix));
  return match ? `${match[1]} | ${SITE_TITLE}` : SITE_TITLE;
};

/** Keeps the browser tab title in step with the page, so tabs and history are told apart. */
export const usePageTitle = (): void => {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = pageTitleFor(pathname);
  }, [pathname]);
};
