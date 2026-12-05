import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

const firstSegment = (pathname: string): string => pathname.split('/')[1] ?? '';
const depth = (pathname: string): number => pathname.split('/').filter(Boolean).length;

// Opening an item from its list, stepping between items, or changing filters
// keeps the page where it is; going to another page or back up to a list starts
// at the top.
const shouldScrollToTop = (previous: string, next: string): boolean => {
  if (previous === next) {
    return false;
  }
  const sameSection = firstSegment(previous) === firstSegment(next);
  return !(sameSection && depth(next) >= depth(previous));
};

export const ScrollToTop: React.FC = () => {
  const { pathname } = useLocation();
  const previous = useRef(pathname);

  useEffect(() => {
    if (shouldScrollToTop(previous.current, pathname)) {
      window.scrollTo(0, 0);
    }
    previous.current = pathname;
  }, [pathname]);

  return null;
};
