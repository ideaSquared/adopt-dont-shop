import { useMutation } from '@tanstack/react-query';

import { signInService } from '../services/signInService';

export const useSignIn = () =>
  useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) =>
      signInService.signIn(email, password),
  });
