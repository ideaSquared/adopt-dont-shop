import { useEffect } from 'react';
import { useLocation } from 'react-router';

const SITE_TITLE = "Adopt Don't Shop";
const HOME_TITLE = "Adopt Don't Shop - Find Your Perfect Pet";

const PAGE_TITLES: ReadonlyArray<readonly [string, string]> = [
  ['/login', 'Sign in'],
  ['/register', 'Create an account'],
  ['/verify-email', 'Verify your email'],
  ['/check-your-email', 'Check your email'],
  ['/forgot-password', 'Forgot password'],
  ['/reset-password', 'Reset password'],
  ['/confirm-email-change', 'Confirm email change'],
  ['/discover', 'Discover pets'],
  ['/search', 'Search'],
  ['/pets', 'Pet details'],
  ['/rescues', 'Rescue details'],
  ['/foster/requests', 'Foster request'],
  ['/reference-response', 'Give a reference'],
  ['/apply', 'Apply to adopt'],
  ['/applications', 'Applications'],
  ['/profile', 'Profile'],
  ['/favorites', 'Favourites'],
  ['/match/top-picks', 'Top picks'],
  ['/match/onboarding', 'Find your match'],
  ['/onboarding', 'Welcome'],
  ['/notifications', 'Notifications'],
  ['/chat', 'Messages'],
  ['/blog', 'Blog'],
  ['/help', 'Help'],
  ['/terms', 'Terms of service'],
  ['/privacy', 'Privacy policy'],
  ['/cookies', 'Cookies'],
  ['/about', 'About us'],
  ['/contact', 'Contact us'],
];

const matchesPrefix = (pathname: string, prefix: string): boolean =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

export const pageTitleFor = (pathname: string): string => {
  if (pathname === '/') {
    return HOME_TITLE;
  }
  const match = PAGE_TITLES.filter(([prefix]) => matchesPrefix(pathname, prefix)).sort(
    (a, b) => b[0].length - a[0].length
  )[0];
  return match ? `${match[1]} | ${SITE_TITLE}` : SITE_TITLE;
};

/** Keeps the browser tab title in step with the page, so tabs and history are told apart. */
export const usePageTitle = (): void => {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = pageTitleFor(pathname);
  }, [pathname]);
};
