import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import {
  applicationService,
  petService,
  type Application,
  type ApplicationStatus,
  type Pet,
} from '@/services';
import { ItsAMatchModal } from '@/components/ItsAMatchModal';
import { resolveFileUrl } from '@adopt-dont-shop/lib.utils';
import { createAppContext } from './base/BaseContext';

// ADS-633: surfaces a celebratory "It's a Match!" modal the next time the
// adopter opens the app after a rescue approves their application.
//
// Storage layout (localStorage):
//   ads-match-ack:shown:<applicationId> -> "1" once the modal has been
//                                          dismissed for that application
//                                          (never re-shown).
//
// The dismissal is the only thing remembered. An approved application with no
// dismissal is still owed its modal, whether the rescue approved it while the
// adopter was offline or the page was reloaded before the modal was closed.

const STORAGE_PREFIX = 'ads-match-ack';
const SHOWN_KEY = `${STORAGE_PREFIX}:shown`;
const POLL_INTERVAL_MS = 60_000;

const shownKey = (applicationId: string) => `${SHOWN_KEY}:${applicationId}`;

const readStorage = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeStorage = (key: string, value: string): void => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // localStorage may be unavailable (private mode, quota). Failing to
    // persist just means the modal might re-show — acceptable degradation.
  }
};

type QueuedMatch = {
  applicationId: string;
  petName: string;
  petImageUrl?: string;
};

type MatchAcknowledgementContextValue = {
  // The currently-displayed queued match, if any. Mostly useful for tests.
  activeMatch: QueuedMatch | null;
  // Force a re-check (used by tests). Production code relies on polling.
  refresh: () => Promise<void>;
};

const [MatchAcknowledgementContext] =
  createAppContext<MatchAcknowledgementContextValue>('MatchAcknowledgement');

const pickPrimaryImage = (pet: Pet | undefined): string | undefined => {
  if (!pet?.images || pet.images.length === 0) {
    return undefined;
  }
  const primary = pet.images.find(img => img.is_primary);
  return resolveFileUrl((primary ?? pet.images[0]).url);
};

// Only an approval is a match. `rejected` and `withdrawn` also move an
// application away from `submitted`, but must never be celebrated. While the
// rescue is still reviewing, the gateway reports the status as `submitted` and
// puts the progress in `stage`.
const isMatch = (status: ApplicationStatus): boolean => status === 'approved';

// Playwright (and other WebDriver automation) sets `navigator.webdriver = true`.
// The match-acknowledgement flow is deliberately inert under E2E: each run
// starts from a fresh seed with no acknowledged transitions to celebrate, and
// because ItsAMatchModal is a global overlay it would intercept pointer events
// on unrelated pages the moment a *parallel* adopter spec changes an
// application's status. ADS-633 guards the 60s poll for this reason.
const isAutomatedBrowser = (): boolean =>
  typeof navigator !== 'undefined' && navigator.webdriver === true;

export type MatchAcknowledgementProviderProps = {
  children: ReactNode;
};

export const MatchAcknowledgementProvider = ({ children }: MatchAcknowledgementProviderProps) => {
  const { isAuthenticated, user } = useAuth();
  const [queue, setQueue] = useState<QueuedMatch[]>([]);
  const inFlight = useRef(false);

  const handleClose = useCallback(() => {
    setQueue(prev => {
      const [head, ...rest] = prev;
      if (head) {
        writeStorage(shownKey(head.applicationId), '1');
      }
      return rest;
    });
  }, []);

  const checkForMatches = useCallback(async () => {
    if (isAutomatedBrowser() || !isAuthenticated || !user || inFlight.current) {
      return;
    }
    inFlight.current = true;
    try {
      const applications = await applicationService.getUserApplications();
      const newMatches: QueuedMatch[] = [];

      for (const app of applications) {
        const alreadyShown = readStorage(shownKey(app.id)) === '1';
        if (alreadyShown || !isMatch(app.status)) {
          continue;
        }

        newMatches.push(await buildMatch(app));
      }

      if (newMatches.length > 0) {
        setQueue(prev => [...prev, ...newMatches]);
      }
    } catch (error) {
      // Polling failures are non-fatal; the next interval will retry.
      console.error('[MatchAcknowledgement] Failed to poll applications:', error);
    } finally {
      inFlight.current = false;
    }
  }, [isAuthenticated, user]);

  // Mount + reauth: kick off an immediate check, then poll. Skipped under
  // automation (see isAutomatedBrowser) — guarding here as well as inside
  // checkForMatches avoids arming a pointless 60s interval in E2E.
  useEffect(() => {
    if (!isAuthenticated || !user || isAutomatedBrowser()) {
      return;
    }
    void checkForMatches();
    const id = window.setInterval(() => {
      void checkForMatches();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [isAuthenticated, user, checkForMatches]);

  const value = useMemo<MatchAcknowledgementContextValue>(
    () => ({
      activeMatch: queue[0] ?? null,
      refresh: checkForMatches,
    }),
    [queue, checkForMatches]
  );

  const active = queue[0];

  return (
    <MatchAcknowledgementContext value={value}>
      {children}
      {active ? (
        <ItsAMatchModal
          isOpen={true}
          petName={active.petName}
          petImageUrl={active.petImageUrl}
          conversationHref={`/chat?applicationId=${active.applicationId}`}
          onClose={handleClose}
        />
      ) : null}
    </MatchAcknowledgementContext>
  );
};

// Helper: fetch pet details for an application, gracefully degrading if the
// pet lookup fails (we still want to show the modal with a name fallback).
const buildMatch = async (app: Application): Promise<QueuedMatch> => {
  try {
    const pet = await petService.getPetById(app.petId);
    return {
      applicationId: app.id,
      petName: pet.name,
      petImageUrl: pickPrimaryImage(pet),
    };
  } catch (error) {
    console.error('[MatchAcknowledgement] Failed to fetch pet for match:', error);
    return {
      applicationId: app.id,
      petName: 'your match',
    };
  }
};

// Test-only escape hatches for resetting persisted state.
export const __resetMatchAcknowledgementStorage = (): void => {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(STORAGE_PREFIX)) {
        keys.push(k);
      }
    }
    keys.forEach(k => window.localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
};

export type { MatchAcknowledgementContextValue, QueuedMatch };
