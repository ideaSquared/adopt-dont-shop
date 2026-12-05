import React from 'react';
import { InstallPwaBanner, SkipLink, SourceCodeLink } from '@adopt-dont-shop/lib.components';
import { ManageCookiesLink } from '@adopt-dont-shop/lib.legal';
import Navigation from './Navigation';
import { usePageTitle } from '../../hooks/usePageTitle';
import { SanctionBannerHost } from '@adopt-dont-shop/lib.auth';
import * as styles from './Layout.css';

interface LayoutProps {
  children: React.ReactNode;
}

const Layout: React.FC<LayoutProps> = ({ children }) => {
  usePageTitle();
  return (
    <div className={styles.appLayout}>
      <SkipLink />
      <Navigation />
      <div className={styles.mainColumn}>
        {/* ADS C4-5: dismissible sanction banner sits above the main-content
            target so the SkipLink still bypasses it to '#main-content'. */}
        <SanctionBannerHost />
        <main id="main-content" className={styles.mainContent} tabIndex={-1}>
          {children}
        </main>
        <footer className={styles.layoutFooter}>
          <SourceCodeLink />
          <ManageCookiesLink />
        </footer>
      </div>
      <InstallPwaBanner appName="Rescue Portal" />
    </div>
  );
};

export default Layout;
