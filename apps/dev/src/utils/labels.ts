import type { AppName } from './logins';

// `rescueOwner` -> `Rescue owner`, `create-kit` -> `Create kit`.
export const humanise = (name: string): string => {
  const words = name
    .replace(/[-_]/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const APP_LABEL: Readonly<Record<AppName, string>> = {
  client: 'the client app',
  admin: 'the admin app',
  rescue: 'the rescue app',
};

const APP_PORT: Readonly<Record<AppName, number>> = { client: 3000, admin: 3001, rescue: 3002 };

// Same host as this app, so the session cookies the sign-in set are sent there too.
export const appUrl = (app: AppName, location: Pick<Location, 'protocol' | 'hostname'>): string =>
  `${location.protocol}//${location.hostname}:${APP_PORT[app]}/`;

export const STAGING_INBOX_URL = 'https://staging-mail.adoptdontshop.app';
