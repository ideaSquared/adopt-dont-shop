// The page a referee's emailed link opens. services/applications builds the link from the same
// path (REFERENCE_RESPONSE_PATH in reference-request-send-handlers.ts).
export const REFERENCE_RESPONSE_PATH = '/reference-response';

/** Whether an address holds a referee's token. The router ignores case, so this does too. */
export const isReferenceResponsePath = (pathname: string): boolean =>
  pathname.toLowerCase().includes(`${REFERENCE_RESPONSE_PATH}/`);
