import { toast } from '@adopt-dont-shop/lib.components';

import { appUrl, isHostedSimulator, stagingSignInUrl } from '../utils/labels';
import type { AppName, Login } from '../utils/logins';
import { useSignIn } from './useSignIn';

// One click: sign the browser in as a login and open the app it belongs to.
export const useSignInTo = () => {
  const signIn = useSignIn();

  const signInTo = (login: Login, app: AppName) => {
    // Hosted on staging this app's session cookies stay on its own hostname, so the app signs
    // itself in from the login in the link instead (see stagingSignInUrl).
    if (isHostedSimulator(window.location)) {
      window.open(stagingSignInUrl(app, login), '_blank', 'noopener');
      return;
    }
    // Open the tab inside the click, so a popup blocker allows it, and send it to the app once
    // the browser is signed in.
    const tab = window.open('', '_blank');
    signIn.mutate(
      { email: login.email, password: login.password },
      {
        onSuccess: () => {
          if (tab !== null) {
            tab.location.href = appUrl(app, window.location);
          }
        },
        onError: error => {
          tab?.close();
          toast.error(error.message);
        },
      }
    );
  };

  // The email whose sign-in is in flight, for a loading state on its button.
  const pendingEmail = signIn.isPending ? (signIn.variables?.email ?? null) : null;

  return { signInTo, pendingEmail };
};
