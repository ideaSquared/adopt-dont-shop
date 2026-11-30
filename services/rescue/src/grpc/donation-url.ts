// Validation for a rescue's external donation link. The link is rendered as
// a public "Donate" button that opens in a new tab, so the service accepts
// only an absolute https URL: no http, javascript:, data: or protocol-relative
// values, and no credentials in the URL (https://user:pass@host/ would show
// every visitor a host they do not expect and expose the secret).

export const DONATION_URL_MAX_LENGTH = 2048;

// The WHATWG URL parser silently strips tab/newline/CR, so reject whitespace
// and control characters up front rather than store a value that parses
// differently from how it reads.
// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const WHITESPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f]/;

export const isValidDonationUrl = (value: string): boolean => {
  if (value.length > DONATION_URL_MAX_LENGTH || WHITESPACE_OR_CONTROL.test(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
};
