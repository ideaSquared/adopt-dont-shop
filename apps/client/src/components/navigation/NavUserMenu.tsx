import React from 'react';
import { BookOpen, CircleHelp, FileText, Info, LogOut, Mail, Settings, User } from 'lucide-react';
import { useNavigate } from 'react-router';
import { Avatar, DropdownMenu, toast, useMediaQuery } from '@adopt-dont-shop/lib.components';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import { phoneLayout } from './phone-layout';
import * as styles from './NavUserMenu.css';

export type NavUserMenuProps = {
  className?: string;
  /** Visible text under the avatar, for placing the menu in the bottom tab bar. */
  label?: string;
};

export const NavUserMenu: React.FC<NavUserMenuProps> = ({ className, label }) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const isPhone = useMediaQuery(phoneLayout);

  if (!user) {
    return null;
  }

  const fullName = `${user.firstName} ${user.lastName}`.trim();
  // The Avatar shows these initials when there is no photo; the accessible name must contain
  // the visible text (WCAG 2.5.3).
  const initials = fullName
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part.charAt(0).toUpperCase())
    .join('');

  const handleLogout = async () => {
    try {
      await logout();
      toast.success("You've been signed out");
    } finally {
      navigate('/');
    }
  };

  return (
    <DropdownMenu
      triggerLabel={
        label
          ? `${label}, ${initials}, user menu for ${fullName}`
          : `${initials}, user menu for ${fullName}`
      }
      align='end'
      trigger={
        <button
          className={`${styles.triggerButton}${label ? ` ${styles.triggerWithLabel}` : ''}${className ? ` ${className}` : ''}`}
          type='button'
        >
          <Avatar name={fullName} src={user.profileImageUrl} size='sm' />
          {label && <span className={styles.triggerLabel}>{label}</span>}
        </button>
      }
      header={
        <div className={styles.identity}>
          <span className={styles.name}>{fullName}</span>
          <span className={styles.email}>{user.email}</span>
        </div>
      }
      items={[
        { label: 'Profile', icon: <User size='1em' />, onClick: () => navigate('/profile') },
        {
          label: 'My applications',
          icon: <FileText size='1em' />,
          onClick: () => navigate('/applications'),
        },
        {
          label: 'Settings',
          icon: <Settings size='1em' />,
          onClick: () => navigate('/profile?tab=settings'),
        },
        { label: 'Help', icon: <CircleHelp size='1em' />, onClick: () => navigate('/help') },
        // Phones have no navbar links and only tiny footer links, so Help and info live here.
        ...(isPhone
          ? [
              { label: 'Blog', icon: <BookOpen size='1em' />, onClick: () => navigate('/blog') },
              { label: 'About', icon: <Info size='1em' />, onClick: () => navigate('/about') },
              { label: 'Contact', icon: <Mail size='1em' />, onClick: () => navigate('/contact') },
            ]
          : []),
        {
          label: 'Log out',
          icon: <LogOut size='1em' />,
          onClick: handleLogout,
          danger: true,
          separatorBefore: true,
        },
      ]}
    />
  );
};
