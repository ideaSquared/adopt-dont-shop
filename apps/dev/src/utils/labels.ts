import type { AppName, Login } from './logins';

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

// The hosted copy of this app on staging (deploy/gateway/nginx.conf). Its session cookies belong to
// this hostname only, so it cannot sign the browser in to the other staging apps.
const HOSTED_SIMULATOR = 'staging-simulator.adoptdontshop.app';

const STAGING_APP_ORIGIN: Readonly<Record<AppName, string>> = {
  client: 'https://staging.adoptdontshop.app',
  admin: 'https://staging-admin.adoptdontshop.app',
  rescue: 'https://staging-rescue.adoptdontshop.app',
};

export const isHostedSimulator = (location: Pick<Location, 'hostname'>): boolean =>
  location.hostname === HOSTED_SIMULATOR;

export const stagingLoginUrl = (app: AppName): string => `${STAGING_APP_ORIGIN[app]}/login`;

// The app's sign-in page with the login after the #, which the staging apps sign in with and then
// remove from the address (packages/lib.auth/src/utils/demo-login.ts, which names the same fields).
// The fragment is never sent to a server.
export const stagingSignInUrl = (app: AppName, login: Pick<Login, 'email' | 'password'>): string =>
  `${stagingLoginUrl(app)}#${new URLSearchParams({
    'demo-email': login.email,
    'demo-password': login.password,
  }).toString()}`;

export const STAGING_INBOX_URL = 'https://staging-mail.adoptdontshop.app';
