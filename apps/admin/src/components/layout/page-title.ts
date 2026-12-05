// Labels match the sidebar, so the header names the section the user picked.
const TITLES_BY_SECTION: Record<string, string> = {
  analytics: 'Analytics',
  users: 'Users',
  rescues: 'Rescues',
  pets: 'Pets',
  applications: 'Applications',
  inbox: 'Inbox',
  moderation: 'Moderation',
  support: 'Support Tickets',
  messages: 'Messages',
  notifications: 'Broadcast',
  'content-management': 'Content Management',
  audit: 'Audit Logs',
  security: 'Security Center',
  'privacy-tools': 'Privacy Tools',
  'field-permissions': 'Field Permissions',
  reports: 'Reports',
  account: 'Account Settings',
};

export const pageTitleFor = (pathname: string): string | undefined => {
  if (pathname === '/') {
    return 'Dashboard';
  }
  const section = pathname.split('/')[1];
  return TITLES_BY_SECTION[section];
};
