import React from 'react';
import { Link } from 'react-router';
import * as styles from './AuthCtas.css';

export const AuthCtas: React.FC = () => (
  <div className={styles.row}>
    <Link className={styles.ghostLink} to='/login'>
      Sign in
    </Link>
    <Link className={styles.solidLink} to='/register'>
      Sign up
    </Link>
  </div>
);
