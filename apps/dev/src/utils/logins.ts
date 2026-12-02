export type AppName = 'client' | 'admin' | 'rescue';

export type Login = {
  role: string;
  email: string;
  password: string;
  // The app this account signs in to; null for a role this tool does not know.
  app: AppName | null;
};

const APP_FOR_ROLE: Readonly<Record<string, AppName>> = {
  adopter: 'client',
  owner: 'rescue',
  rescueOwner: 'rescue',
  admin: 'admin',
  moderator: 'admin',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// A recipe returns each generated login as `<role>Email` + `<role>Password`, or a bare
// `email` + `password` for the single adopter `create-adopter` makes.
export const findLogins = (result: unknown): Login[] => {
  if (!isRecord(result)) {
    return [];
  }
  return Object.keys(result)
    .filter(key => key === 'email' || key.endsWith('Email'))
    .flatMap(key => {
      const prefix = key === 'email' ? '' : key.slice(0, -'Email'.length);
      const email = result[key];
      const password = result[prefix === '' ? 'password' : `${prefix}Password`];
      if (typeof email !== 'string' || typeof password !== 'string') {
        return [];
      }
      const role = prefix === '' ? 'adopter' : prefix;
      return [{ role, email, password, app: APP_FOR_ROLE[role] ?? null }];
    });
};
