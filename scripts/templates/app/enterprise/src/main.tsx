import { ThemeProvider } from '@adopt-dont-shop/lib.components';
import { StatsigWrapper } from '@adopt-dont-shop/lib.feature-flags';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import App from './App';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 5 * 60 * 1000, // 5 minutes
    },
  },
});

const root = document.getElementById('root');
if (root === null) {
  throw new Error('index.html has no #root element');
}

// Pass the signed-in user to StatsigWrapper once the app has auth (see lib.auth's AuthProvider).
ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <StatsigWrapper app="{{APP_SLUG}}" clientKey={import.meta.env.VITE_STATSIG_CLIENT_KEY} user={null}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </ThemeProvider>
      </QueryClientProvider>
    </StatsigWrapper>
  </React.StrictMode>
);
