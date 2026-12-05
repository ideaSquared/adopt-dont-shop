import { AuthLayout, LoginForm, redirectTargetFromState } from '@adopt-dont-shop/lib.auth';
import { ManageCookiesLink } from '@adopt-dont-shop/lib.legal';
import { Link, useLocation, useNavigate } from 'react-router';
import { configuredAppUrl } from '../utils/app-links';
import * as styles from './LoginPage.css';

const AppName = ({ name, url }: { name: string; url: string | undefined }) =>
  url ? (
    <a href={url}>
      <strong>{name}</strong>
    </a>
  ) : (
    <strong>{name}</strong>
  );

export const LoginPage = () => {
  const navigate = useNavigate();
  const location = useLocation();

  const from = redirectTargetFromState(location.state);
  const clientAppUrl = configuredAppUrl(import.meta.env.VITE_CLIENT_APP_URL);
  const rescueAppUrl = configuredAppUrl(import.meta.env.VITE_RESCUE_APP_URL);

  const handleSuccess = () => {
    navigate(from, { replace: true });
  };

  const handleForgotPassword = () => {
    navigate('/forgot-password');
  };

  return (
    <AuthLayout
      title='Admin Portal'
      subtitle='System administration and management'
      footer={
        <>
          <div className={styles.registerPrompt}>
            <p>Need an admin account?</p>
            <Link to='/register'>Request access</Link>
          </div>
          <div className={styles.manageCookies}>
            <ManageCookiesLink />
          </div>
        </>
      }
    >
      <LoginForm
        onSuccess={handleSuccess}
        showForgotPassword={true}
        onForgotPassword={handleForgotPassword}
        helperText={
          <div className={styles.helperText}>
            <strong>Administrators Only:</strong> This app is for system administrators and
            moderators. <br />
            Pet adopters should use the <AppName name='Client App' url={clientAppUrl} />. <br />
            Rescue staff should use the <AppName name='Rescue App' url={rescueAppUrl} />.
          </div>
        }
      />
    </AuthLayout>
  );
};
