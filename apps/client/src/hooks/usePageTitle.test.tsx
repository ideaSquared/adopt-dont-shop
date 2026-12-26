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
    ['/', "Adopt Don't Shop - Find Your Perfect Pet"],
    ['/login', "Sign in | Adopt Don't Shop"],
    ['/pets/pet-1', "Pet details | Adopt Don't Shop"],
    ['/applications/app-1', "Applications | Adopt Don't Shop"],
    ['/match/top-picks', "Top picks | Adopt Don't Shop"],
    ['/onboarding/quiz', "Welcome | Adopt Don't Shop"],
    ['/chat/conversation-1', "Messages | Adopt Don't Shop"],
    ['/foster/requests/request-1', "Foster request | Adopt Don't Shop"],
    ['/reference-response/token-1', "Give a reference | Adopt Don't Shop"],
    ['/nowhere', "Adopt Don't Shop"],
  ])('%s is titled %s', (path, title) => {
    expect(pageTitleFor(path)).toBe(title);
  });

  it('sets the document title for the current route', () => {
    render(
      <MemoryRouter initialEntries={['/favorites']}>
        <Probe />
      </MemoryRouter>
    );

    expect(document.title).toBe("Favourites | Adopt Don't Shop");
  });
});
