// Public API for @adopt-dont-shop/lib.observability
export { initSentry, captureException, captureMessage, sentryTunnelUrl } from './sentry';
export type { SentryInitOptions } from './sentry';
export { runtimeConfig } from './runtime-config';
export type { RuntimeConfig } from './runtime-config';
export { reportWebVitals } from './web-vitals';
export type { WebVitalsReporter, WebVitalMetric } from './web-vitals';
export { createSentryWebVitalsReporter } from './web-vitals-reporter';
export {
  hasAnalyticsConsent,
  setAnalyticsConsent,
  subscribeToAnalyticsConsent,
  ANALYTICS_CONSENT_STORAGE_KEY,
} from './consent';
export type { ConsentState } from './consent';
