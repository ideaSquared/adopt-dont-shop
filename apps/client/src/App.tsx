import { ReactNode, lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { ErrorBoundary, NotFoundPage, Spinner } from '@adopt-dont-shop/lib.components';
import { shouldShowDevPanel } from '@adopt-dont-shop/lib.dev-tools';
import { captureException } from '@adopt-dont-shop/lib.observability';
import { useAuth, PermissionsProvider } from '@adopt-dont-shop/lib.auth';
import { permissionsService } from '@/services/libraryServices';
import { NotificationsProvider } from '@/contexts/NotificationsContext';
import { ChatProvider } from '@/contexts/ChatContext';
import { FavoritesProvider } from '@/contexts/FavoritesContext';
import { MatchAcknowledgementProvider } from '@/contexts/MatchAcknowledgementContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { DevLoginPanel } from './components/dev/DevLoginPanel';
import { AppShell } from './components/layout/AppShell';
import { PublicAuthLayout } from './components/layout/PublicAuthLayout';
import { RefereeLayout } from './components/layout/RefereeLayout';
// ADS-669: legal UI is non-critical to first paint — split it into the
// `legal-lib` chunk via lazy imports so it loads in parallel with the
// initial route rather than blocking the main entry bundle. The CookieBanner
// and LegalReacceptanceModal are mounted side-by-side under separate
// Suspense boundaries; package them into a single lazy() so they share
// one module load and React commits both boundaries off the same
// resolution (separate lazy() calls of the same module can leave the
// second Suspense stuck under vitest's mock resolution).
const LegalUI = lazy(() =>
  import('@adopt-dont-shop/lib.legal').then(m => ({
    default: () => (
      <>
        <m.CookieBanner />
        <m.LegalReacceptanceModal />
      </>
    ),
  }))
);
import * as styles from './App.css';

const HomePage = lazy(() => import('@/pages/HomePage').then(m => ({ default: m.HomePage })));
const DiscoveryPage = lazy(() =>
  import('./components/discovery/DiscoveryPage').then(m => ({ default: m.DiscoveryPage }))
);
const SearchPage = lazy(() => import('@/pages/SearchPage').then(m => ({ default: m.SearchPage })));
const PetDetailsPage = lazy(() =>
  import('@/pages/PetDetailsPage').then(m => ({ default: m.PetDetailsPage }))
);
const RescueDetailsPage = lazy(() =>
  import('@/pages/RescueDetailsPage').then(m => ({ default: m.RescueDetailsPage }))
);
const ApplicationPage = lazy(() =>
  import('@/pages/ApplicationPage').then(m => ({ default: m.ApplicationPage }))
);
const ApplicationDashboard = lazy(() =>
  import('@/pages/ApplicationDashboard').then(m => ({ default: m.ApplicationDashboard }))
);
const ApplicationDetailsPage = lazy(() =>
  import('@/pages/ApplicationDetailsPage').then(m => ({ default: m.ApplicationDetailsPage }))
);
const ProfilePage = lazy(() =>
  import('@/pages/ProfilePage').then(m => ({ default: m.ProfilePage }))
);
const FavoritesPage = lazy(() =>
  import('@/pages/FavoritesPage').then(m => ({ default: m.FavoritesPage }))
);
const TopPicksPage = lazy(() =>
  import('@/pages/TopPicksPage').then(m => ({ default: m.TopPicksPage }))
);
const OnboardingWizardPage = lazy(() =>
  import('@/pages/OnboardingWizardPage').then(m => ({ default: m.OnboardingWizardPage }))
);
const CheckInPage = lazy(() =>
  import('@/pages/CheckInPage').then(m => ({ default: m.CheckInPage }))
);
const RecruitmentApplicationPage = lazy(() =>
  import('@/pages/RecruitmentApplicationPage').then(m => ({
    default: m.RecruitmentApplicationPage,
  }))
);
const FosterAvailabilityPage = lazy(() =>
  import('@/pages/FosterAvailabilityPage').then(m => ({ default: m.FosterAvailabilityPage }))
);
const FosterRequestPage = lazy(() =>
  import('@/pages/FosterRequestPage').then(m => ({ default: m.FosterRequestPage }))
);
const ReferenceResponsePage = lazy(() =>
  import('@/pages/ReferenceResponsePage').then(m => ({ default: m.ReferenceResponsePage }))
);
const NotificationsPage = lazy(() =>
  import('@/pages/NotificationsPage').then(m => ({ default: m.NotificationsPage }))
);
const ChatPage = lazy(() =>
  import('./components/chat/ChatPage').then(m => ({ default: m.ChatPage }))
);
const LoginPage = lazy(() => import('@/pages/LoginPage').then(m => ({ default: m.LoginPage })));
const RegisterPage = lazy(() =>
  import('@/pages/RegisterPage').then(m => ({ default: m.RegisterPage }))
);
const VerifyEmailPage = lazy(() =>
  import('@/pages/VerifyEmailPage').then(m => ({ default: m.VerifyEmailPage }))
);
const CheckYourEmailPage = lazy(() =>
  import('@/pages/CheckYourEmailPage').then(m => ({ default: m.CheckYourEmailPage }))
);
const ForgotPasswordPage = lazy(() =>
  import('@/pages/ForgotPasswordPage').then(m => ({ default: m.ForgotPasswordPage }))
);
const ConfirmEmailChangePage = lazy(() =>
  import('@/pages/ConfirmEmailChangePage').then(m => ({ default: m.ConfirmEmailChangePage }))
);
const ResetPasswordPage = lazy(() =>
  import('@/pages/ResetPasswordPage').then(m => ({ default: m.ResetPasswordPage }))
);
const BlogPage = lazy(() => import('@/pages/BlogPage').then(m => ({ default: m.BlogPage })));
const BlogPostPage = lazy(() =>
  import('@/pages/BlogPostPage').then(m => ({ default: m.BlogPostPage }))
);
const LegalPage = lazy(() => import('@/pages/LegalPage').then(m => ({ default: m.LegalPage })));
const CookiesPage = lazy(() =>
  import('@/pages/CookiesPage').then(m => ({ default: m.CookiesPage }))
);
const AboutPage = lazy(() => import('@/pages/AboutPage').then(m => ({ default: m.AboutPage })));
const ContactPage = lazy(() =>
  import('@/pages/ContactPage').then(m => ({ default: m.ContactPage }))
);
const HelpPage = lazy(() => import('@/pages/HelpPage').then(m => ({ default: m.HelpPage })));
const HelpArticlePage = lazy(() =>
  import('@/pages/HelpArticlePage').then(m => ({ default: m.HelpArticlePage }))
);
const NOT_FOUND_SUGGESTIONS = [
  { to: '/discover', label: 'Discover pets' },
  { to: '/search', label: 'Search' },
  { to: '/help', label: 'Get help' },
];

const PageLoader = () => (
  <div className={styles.pageLoader}>
    <Spinner size='lg' label='Loading page' />
  </div>
);

// ADS-482: route-level ErrorBoundary so a crash in one risky route (chat,
// discovery, application form, etc.) doesn't blank the whole app.
const RouteBoundary = ({ name, children }: { name: string; children: ReactNode }) => (
  <ErrorBoundary
    onError={(error, errorInfo) =>
      captureException(error, {
        app: 'client',
        boundary: name,
        componentStack: errorInfo.componentStack,
      })
    }
  >
    {children}
  </ErrorBoundary>
);

function App() {
  // ADS: pass the authenticated user's id so NotificationsProvider initialises
  // for both fresh logins and rehydrated sessions. The provider's useEffect
  // re-runs whenever userId changes, so no event subscription is needed.
  const { user } = useAuth();
  usePageTitle();
  return (
    <PermissionsProvider service={permissionsService}>
      <NotificationsProvider userId={user?.userId}>
        <ChatProvider>
          <FavoritesProvider>
            <MatchAcknowledgementProvider>
              {shouldShowDevPanel(import.meta.env) && <DevLoginPanel />}
              {/* ADS-497 slice 5 (CookieBanner) + slice 2 (LegalReacceptanceModal).
                  Bundled into one lazy boundary so they share a single module
                  load — see LegalUI declaration above. The banner is anchored
                  to the bottom and never overlaps the modal stack. */}
              <Suspense fallback={null}>
                <LegalUI />
              </Suspense>
              <Suspense fallback={<PageLoader />}>
                <Routes>
                  <Route element={<PublicAuthLayout />}>
                    <Route path='/login' element={<LoginPage />} />
                    <Route path='/register' element={<RegisterPage />} />
                    <Route path='/verify-email' element={<VerifyEmailPage />} />
                    <Route path='/check-your-email' element={<CheckYourEmailPage />} />
                    <Route path='/forgot-password' element={<ForgotPasswordPage />} />
                    <Route path='/reset-password' element={<ResetPasswordPage />} />
                    <Route path='/confirm-email-change' element={<ConfirmEmailChangePage />} />
                  </Route>

                  {/* Public: the token in a referee's emailed link is their only credential. */}
                  <Route element={<RefereeLayout />}>
                    <Route path='/reference-response/:token' element={<ReferenceResponsePage />} />
                  </Route>

                  <Route element={<AppShell />}>
                    <Route path='/' element={<HomePage />} />
                    <Route
                      path='/discover'
                      element={
                        <RouteBoundary name='discovery'>
                          <DiscoveryPage />
                        </RouteBoundary>
                      }
                    />
                    <Route path='/search' element={<SearchPage />} />
                    <Route path='/pets/:id' element={<PetDetailsPage />} />
                    <Route path='/rescues/:id' element={<RescueDetailsPage />} />
                    <Route
                      path='/rescues/:id/apply/:kind'
                      element={<RecruitmentApplicationPage />}
                    />
                    <Route
                      path='/rescues/:id/foster/availability'
                      element={<FosterAvailabilityPage />}
                    />
                    <Route path='/foster/requests/:requestId' element={<FosterRequestPage />} />
                    <Route
                      path='/apply/:petId'
                      element={
                        <RouteBoundary name='application-form'>
                          <ApplicationPage />
                        </RouteBoundary>
                      }
                    />
                    <Route path='/applications' element={<ApplicationDashboard />} />
                    <Route path='/applications/:id' element={<ApplicationDetailsPage />} />
                    <Route path='/profile' element={<ProfilePage />} />
                    <Route path='/favorites' element={<FavoritesPage />} />
                    <Route path='/match/top-picks' element={<TopPicksPage />} />
                    <Route path='/onboarding' element={<OnboardingWizardPage />} />
                    <Route
                      path='/match/onboarding'
                      element={<Navigate to='/onboarding' replace />}
                    />
                    <Route
                      path='/onboarding/quiz'
                      element={<Navigate to='/onboarding' replace />}
                    />
                    <Route path='/notifications' element={<NotificationsPage />} />
                    <Route path='/check-ins/:checkInId' element={<CheckInPage />} />
                    <Route
                      path='/chat'
                      element={
                        <RouteBoundary name='chat'>
                          <ChatPage />
                        </RouteBoundary>
                      }
                    />
                    <Route
                      path='/chat/:conversationId'
                      element={
                        <RouteBoundary name='chat'>
                          <ChatPage />
                        </RouteBoundary>
                      }
                    />
                    <Route path='/blog' element={<BlogPage />} />
                    <Route path='/blog/:slug' element={<BlogPostPage />} />
                    <Route path='/help' element={<HelpPage />} />
                    <Route path='/help/:slug' element={<HelpArticlePage />} />
                    <Route path='/terms' element={<LegalPage slug='terms' />} />
                    <Route path='/privacy' element={<LegalPage slug='privacy' />} />
                    <Route path='/cookies' element={<CookiesPage />} />
                    <Route path='/about' element={<AboutPage />} />
                    <Route path='/contact' element={<ContactPage />} />
                    {/* ADS-480: 404 catch-all */}
                    <Route
                      path='*'
                      element={
                        <NotFoundPage
                          homeLabel='Take me home'
                          suggestions={NOT_FOUND_SUGGESTIONS}
                        />
                      }
                    />
                  </Route>
                </Routes>
              </Suspense>
            </MatchAcknowledgementProvider>
          </FavoritesProvider>
        </ChatProvider>
      </NotificationsProvider>
    </PermissionsProvider>
  );
}

export default App;
