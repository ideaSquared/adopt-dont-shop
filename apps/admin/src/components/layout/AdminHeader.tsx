import React from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import { Avatar, Button, DropdownMenu } from '@adopt-dont-shop/lib.components';
import { ChevronDown, LogOut, Menu, Settings, User } from 'lucide-react';
import * as styles from './AdminHeader.css';
import { pageTitleFor } from './page-title';

interface AdminHeaderProps {
  // Opens the off-canvas sidebar drawer on narrow viewports. The trigger is
  // hidden on desktop where the sidebar is always visible.
  onMobileMenuOpen?: () => void;
}

export const AdminHeader: React.FC<AdminHeaderProps> = ({ onMobileMenuOpen }) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pageTitle = pageTitleFor(pathname);
  const handleLogout = () => {
    logout();
  };

  const getInitials = (firstName?: string, lastName?: string) => {
    if (!firstName && !lastName) {
      return 'A';
    }
    return `${firstName?.[0] || ''}${lastName?.[0] || ''}`.toUpperCase();
  };

  const getUserRole = () => {
    if (!user?.userType) {
      return 'Admin';
    }
    return user.userType.replace('_', ' ');
  };

  const initials = getInitials(user?.firstName, user?.lastName);
  // The accessible name must contain the trigger's visible text (WCAG 2.5.3).
  const userMenuLabel = `${initials} ${user?.firstName} ${user?.lastName} ${getUserRole()}, user menu`;

  return (
    <header className={styles.headerContainer}>
      <div className={styles.mobileMenu}>
        <Button
          variant='outline'
          size='sm'
          className={styles.mobileMenuButton}
          onClick={onMobileMenuOpen}
          aria-label='Open navigation menu'
        >
          <Menu size='1em' />
        </Button>
      </div>
      {pageTitle && (
        <span className={styles.pageTitle} data-testid='header-page-title'>
          {pageTitle}
        </span>
      )}
      {/* Global search and notifications removed (ADS-744) — both were non-functional dead UI.
          Re-add once product specs an actual search/notifications backend. */}

      <div className={styles.headerActions}>
        <DropdownMenu
          triggerLabel='User menu'
          align='end'
          items={[
            { label: 'Profile', icon: <User size='1em' />, onClick: () => navigate('/account') },
            {
              label: 'Account Settings',
              icon: <Settings size='1em' />,
              onClick: () => navigate('/account'),
            },
            {
              label: 'Sign Out',
              icon: <LogOut size='1em' />,
              onClick: handleLogout,
              danger: true,
              separatorBefore: true,
            },
          ]}
          trigger={
            <button type='button' className={styles.userButton} aria-label={userMenuLabel}>
              <Avatar
                size='sm'
                name={`${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim()}
                initials={initials}
              />{' '}
              <div className={styles.userInfo}>
                <span className={styles.userName}>
                  {user?.firstName} {user?.lastName}
                </span>{' '}
                <span className={styles.userRole}>{getUserRole()}</span>
              </div>
              <ChevronDown size='1em' />
            </button>
          }
        />
      </div>
    </header>
  );
};
