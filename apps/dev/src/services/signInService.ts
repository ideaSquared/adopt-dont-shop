import { z } from 'zod';

import { apiService } from './libraryServices';

// The gateway answers 200 without a session when it still needs a second step.
const LoginResponseSchema = z.object({
  twoFactorRequired: z.boolean().optional(),
  emailVerificationRequired: z.boolean().optional(),
});

// Signs the browser in as an account. The gateway sets the session cookies for this host; the
// other apps on other ports of the same host pick the session up on their next load.
export const signInService = {
  signIn: async (email: string, password: string): Promise<void> => {
    const response = LoginResponseSchema.parse(
      await apiService.post<unknown>('/api/v1/auth/login', { email, password })
    );
    if (response.twoFactorRequired) {
      throw new Error('This account needs a two-factor code. Sign in from the app instead.');
    }
    if (response.emailVerificationRequired) {
      throw new Error("This account's email is not verified, so it cannot sign in yet.");
    }
  },
};
