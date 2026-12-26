import React from 'react';
import { Link, Outlet } from 'react-router';
import { Logo, SkipLink } from '@adopt-dont-shop/lib.components';
import { ManageCookiesLink } from '@adopt-dont-shop/lib.legal';
import * as styles from './PublicAuthLayout.css';

/**
 * The frame around a referee's page. Referees have no account, so there is no app navigation.
 * The page's address holds their token: the logo loads a new document rather than navigating in
 * the app (StatsigContext relies on that), and the referrer policy keeps the path from the next page.
 */
export const RefereeLayout: React.FC = () => (
  <div className={styles.shell}>
    <meta name='referrer' content='strict-origin' />
    <SkipLink />
    <header className={styles.header}>
      <Link className={styles.logo} to='/' reloadDocument>
        <Logo size={32} showWordmark />
      </Link>
    </header>
    <main id='main-content' className={styles.main} tabIndex={-1}>
      <Outlet />
    </main>
    <footer className={styles.footer}>
      <ManageCookiesLink />
    </footer>
  </div>
);
