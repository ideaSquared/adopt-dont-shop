import { Badge, Button, toast } from '@adopt-dont-shop/lib.components';

import { useSignInTo } from '../hooks/useSignInTo';
import * as styles from '../App.css';
import { copyText } from '../utils/copy-text';
import { formatLogins } from '../utils/format-logins';
import { APP_LABEL, humanise } from '../utils/labels';
import type { Login } from '../utils/logins';
import { LatestEmail } from './LatestEmail';

const copy = (text: string, what: string) => {
  copyText(text)
    .then(() => toast.success(`${what} copied`))
    .catch(() => toast.error(`Could not copy the ${what.toLowerCase()}`));
};

type LoginListProps = { logins: Login[]; canReadEmail: boolean };

// The logins a recipe generated, with their passwords (also kept in the created list).
export const LoginList = ({ logins, canReadEmail }: LoginListProps) => {
  const { signInTo, pendingEmail } = useSignInTo();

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
              {login.app !== null && (
                <Button
                  className={styles.wrapLabel}
                  isLoading={pendingEmail === login.email}
                  onClick={() => login.app !== null && signInTo(login, login.app)}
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
