import {
  DiscoveryPet,
  PetSearchFilters,
  SwipeAction,
  SwipeSession,
  discoveryService,
} from '@/services';
import { Button, Container } from '@adopt-dont-shop/lib.components';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadDiscoveryState, recordViewedPet } from '@/utils/discoverySession';
import { resolveFileUrl } from '@adopt-dont-shop/lib.utils';
import {
  hasReachedAnonSwipeLimit,
  incrementAnonSwipeCount,
  resetAnonSwipeBudget,
} from '@/utils/anonSwipeBudget';
import { useGeolocation } from '@/hooks/useGeolocation';
import { useStatsig } from '@/hooks/useStatsig';
import { TriangleAlert } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import * as styles from './DiscoveryPage.css';
import { SwipeControls } from '../swipe/SwipeControls';
import { SwipeStack } from '../swipe/SwipeStack';
import { DiscoveryLocationControl } from './DiscoveryLocationControl';
import { DiscoverySearchToggle } from './DiscoverySearchToggle';
import { EndOfQueueEmptyState } from './EndOfQueueEmptyState';
import { ANON_FIRST_LIKE_FIRED_KEY, AnonymousFirstLikeModal } from './AnonymousFirstLikeModal';
import { ProfileCompletionMeter } from '../profile/ProfileCompletionMeter';
import { AnonymousSwipePaywallModal } from './AnonymousSwipePaywallModal';

export const DiscoveryPage: React.FC = () => {
  const navigate = useNavigate();
  const [pets, setPets] = useState<DiscoveryPet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<PetSearchFilters>({});
  // The adopter's location is opt-in: it comes from the cached value (e.g. shared
  // via nearby search) or from the "Use my location" control below. Nothing here
  // prompts for it on load; without one, cards simply show no distance.
  const geolocation = useGeolocation();
  const { latitude, longitude } = geolocation;
  const requestFilters = useMemo<PetSearchFilters>(
    () =>
      latitude !== undefined && longitude !== undefined
        ? { ...filters, latitude, longitude }
        : filters,
    [filters, latitude, longitude]
  );
  // requestFilters changes identity whenever the filters OR the adopter's location
  // change, i.e. whenever the deck is reloaded. Pagination started for an older
  // deck compares against this to discard its (stale) result.
  const requestFiltersRef = useRef(requestFilters);
  requestFiltersRef.current = requestFilters;
  const persistedState = useMemo(() => loadDiscoveryState(), []);
  const [session, setSession] = useState<SwipeSession>({
    sessionId: persistedState.sessionId,
    startTime: new Date().toISOString(),
    totalSwipes: 0,
    likes: 0,
    passes: 0,
    superLikes: 0,
    filters: {} as PetSearchFilters,
  });
  // Ref so the load-pets effect always reads the latest viewedPetIds without
  // adding it to its deps (which would re-trigger a fetch on every swipe).
  const viewedPetIdsRef = useRef<string[]>(persistedState.viewedPetIds);
  const [currentPetIndex, setCurrentPetIndex] = useState(0);
  const [undoStack, setUndoStack] = useState<SwipeAction[]>([]);
  // ADS-625 + ADS-626: anonymous-user state — first-like celebration modal
  // and swipe-budget paywall share the same isAuthenticated / logEvent
  // hooks.
  const { isAuthenticated } = useAuth();
  const { logEvent } = useStatsig();
  const [anonLikeModalPet, setAnonLikeModalPet] = useState<DiscoveryPet | null>(null);
  const [anonPaywallPetId, setAnonPaywallPetId] = useState<string | null>(null);

  // ADS-625: wipe the localStorage counter when the user becomes
  // authenticated (signup or login) so the paywall never fires for
  // logged-in users on subsequent visits.
  useEffect(() => {
    if (isAuthenticated) {
      resetAnonSwipeBudget();
      setAnonPaywallPetId(null);
    }
  }, [isAuthenticated]);
  // ADS-630: track whether `loadMorePets` has ever returned an empty page
  // — that's how we differentiate "queue truly exhausted" from "first
  // batch not arrived yet". Reset to true whenever the filter set
  // changes so a new preference set gets a fresh chance at backfill.
  const [hasMore, setHasMore] = useState(true);

  // Load initial pets
  useEffect(() => {
    let cancelled = false;

    const loadPets = async () => {
      try {
        setLoading(true);
        setError(null);
        // New filter set → assume there's more until proven otherwise.
        setHasMore(true);
        const discoveryQueue = await discoveryService.getDiscoveryQueue(requestFilters);
        if (cancelled) {
          return;
        }
        // Read the latest viewedPetIds via ref so we don't add it to deps
        // (which would re-trigger a fetch on every swipe).
        const filtered = discoveryQueue.pets.filter(
          pet => !viewedPetIdsRef.current.includes(pet.petId)
        );
        setPets(filtered);
        setCurrentPetIndex(0); // Reset to first pet when filters change
      } catch (error) {
        if (cancelled) {
          return;
        }
        console.error('Failed to load pets:', error);
        setError('Failed to load pets. Please try again.');
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadPets();

    return () => {
      cancelled = true;
    };
  }, [requestFilters]);

  // Handle filter changes
  const handleFilterChange = useCallback((newFilters: Partial<PetSearchFilters>) => {
    setFilters(prev => ({ ...prev, ...newFilters }));
    setSession(prev => ({ ...prev, filters: { ...prev.filters, ...newFilters } }));
  }, []);

  const toggleFilters = useCallback(() => {
    setShowFilters(prev => !prev);
  }, []);

  const retryLoading = useCallback(() => {
    setError(null);
    setFilters(prev => ({ ...prev })); // Trigger useEffect
  }, []);
  const handleSwipe = useCallback(
    async (action: SwipeAction) => {
      // ADS-625: anonymous-user soft block. Increment the localStorage
      // counter on each swipe; once it crosses the configured limit
      // surface the paywall and skip the rest of the handler so the
      // card never progresses. The like-teaser modal from PR #572 is
      // unaffected — it still fires on the locked badge.
      if (!isAuthenticated) {
        const next = incrementAnonSwipeCount();
        if (hasReachedAnonSwipeLimit(next)) {
          logEvent('anon_swipe_paywall_shown', 1, { pet_id: action.petId });
          setAnonPaywallPetId(action.petId);
          return;
        }
      }

      // ADS-626: surface the celebratory match modal on the *first*
      // anonymous like in this browser session. The flag lives in
      // sessionStorage so re-mounts within the same tab don't refire.
      // Only fires for `like` / `super_like` — `pass` is not a peak
      // emotional moment. Runs after the ADS-625 budget check so the
      // paywall takes precedence once the limit is hit.
      if (
        !isAuthenticated &&
        (action.action === 'like' || action.action === 'super_like') &&
        typeof window !== 'undefined' &&
        window.sessionStorage.getItem(ANON_FIRST_LIKE_FIRED_KEY) !== 'true'
      ) {
        const likedPet = pets.find(p => p.petId === action.petId) ?? pets[currentPetIndex];
        if (likedPet) {
          window.sessionStorage.setItem(ANON_FIRST_LIKE_FIRED_KEY, 'true');
          setAnonLikeModalPet(likedPet);
          logEvent('anon_first_like_modal_shown', 1, { pet_id: likedPet.petId });
        }
      }

      // Update session stats
      setSession(prev => ({
        ...prev,
        totalSwipes: prev.totalSwipes + 1,
        likes: prev.likes + (action.action === 'like' ? 1 : 0),
        passes: prev.passes + (action.action === 'pass' ? 1 : 0),
        superLikes: prev.superLikes + (action.action === 'super_like' ? 1 : 0),
      }));

      // Move to next pet
      setCurrentPetIndex(prev => prev + 1);

      // Track for undo
      setUndoStack(prev => [...prev, action].slice(-10));

      // Persist viewed pet so next session resumes correctly and the ref
      // is up-to-date for the next filter-change fetch.
      const next = recordViewedPet(action.petId);
      viewedPetIdsRef.current = next.viewedPetIds;

      // Record swipe action
      try {
        await discoveryService.recordSwipeAction({
          ...action,
          sessionId: session.sessionId,
        });
      } catch (error) {
        console.error('Failed to record swipe action:', error);
      }
    },
    [session.sessionId, isAuthenticated, pets, currentPetIndex, logEvent]
  );

  const handleEndReached = useCallback(async () => {
    // Load more pets when we're running low
    try {
      const lastPet = pets[pets.length - 1];
      if (lastPet) {
        const morePets = await discoveryService.loadMorePets(
          session.sessionId,
          lastPet.petId,
          requestFilters
        );
        // The deck was reloaded (filters or location changed) while this was in
        // flight: its cards carry the old distances, and an empty page says
        // nothing about the new queue.
        if (requestFiltersRef.current !== requestFilters) {
          return;
        }
        if (morePets.length > 0) {
          setPets(prev => [...prev, ...morePets]);
        } else {
          // ADS-630: distinct from "haven't paginated yet" — backend
          // explicitly returned no further matches for this preference
          // set, so the empty state below is appropriate.
          setHasMore(false);
        }
      }
    } catch (error) {
      console.error('Failed to load more pets:', error);
    }
  }, [pets, session.sessionId, requestFilters]);

  const handleUndo = useCallback(() => {
    setUndoStack(prev => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setCurrentPetIndex(idx => Math.max(0, idx - 1));
      setSession(s => ({
        ...s,
        totalSwipes: Math.max(0, s.totalSwipes - 1),
        likes: s.likes - (last.action === 'like' ? 1 : 0),
        passes: s.passes - (last.action === 'pass' ? 1 : 0),
        superLikes: s.superLikes - (last.action === 'super_like' ? 1 : 0),
      }));
      return prev.slice(0, -1);
    });
  }, []);

  const handleControlAction = useCallback(
    (action: 'pass' | 'info' | 'like' | 'super_like') => {
      const currentPet = pets[currentPetIndex];
      if (!currentPet) {
        return;
      }

      // Handle info action differently - navigate to pet details
      if (action === 'info') {
        // Navigate to pet details page
        navigate(`/pets/${currentPet.petId}`);
        return;
      }

      const swipeAction: SwipeAction = {
        action,
        petId: currentPet.petId,
        timestamp: new Date().toISOString(),
        sessionId: session.sessionId,
      };

      handleSwipe(swipeAction);
    },
    [currentPetIndex, pets, session.sessionId, handleSwipe, navigate]
  );

  // Set session end time when component unmounts
  useEffect(() => {
    return () => {
      setSession(prev => ({
        ...prev,
        endTime: new Date().toISOString(),
      }));
    };
  }, []);

  const visiblePets = pets.slice(currentPetIndex);
  const hasNoPets = visiblePets.length === 0;
  // ADS-630: the empty state must only show after pagination has
  // actually returned an empty response — not just because the first
  // batch is still in-flight. The initial-load `loading` guard is
  // already enforced by the parent ternary.
  const isQueueExhausted = !loading && !error && hasNoPets && !hasMore;

  const handleAnonModalDismiss = useCallback(() => {
    if (anonLikeModalPet) {
      logEvent('anon_first_like_modal_dismissed', 1, { pet_id: anonLikeModalPet.petId });
    }
    setAnonLikeModalPet(null);
  }, [anonLikeModalPet, logEvent]);

  const handleAnonModalCta = useCallback(() => {
    if (anonLikeModalPet) {
      logEvent('anon_first_like_modal_clicked', 1, { pet_id: anonLikeModalPet.petId });
    }
    setAnonLikeModalPet(null);
  }, [anonLikeModalPet, logEvent]);

  const dismissAnonPaywall = useCallback(() => {
    if (anonPaywallPetId) {
      logEvent('anon_swipe_paywall_dismissed', 1, { pet_id: anonPaywallPetId });
    }
    setAnonPaywallPetId(null);
  }, [anonPaywallPetId, logEvent]);

  return (
    <Container className={styles.pageContainer}>
      {anonLikeModalPet && (
        <AnonymousFirstLikeModal
          petId={anonLikeModalPet.petId}
          petName={anonLikeModalPet.name}
          petImage={resolveFileUrl(anonLikeModalPet.images?.[0])}
          onDismiss={handleAnonModalDismiss}
          onCtaClick={handleAnonModalCta}
        />
      )}
      {anonPaywallPetId && (
        <AnonymousSwipePaywallModal
          petId={anonPaywallPetId}
          onSignUp={() => {
            logEvent('anon_swipe_paywall_signup_clicked', 1, { pet_id: anonPaywallPetId });
          }}
          onLogIn={() => {
            logEvent('anon_swipe_paywall_login_clicked', 1, { pet_id: anonPaywallPetId });
          }}
          onDismiss={dismissAnonPaywall}
        />
      )}
      <ProfileCompletionMeter />
      <div className={styles.header}>
        <h1 className={styles.title}>Discover Pets</h1>
        <DiscoverySearchToggle active='discover' />
        <div className={styles.headerActions}>
          <button className={styles.filterButton({ active: showFilters })} onClick={toggleFilters}>
            {showFilters ? 'Hide Filters' : 'Show Filters'}
          </button>
          <Link className={styles.actionLinkPrimary} to='/favorites'>
            Favourites
          </Link>
        </div>
      </div>

      <div className={styles.locationRow}>
        <DiscoveryLocationControl
          status={geolocation.status}
          hasLocation={geolocation.hasLocation}
          onUseLocation={geolocation.requestLocation}
          onClear={geolocation.clearLocation}
        />
      </div>

      <div className={styles.mainContent}>
        <div className={styles.filtersPanel({ isOpen: showFilters })}>
          <div className={styles.filterGrid}>
            <div className={styles.filterGroup}>
              <label htmlFor='type'>Pet Type</label>
              <select
                id='type'
                value={filters.type || ''}
                onChange={e => handleFilterChange({ type: e.target.value })}
              >
                <option value=''>Any Type</option>
                <option value='dog'>Dogs</option>
                <option value='cat'>Cats</option>
              </select>
            </div>

            <div className={styles.filterGroup}>
              <label htmlFor='ageGroup'>Age Group</label>
              <select
                id='ageGroup'
                value={filters.ageGroup || ''}
                onChange={e => handleFilterChange({ ageGroup: e.target.value })}
              >
                <option value=''>Any Age</option>
                <option value='puppy'>Puppy/Kitten</option>
                <option value='young'>Young</option>
                <option value='adult'>Adult</option>
                <option value='senior'>Senior</option>
              </select>
            </div>

            <div className={styles.filterGroup}>
              <label htmlFor='size'>Size</label>
              <select
                id='size'
                value={filters.size || ''}
                onChange={e => handleFilterChange({ size: e.target.value })}
              >
                <option value=''>Any Size</option>
                <option value='small'>Small</option>
                <option value='medium'>Medium</option>
                <option value='large'>Large</option>
                <option value='extra_large'>Extra Large</option>
              </select>
            </div>

            <div className={styles.filterGroup}>
              <label htmlFor='gender'>Gender</label>
              <select
                id='gender'
                value={filters.gender || ''}
                onChange={e => handleFilterChange({ gender: e.target.value })}
              >
                <option value=''>Any Gender</option>
                <option value='male'>Male</option>
                <option value='female'>Female</option>
              </select>
            </div>
          </div>
        </div>

        {loading ? (
          <div className={styles.loadingState}>
            <div className={styles.spinner} />
            <div>Loading pets...</div>
          </div>
        ) : error ? (
          <div className={styles.errorState}>
            <div className={styles.errorIcon}>
              <TriangleAlert size='1em' />
            </div>
            <div className={styles.errorMessageText}>{error}</div>
            <Button variant='primary' className={styles.retryButton} onClick={retryLoading}>
              Try Again
            </Button>
          </div>
        ) : isQueueExhausted ? (
          <EndOfQueueEmptyState />
        ) : (
          <>
            <SwipeStack
              pets={visiblePets}
              onSwipe={handleSwipe}
              onEndReached={handleEndReached}
              sessionId={session.sessionId}
            />

            {!hasNoPets && (
              <SwipeControls
                onAction={handleControlAction}
                onUndo={handleUndo}
                canUndo={undoStack.length > 0}
                disabled={hasNoPets}
              />
            )}
          </>
        )}

        <div className={styles.sessionStats}>
          <div>This visit</div>
          <div className={styles.statsGrid}>
            <div className={styles.statItem}>
              <div className={styles.statNumber}>{session.totalSwipes}</div>
              <div className={styles.statLabel}>Viewed</div>
            </div>
            <div className={styles.statItem}>
              <div className={styles.statNumber}>{session.likes}</div>
              <div className={styles.statLabel}>Liked</div>
            </div>
            <div className={styles.statItem}>
              <div className={styles.statNumber}>{session.superLikes}</div>
              <div className={styles.statLabel}>Super liked</div>
            </div>
            <div className={styles.statItem}>
              <div className={styles.statNumber}>{session.passes}</div>
              <div className={styles.statLabel}>Passed</div>
            </div>
          </div>
        </div>
      </div>
    </Container>
  );
};
