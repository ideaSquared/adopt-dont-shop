import { z } from 'zod';

// One-click sign-in from the staging simulator (apps/dev). Its session cookies belong to its own
// hostname, so it opens an app with a generated demo account's login after the #, as
// `#demo-email=…&demo-password=…`; AuthProvider signs in with it and removes it from the
// address. The fragment never reaches a server. Only the staging apps read it, and only for an
// address the ops service's demo recipes generate (services/ops DEMO_EMAIL_PATTERN), so a link
// cannot sign anyone in to a real account. The field names are repeated in apps/dev.

const EMAIL_FIELD = 'demo-email';
const PASSWORD_FIELD = 'demo-password';

const STAGING_HOSTS: ReadonlySet<string> = new Set([
  'staging.adoptdontshop.app',
  'staging-admin.adoptdontshop.app',
  'staging-rescue.adoptdontshop.app',
]);

const DemoLoginSchema = z.object({
  email: z.string().regex(/^demo-[a-z0-9]{10}@example\.com$/),
  password: z.string().min(1),
});
export type DemoLogin = z.infer<typeof DemoLoginSchema>;

const fieldsOf = (hash: string): URLSearchParams => new URLSearchParams(hash.replace(/^#/, ''));

export const readDemoLogin = (location: Pick<Location, 'hostname' | 'hash'>): DemoLogin | null => {
  if (!STAGING_HOSTS.has(location.hostname)) {
    return null;
  }
  const fields = fieldsOf(location.hash);
  const parsed = DemoLoginSchema.safeParse({
    email: fields.get(EMAIL_FIELD),
    password: fields.get(PASSWORD_FIELD),
  });
  return parsed.success ? parsed.data : null;
};

// The address with the demo fields taken out, for history.replaceState.
export const withoutDemoLogin = (
  location: Pick<Location, 'pathname' | 'search' | 'hash'>
): string => {
  const fields = fieldsOf(location.hash);
  fields.delete(EMAIL_FIELD);
  fields.delete(PASSWORD_FIELD);
  const rest = fields.toString();
  return `${location.pathname}${location.search}${rest === '' ? '' : `#${rest}`}`;
};
