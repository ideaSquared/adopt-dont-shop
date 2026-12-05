import { ErrorBoundary, ThemeProvider, toast } from '@adopt-dont-shop/lib.components';
import { AuthProvider } from '@adopt-dont-shop/lib.auth';
import {
  captureException,
  createSentryWebVitalsReporter,
  initSentry,
  sentryTunnelUrl,
  reportWebVitals,
  runtimeConfig,
} from '@adopt-dont-shop/lib.observability';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router';
import App from './App';
import { AppToaster } from './components/layout/AppToaster';
import { offlineManager } from './utils/offlineManager';
import { StatsigWrapper } from './contexts/StatsigContext';

// ADS-594: promote deferred font stylesheet via CSSOM so the non-blocking
// load works under a strict CSP (no inline `onload=` handler).
document.querySelectorAll<HTMLLinkElement>('link[data-deferred-stylesheet]').forEach(link => {
  link.media = 'all';
});

// ADS-406: initialise Sentry as early as possible so any synchronous module-load
// error is captured. No-ops when VITE_SENTRY_DSN is unset.
const runtime = runtimeConfig();
initSentry({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  appName: 'client',
  tunnel: sentryTunnelUrl(import.meta.env.VITE_API_BASE_URL),
  // The deployed environment and commit SHA, published by the app container at start-up
  // (/runtime-config.js); the dev server publishes neither, so it falls back to the Vite mode.
  environment: runtime.environment ?? import.meta.env.MODE,
  release: runtime.release,
});

// ADS-507 / ADS-1324: report Core Web Vitals to Sentry as performance
// measurements + breadcrumbs, never as exceptions — captureException here
// exhausted the error quota (five "errors" per page load) and buried real
// errors.
reportWebVitals(createSentryWebVitalsReporter());

// ADS-476: explicit defaults so every component remount doesn't refetch and
// auth/404 errors don't retry 3× before failing. Defaults copied from app.rescue;
// without these, @tanstack/react-query uses staleTime: 0 and retry: 3.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 5 * 60 * 1000, // 5 minutes
      gcTime: 10 * 60 * 1000, // 10 minutes
      refetchOnWindowFocus: false,
    },
    // ADS-125: surface mutation failures as toast notifications. We keep the
    // message generic so we don't leak server internals; specific mutations
    // can opt out by providing their own onError.
    mutations: {
      onError: () => {
        toast.error('Something went wrong. Please try again.', { duration: 6000 });
      },
    },
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary
      onError={(error, errorInfo) =>
        captureException(error, {
          app: 'client',
          boundary: 'root',
          componentStack: errorInfo.componentStack,
        })
      }
    >
      <QueryClientProvider client={queryClient}>
        <AuthProvider
          allowedUserTypes={['adopter']}
          appType='client'
          onLogout={() => {
            queryClient.clear();
            offlineManager.clearQueues();
          }}
        >
          <StatsigWrapper>
            <ThemeProvider>
              <BrowserRouter basename={import.meta.env.VITE_ROUTER_BASENAME ?? '/'}>
                <App />
              </BrowserRouter>
              <AppToaster />
            </ThemeProvider>
          </StatsigWrapper>
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
