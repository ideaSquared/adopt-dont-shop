// Zod schema for the rescue route's `website` field (ADS-1292).
// Follows the same pattern as the other gateway write-boundary schemas:
// safeHref sanitises rendering (packages/lib.utils/src/
// safe-href.ts), but the gateway also validates at the write boundary so a
// non-http(s) scheme is rejected before it's ever stored.

import { z } from 'zod';

export type ValidationFailure = {
  error: string;
  details: { path: string; message: string }[];
};

export const toValidationFailure = (error: z.ZodError): ValidationFailure => ({
  error: 'Invalid request body',
  details: error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message })),
});

// website is rendered through safeHref in an <a href … target="_blank"> on
// the public rescue page and the admin contact modal. It must be a
// well-formed https:// URL, which rejects javascript:, data:, and
// protocol-relative //host schemes (including control-character-obfuscated
// variants — the WHATWG URL parser strips tab/newline/CR before resolving
// the scheme, same as a browser resolving an href).
const isSafeWebsiteUrl = (value: string): boolean => {
  if (value === '') {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return parsed.protocol === 'https:';
};

export const websiteSchema = z
  .string()
  .max(2048)
  .refine(isSafeWebsiteUrl, { message: 'must be an https:// URL' });

// A rescue's external donation page, shown as a public "Donate to this rescue"
// button that opens in a new tab. Stricter than `website`: https only, no
// embedded credentials, no whitespace/control characters (the WHATWG parser
// would silently strip them), and a hard length cap. The rescue service
// re-validates (services/rescue/src/grpc/donation-url.ts); this rejects early
// with a field-level 400.
export const DONATION_URL_MAX_LENGTH = 2048;

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const WHITESPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f]/;

const isSafeDonationUrl = (value: string): boolean => {
  if (WHITESPACE_OR_CONTROL.test(value)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '';
};

export const donationUrlSchema = z
  .string()
  .max(DONATION_URL_MAX_LENGTH, {
    message: `must be at most ${DONATION_URL_MAX_LENGTH} characters`,
  })
  .refine(isSafeDonationUrl, { message: 'must be an https:// URL without credentials' });

// What a client may send for the field: a URL to set it, or an empty string /
// null to remove it. Both removal forms reach the service as ''.
export const donationUrlUpdateSchema = z
  .union([z.literal(''), z.null(), donationUrlSchema])
  .transform(value => value ?? '');

export type DonationUrlUpdate = z.infer<typeof donationUrlUpdateSchema>;
