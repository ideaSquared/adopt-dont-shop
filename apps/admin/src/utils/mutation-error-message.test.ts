import { describe, it, expect } from 'vitest';
import { mutationErrorMessage } from './mutation-error-message';

const apiError = (status: number) => Object.assign(new Error('boom'), { status });

describe('mutationErrorMessage', () => {
  it('tells the user when they lack permission', () => {
    expect(mutationErrorMessage(apiError(403))).toBe(
      "You don't have permission to do that. Ask an administrator if you need access."
    );
  });

  it('asks the user to wait when rate limited', () => {
    expect(mutationErrorMessage(apiError(429))).toBe(
      'Too many requests. Wait a moment and try again.'
    );
  });

  it('asks the user to sign in again when the session has expired', () => {
    expect(mutationErrorMessage(apiError(401))).toBe(
      'Your session has expired. Sign in again to continue.'
    );
  });

  it('suggests a connection problem for network failures', () => {
    expect(mutationErrorMessage(new TypeError('Failed to fetch'))).toBe(
      'Could not reach the server. Check your connection and try again.'
    );
  });

  it('falls back to a generic message without leaking server details', () => {
    expect(mutationErrorMessage(apiError(500))).toBe('Something went wrong. Please try again.');
    expect(mutationErrorMessage('nope')).toBe('Something went wrong. Please try again.');
  });
});
