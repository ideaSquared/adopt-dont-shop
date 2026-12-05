import { Badge, Button, toast } from '@adopt-dont-shop/lib.components';

import { useSignIn } from '../hooks/useSignIn';
import * as styles from '../App.css';
import { copyText } from '../utils/copy-text';
import { formatLogins } from '../utils/format-logins';
import { APP_LABEL, appUrl, humanise, isHostedSimulator, stagingLoginUrl } from '../utils/labels';
import type { AppName, Login } from '../utils/logins';
import { LatestEmail } from './LatestEmail';

const copy = (text: string, what: string) => {
  copyText(text)
    .then(() => toast.success(`${what} copied`))
    .catch(() => toast.error(`Could not copy the ${what.toLowerCase()}`));
};

type LoginListProps = { logins: Login[]; canReadEmail: boolean };

// The logins a recipe generated. Each password is shown here once and is not stored.
export const LoginList = ({ logins, canReadEmail }: LoginListProps) => {
  const signIn = useSignIn();

  const handleSignIn = (login: Login, app: AppName) => {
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

  // Hosted on staging: hand over the password and open the app's sign-in page (see labels.ts).
  const handleOpenSignIn = (login: Login, app: AppName) => {
    window.open(stagingLoginUrl(app), '_blank', 'noopener');
    copy(login.password, 'Password');
  };

  const hosted = isHostedSimulator(window.location);

  return (
    <>
      {logins.length > 1 && (
        <div className={styles.actions}>
          <Button
            variant='outline'
            size='sm'
            className={styles.touchButton}
            onClick={() => copy(formatLogins(logins), 'Logins')}
          >
            Copy all logins
          </Button>
        </div>
      )}
      <ul className={styles.logins} aria-label='Logins'>
        {logins.map(login => (
          <li key={login.email} className={styles.login}>
            <div className={styles.loginHeader}>
              <h4 className={styles.loginTitle}>{humanise(login.role)}</h4>
              {login.app !== null && <Badge variant='neutral'>{login.app} app</Badge>}
            </div>
            <dl className={styles.ids}>
              <dt className={styles.idName}>Email</dt>
              <dd className={styles.code}>{login.email}</dd>
              <dt className={styles.idName}>Password</dt>
              <dd className={styles.code}>{login.password}</dd>
            </dl>
            <div className={styles.actions}>
              {login.app !== null && hosted && (
                <Button
                  className={styles.wrapLabel}
                  onClick={() => login.app !== null && handleOpenSignIn(login, login.app)}
                >
                  Copy password and open {APP_LABEL[login.app]}
                </Button>
              )}
              {login.app !== null && !hosted && (
                <Button
                  className={styles.wrapLabel}
                  isLoading={signIn.isPending && signIn.variables?.email === login.email}
                  onClick={() => login.app !== null && handleSignIn(login, login.app)}
                >
                  Sign in to {APP_LABEL[login.app]}
                </Button>
              )}
              <Button
                variant='outline'
                size='sm'
                className={styles.touchButton}
                onClick={() => copy(login.email, 'Email')}
              >
                Copy email
              </Button>
              <Button
                variant='outline'
                size='sm'
                className={styles.touchButton}
                onClick={() => copy(login.password, 'Password')}
              >
                Copy password
              </Button>
              {canReadEmail && <LatestEmail email={login.email} />}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
};
