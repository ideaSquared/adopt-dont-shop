import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Record which user types the rescue app's auth provider admits.
const admitted: string[][] = [];
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  AuthProvider: ({
    allowedUserTypes,
    children,
  }: {
    allowedUserTypes: string[];
    children: React.ReactNode;
  }) => {
    admitted.push(allowedUserTypes);
    return children;
  },
}));
vi.mock('@adopt-dont-shop/lib.legal', () => ({ attachStoredCookieConsent: vi.fn() }));

import { AppWithAuth } from './AppWithAuth';

describe('AppWithAuth', () => {
  it('lets rescue staff and rescue volunteers sign in to the rescue app', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AppWithAuth>
          <p>signed in</p>
        </AppWithAuth>
      </QueryClientProvider>
    );

    expect(screen.getByText('signed in')).toBeInTheDocument();
    expect(admitted.at(-1)).toEqual(['rescue_staff', 'rescue_volunteer']);
  });
});
