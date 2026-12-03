import { humanise } from './labels';
import type { Login } from './logins';

const formatLogin = ({ role, app, email, password }: Login): string =>
  `${humanise(role)}${app === null ? '' : ` (${app} app)`}: ${email} / ${password}`;

// One login per line, for pasting somewhere the whole set is needed at once.
export const formatLogins = (logins: readonly Login[]): string =>
  logins.map(formatLogin).join('\n');
