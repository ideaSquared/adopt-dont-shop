// The specs create users, pets, invitations and applications with
// e2e+...@e2e.adoptdontshop.test addresses (helpers/factories.ts) and do not
// delete them. Against the dev stack they pile up in the developer's database
// (Staff, Applications, Analytics). So the dev stack is opt-in: the default is
// the isolated, throwaway stack (`pnpm e2e:isolated`).

const DEV_STACK_HOSTS = new Set(['localhost', '127.0.0.1']);
const DEV_STACK_GATEWAY_PORT = '4000';

type GuardEnv = { E2E_ALLOW_DEV_STACK?: string };

export const devStackRefusal = (apiUrl: string, env: GuardEnv): string | null => {
  const { hostname, port } = new URL(apiUrl);
  const isDevStack = DEV_STACK_HOSTS.has(hostname) && port === DEV_STACK_GATEWAY_PORT;
  if (!isDevStack || env.E2E_ALLOW_DEV_STACK === 'true') {
    return null;
  }
  return (
    `Refusing to run e2e against the dev stack (${apiUrl}): the specs leave test ` +
    'accounts and data in its database. Run `pnpm e2e:isolated` instead, or set ' +
    'E2E_ALLOW_DEV_STACK=true to run here anyway (see e2e/README.md for cleaning up afterwards).'
  );
};
