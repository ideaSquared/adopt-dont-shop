import { defineAdsPets } from './element';

// The script is served from the platform host, which is also where the feed lives.
const scriptSrc =
  document.currentScript instanceof HTMLScriptElement ? document.currentScript.src : '';
defineAdsPets(scriptSrc ? new URL(scriptSrc).origin : location.origin);
