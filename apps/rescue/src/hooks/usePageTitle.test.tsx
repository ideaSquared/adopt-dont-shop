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
    ['/', "Dashboard | Rescue Portal | Adopt Don't Shop"],
    ['/pets', "Pets | Rescue Portal | Adopt Don't Shop"],
    ['/pets/pet-1', "Pets | Rescue Portal | Adopt Don't Shop"],
    ['/communication', "Messages | Rescue Portal | Adopt Don't Shop"],
    ['/check-ins', "Check-ins | Rescue Portal | Adopt Don't Shop"],
    ['/my-visits', "My visits | Rescue Portal | Adopt Don't Shop"],
    ['/visit-slots', "Visit slots | Rescue Portal | Adopt Don't Shop"],
    ['/user-settings', "My Settings | Rescue Portal | Adopt Don't Shop"],
    ['/settings', "Settings | Rescue Portal | Adopt Don't Shop"],
    ['/nowhere', "Rescue Portal | Adopt Don't Shop"],
  ])('%s is titled %s', (path, title) => {
    expect(pageTitleFor(path)).toBe(title);
  });

  it('sets the document title for the current route', () => {
    render(
      <MemoryRouter initialEntries={['/applications']}>
        <Probe />
      </MemoryRouter>
    );

    expect(document.title).toBe("Applications | Rescue Portal | Adopt Don't Shop");
  });
});
