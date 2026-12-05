import { AuthLayout, LoginForm, redirectTargetFromState } from '@adopt-dont-shop/lib.auth';
import { ManageCookiesLink } from '@adopt-dont-shop/lib.legal';
import { Link, useLocation, useNavigate } from 'react-router';
import * as styles from './LoginPage.css';

const LoginPage = () => {
  const navigate = useNavigate();
  const location = useLocation();

  const handleSuccess = () => {
    navigate(redirectTargetFromState(location.state), { replace: true });
  };

  return (
    <AuthLayout
      title="Rescue Staff Sign In"
      subtitle="Welcome back to the Rescue Management System"
      footer={
        <div className={styles.manageCookies}>
          <ManageCookiesLink />
        </div>
      }
    >
      <div className={styles.authLinks}>
        <LoginForm
          onSuccess={handleSuccess}
          showForgotPassword={true}
          onForgotPassword={() => navigate('/forgot-password')}
          helperText={
            <div className={styles.helperText}>
              <strong>Rescue staff only.</strong> If you were invited, open the link in your
              invitation email to set up your account. <br />
              New rescue? <Link to="/register-rescue">Register your rescue</Link>. <br />
              Looking to adopt a pet? Use the adopter site. Running the platform? Use the admin
              site.
            </div>
          }
        />
      </div>
    </AuthLayout>
  );
};

export default LoginPage;
