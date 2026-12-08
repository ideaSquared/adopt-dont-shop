import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { pageTitleFor, usePageTitle } from './usePageTitle';

const Probe = () => {
  usePageTitle();
  return null;
};

describe('page titles', () => {
  it.each([
    ['/', "Dashboard | Admin Dashboard - Adopt Don't Shop"],
    ['/login', "Sign in | Admin Dashboard - Adopt Don't Shop"],
    ['/users/user-1', "Users | Admin Dashboard - Adopt Don't Shop"],
    ['/notifications/broadcast', "Broadcast notifications | Admin Dashboard - Adopt Don't Shop"],
    ['/reports/new', "Reports | Admin Dashboard - Adopt Don't Shop"],
    ['/security/sessions', "Security centre | Admin Dashboard - Adopt Don't Shop"],
    ['/nowhere', "Admin Dashboard - Adopt Don't Shop"],
  ])('%s is titled %s', (path, title) => {
    expect(pageTitleFor(path)).toBe(title);
  });

  it('sets the document title for the current route', () => {
    render(
      <MemoryRouter initialEntries={['/audit']}>
        <Probe />
      </MemoryRouter>
    );

    expect(document.title).toBe("Audit log | Admin Dashboard - Adopt Don't Shop");
  });
});
