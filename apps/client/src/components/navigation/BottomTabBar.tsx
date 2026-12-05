import React from 'react';
import { Hand, Heart, MessageCircle, Search, Star } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { Badge } from '@adopt-dont-shop/lib.components';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import { useChat } from '@/contexts/ChatContext';
import { useMatchPreferences } from '@/hooks/useMatchPreferences';
import { NavUserMenu } from './NavUserMenu';
import * as styles from './BottomTabBar.css';

type TabDef = {
  to: string;
  label: string;
  icon: React.ReactNode;
  badge?: number;
};

export const BottomTabBar: React.FC = () => {
  const { isAuthenticated } = useAuth();
  const { unreadMessageCount } = useChat();
  const { hasPreferences } = useMatchPreferences();
  const location = useLocation();

  // Anonymous visitors can still browse the public /discover and /search
  // surfaces, so the mobile bottom bar exposes those entry points. The
  // personalised tabs (Top Picks, Favorites, Messages, account menu) only
  // appear once authenticated.
  const tabs: TabDef[] = isAuthenticated
    ? [
        { to: '/discover', label: 'Discover', icon: <Hand size='1em' aria-hidden='true' /> },
        { to: '/search', label: 'Search', icon: <Search size='1em' aria-hidden='true' /> },
        {
          to: hasPreferences ? '/match/top-picks' : '/onboarding',
          label: 'Top Picks',
          icon: <Star size='1em' aria-hidden='true' />,
        },
        { to: '/favorites', label: 'Favourites', icon: <Heart size='1em' aria-hidden='true' /> },
        {
          to: '/chat',
          label: 'Messages',
          icon: <MessageCircle size='1em' aria-hidden='true' />,
          badge: unreadMessageCount,
        },
      ]
    : [
        { to: '/discover', label: 'Discover', icon: <Hand size='1em' aria-hidden='true' /> },
        { to: '/search', label: 'Search', icon: <Search size='1em' aria-hidden='true' /> },
      ];

  const isActive = (to: string) =>
    location.pathname === to || location.pathname.startsWith(`${to}/`);

  return (
    <nav className={styles.bar} aria-label='Primary'>
      <ul className={styles.tabs}>
        {tabs.map(tab => {
          const active = isActive(tab.to);
          const ariaLabel =
            tab.badge && tab.badge > 0 ? `${tab.label} (${tab.badge} unread)` : tab.label;
          return (
            <li className={styles.tabItem} key={tab.to}>
              <Link
                className={styles.tabLink({ active })}
                to={tab.to}
                aria-label={ariaLabel}
                aria-current={active ? 'page' : undefined}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.badge && tab.badge > 0 ? (
                  <span className={styles.badgeOverlay}>
                    <Badge variant='count' max={99}>
                      {tab.badge}
                    </Badge>
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
        {isAuthenticated && (
          <li className={styles.meTab}>
            <NavUserMenu label='Account' />
          </li>
        )}
      </ul>
    </nav>
  );
};
