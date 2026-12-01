import { useAuth } from '@adopt-dont-shop/lib.auth';
import { useFeatureGate } from '@adopt-dont-shop/lib.feature-flags';
import { WaitlistApplyCta } from '@/components/waitlist/WaitlistApplyCta';
import { useChat } from '@/contexts/ChatContext';
import { useGeolocation } from '@/hooks/useGeolocation';
import { useStatsig } from '@/hooks/useStatsig';
import { petService } from '@/services';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  PageHeader,
  StatusBadge,
  toast,
} from '@adopt-dont-shop/lib.components';
import { ArrowLeft, Heart } from 'lucide-react';
import { hasAnalyticsConsent } from '@adopt-dont-shop/lib.observability';
import { PetDetailSkeleton } from '@/components/skeletons';
import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { formatAge } from '@adopt-dont-shop/lib.pets';
import { resolveFileUrl } from '@adopt-dont-shop/lib.utils';
import * as styles from './PetDetailsPage.css';
import { usePetDetails, usePetFavorite } from './usePetDetails';
import { useRescue } from './useRescueDetails';
import { DonateLink } from '@/components/rescue/DonateLink';

interface PetDetailsPageProps {}

// Statsig gate for application caps and the waitlist; remove once the rollout ends.
const APPLICATION_WAITLIST_GATE = 'application_waitlist';

// ADS-638: signed-out visitors must see auth-aware CTAs that route to
// `/login?redirect=<returnPath>` so the original action resumes after
// sign-in. The Apply flow redirects straight to `/apply/:petId`;
// Contact returns to the pet details page with `?action=contact`,
// which we auto-trigger once auth completes.
const buildApplyLoginPath = (petId: string): string =>
  `/login?redirect=${encodeURIComponent(`/apply/${petId}`)}`;

const buildContactLoginPath = (petId: string): string =>
  `/login?redirect=${encodeURIComponent(`/pets/${petId}?action=contact`)}`;

type ApplyCtaProps = {
  isAuthenticated: boolean;
  isUnverified: boolean;
  verificationTooltip: string;
  petId: string;
  onApplyClick: () => void;
};

const renderApplyCta = ({
  isAuthenticated,
  isUnverified,
  verificationTooltip,
  petId,
  onApplyClick,
}: ApplyCtaProps): React.ReactNode => {
  if (isUnverified) {
    return (
      <Button
        className={`${styles.actionLink} ${styles.actionLinkPrimary} ${styles.actionLinkLarge}`}
        variant='primary'
        size='lg'
        disabled
        title={verificationTooltip}
      >
        Apply to Adopt
      </Button>
    );
  }
  if (!isAuthenticated) {
    return (
      <Link
        className={`${styles.actionLink} ${styles.actionLinkPrimary} ${styles.actionLinkLarge}`}
        to={buildApplyLoginPath(petId)}
      >
        Sign in to apply
      </Link>
    );
  }
  return (
    <Link
      className={`${styles.actionLink} ${styles.actionLinkPrimary} ${styles.actionLinkLarge}`}
      to={`/apply/${petId}`}
      onClick={onApplyClick}
    >
      Apply to Adopt
    </Link>
  );
};

type ContactCtaProps = {
  isAuthenticated: boolean;
  isUnverified: boolean;
  verificationTooltip: string;
  petId: string;
  onContactClick: () => void;
};

const renderContactCta = ({
  isAuthenticated,
  isUnverified,
  verificationTooltip,
  petId,
  onContactClick,
}: ContactCtaProps): React.ReactNode => {
  if (!isAuthenticated) {
    return (
      <Link
        className={`${styles.actionLink} ${styles.actionLinkPrimary} ${styles.actionLinkLarge}`}
        to={buildContactLoginPath(petId)}
      >
        Sign in to message rescue
      </Link>
    );
  }
  // ADS-639: signed-in users get a secondary outline-variant button so
  // the "Apply to Adopt" CTA above remains the single primary action.
  // The copy reframes contact as a question before applying rather than
  // a parallel adoption pathway.
  return (
    <Button
      className={styles.contactButton}
      variant='outline'
      size='md'
      onClick={onContactClick}
      disabled={isUnverified}
      title={isUnverified ? verificationTooltip : undefined}
    >
      Ask a question before applying
    </Button>
  );
};

// The details page spells statuses out longer than the shared labels do.
const PET_STATUS_LONG_LABEL: Record<string, string> = {
  available: 'Available for Adoption',
  pending: 'Adoption Pending',
  adopted: 'Adopted',
  on_hold: 'On Hold',
  medical_care: 'In Medical Care',
};

const petStatusLongLabel = (status: string | undefined): string =>
  (status && PET_STATUS_LONG_LABEL[status]) || status || 'Unknown';

export const PetDetailsPage: React.FC<PetDetailsPageProps> = () => {
  const { id } = useParams<{ id: string }>();
  const { isAuthenticated } = useAuth();
  const { startConversation } = useChat();
  const { logEvent } = useStatsig();
  const { value: waitlistEnabled } = useFeatureGate(APPLICATION_WAITLIST_GATE);
  const { latitude, longitude } = useGeolocation();
  const petQuery = usePetDetails(id, { latitude, longitude });
  const pet = petQuery.data ?? null;
  const loading = petQuery.isLoading;
  const error = !id
    ? 'Pet ID is required'
    : petQuery.isError
      ? 'Failed to load pet details. Please try again.'
      : null;
  // The pet payload only embeds the rescue's name and location; the donation link
  // comes from the rescue record (same cached query as the rescue profile page).
  const rescueQuery = useRescue(pet?.rescue_id);
  const { isFavorite, toggle: favoriteToggle } = usePetFavorite(id, isAuthenticated);
  const favoriteLoading = favoriteToggle.isPending;
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // ADS-638: after a signed-out user clicks "Sign in to message rescue"
  // and completes auth, they land back here with `?action=contact`. We
  // auto-trigger the contact flow once (per page load) so they don't
  // have to click again.
  const pendingContactRef = useRef(false);

  // Use real browser history so the back button returns to wherever the
  // user actually came from (favourites, home, search). Falls back to the
  // home page when there's no history (e.g. user opened a shared link).
  const handleBackClick = () => {
    if (window.history.length > 1) {
      navigate(-1);
      return;
    }
    navigate('/');
  };

  // Report one view per pet and sign-in state; the ref also keeps StrictMode's
  // double effect run from reporting twice.
  const reportedViewRef = useRef<string | null>(null);
  useEffect(() => {
    if (!id || !pet) {
      return;
    }
    const viewKey = `${id}:${isAuthenticated}`;
    if (reportedViewRef.current === viewKey) {
      return;
    }
    reportedViewRef.current = viewKey;

    // Log pet details view (existing Statsig tracking)
    logEvent('pet_details_viewed', 1, {
      pet_id: id,
      pet_name: pet.name,
      pet_type: pet.type ?? 'unknown',
      pet_breed: pet.breed || 'unknown',
      pet_age_years: pet.age_years?.toString() || 'unknown',
      pet_status: pet.status ?? 'unknown',
      pet_gender: pet.gender || 'unknown',
      pet_size: pet.size || 'unknown',
      has_images: pet.images && pet.images.length > 0 ? 'true' : 'false',
      image_count: (pet.images?.length || 0).toString(),
      user_authenticated: isAuthenticated.toString(),
    });

    // Count this as a genuine detail-page view (drives the swipe card's
    // "views today" label). Gated like the rest of our analytics: only
    // with the user's analytics consent and never under Do Not Track.
    // Best-effort — a failure must not affect the page.
    if (isAuthenticated && hasAnalyticsConsent() && navigator.doNotTrack !== '1') {
      void petService.recordView(id).catch(() => {});
    }
  }, [id, pet, isAuthenticated, logEvent]);

  const handleFavoriteToggle = async () => {
    if (!isAuthenticated || !pet) {
      return;
    }

    try {
      await favoriteToggle.mutateAsync({ petId: pet.pet_id, isFavorite });

      // Log favorite / unfavorite event
      logEvent(isFavorite ? 'pet_unfavorited' : 'pet_favorited', 1, {
        pet_id: pet.pet_id.toString(),
        pet_name: pet.name || 'unknown',
        pet_type: pet.type || 'unknown',
        pet_breed: pet.breed || 'unknown',
        source_page: 'pet_details',
        user_authenticated: isAuthenticated.toString(),
      });
    } catch (error) {
      console.error('Failed to toggle favorite:', error);

      // Log favorite error
      logEvent('pet_favorite_error', 1, {
        pet_id: pet.pet_id.toString(),
        action: isFavorite ? 'remove' : 'add',
        error_message: error instanceof Error ? error.message : 'unknown_error',
        user_authenticated: isAuthenticated.toString(),
      });

      // Surface failure to the user — without this the button silently
      // snaps back and the user assumes the save succeeded.
      toast.error(
        isFavorite
          ? 'Could not remove from favourites. Please try again.'
          : 'Could not save to favourites. Please try again.',
        { action: { label: 'Retry', onClick: handleFavoriteToggle } }
      );
    }
  };

  const handleContactRescue = async () => {
    if (!pet?.rescue_id) {
      return;
    }
    if (!isAuthenticated) {
      return;
    }

    // Log contact attempt
    logEvent('rescue_contact_attempted', 1, {
      pet_id: pet.pet_id.toString(),
      pet_name: pet.name || 'unknown',
      pet_type: pet.type || 'unknown',
      rescue_id: pet.rescue_id.toString(),
      source_page: 'pet_details',
      user_authenticated: isAuthenticated.toString(),
    });

    try {
      // Start a conversation with the rescue
      const conversation = await startConversation(pet.rescue_id, pet.pet_id);

      // Log successful contact initiation
      logEvent('rescue_contact_successful', 1, {
        pet_id: pet.pet_id.toString(),
        pet_name: pet.name || 'unknown',
        rescue_id: pet.rescue_id.toString(),
        conversation_id: conversation.id.toString(),
        source_page: 'pet_details',
        user_authenticated: isAuthenticated.toString(),
      });

      // Navigate to the specific conversation
      navigate(`/chat/${conversation.id}`);
    } catch (error) {
      console.error('Failed to start conversation:', error);

      // Log contact error
      logEvent('rescue_contact_error', 1, {
        pet_id: pet.pet_id.toString(),
        rescue_id: pet.rescue_id.toString(),
        error_message: error instanceof Error ? error.message : 'unknown_error',
        source_page: 'pet_details',
        user_authenticated: isAuthenticated.toString(),
      });

      // Add user-visible error handling. Chat init failures are usually
      // transient, so offer a Retry action on the toast.
      toast.error('Failed to start conversation. Please try again.', {
        action: {
          label: 'Retry',
          onClick: handleContactRescue,
        },
      });
    }
  };

  // ADS-638: resume the original action when a signed-out user returns
  // from `/login?redirect=…&action=contact`. We strip the param off the
  // URL after firing so refreshing the page doesn't re-trigger the
  // chat creation flow.
  useEffect(() => {
    if (!isAuthenticated || !pet?.rescue_id) {
      return;
    }
    if (searchParams.get('action') !== 'contact') {
      return;
    }
    if (pendingContactRef.current) {
      return;
    }
    pendingContactRef.current = true;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('action');
    setSearchParams(nextParams, { replace: true });
    void handleContactRescue();
    // handleContactRescue is recreated on every render but is stable
    // enough for this one-shot resume — guarded by pendingContactRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, pet?.rescue_id, searchParams]);

  const handleImageSelect = (index: number) => {
    setSelectedImageIndex(index);

    // Log image gallery interaction
    if (pet) {
      logEvent('pet_image_selected', 1, {
        pet_id: pet.pet_id.toString(),
        pet_name: pet.name || 'unknown',
        image_index: index.toString(),
        total_images: pet.images?.length.toString() || '0',
        source_page: 'pet_details',
        user_authenticated: isAuthenticated.toString(),
      });
    }
  };

  const handleApplyClick = () => {
    if (pet) {
      // Existing Statsig tracking
      logEvent('adoption_application_started', 1, {
        pet_id: pet.pet_id.toString(),
        pet_name: pet.name || 'unknown',
        pet_type: pet.type || 'unknown',
        pet_breed: pet.breed || 'unknown',
        pet_age_years: pet.age_years?.toString() || 'unknown',
        pet_status: pet.status || 'unknown',
        source_page: 'pet_details',
        user_authenticated: isAuthenticated.toString(),
      });
    }
  };

  const handleRescueProfileClick = () => {
    if (pet) {
      logEvent('rescue_profile_viewed', 1, {
        pet_id: pet.pet_id.toString(),
        rescue_id: pet.rescue_id?.toString() || 'unknown',
        source_page: 'pet_details',
        user_authenticated: isAuthenticated.toString(),
      });
    }
  };

  // Pet schema fields are optional because different API responses return
  // different subsets (lib.pets/src/schemas.ts:55-57). Treat absent
  // size / status as "Unknown" rather than crashing the details page.
  const formatSize = (size: string | undefined) => {
    if (!size) {
      return 'Unknown';
    }
    return size.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase());
  };

  if (loading) {
    return (
      <div className={styles.pageContainer}>
        <PetDetailSkeleton />
      </div>
    );
  }

  if (error || !pet) {
    return (
      <div className={styles.pageContainer}>
        <ErrorState
          title='Pet Not Found'
          message={error || 'The pet you are looking for could not be found.'}
        />
        <div className={styles.errorActions}>
          <Link className={styles.errorActionLink} to='/'>
            Back to Home
          </Link>
        </div>
      </div>
    );
  }

  const primaryPhoto = pet.images?.[selectedImageIndex] || pet.images?.[0];
  const resolvedPrimaryPhotoUrl = resolveFileUrl(primaryPhoto?.url);

  return (
    <div className={styles.pageContainer}>
      <div className={styles.backRow}>
        <Button
          variant='outline'
          size='sm'
          onClick={handleBackClick}
          startIcon={<ArrowLeft size='1em' aria-hidden='true' />}
        >
          Back
        </Button>
      </div>

      <PageHeader
        title={pet.name}
        description={[
          pet.type,
          pet.breed,
          formatAge(pet.age_years, pet.age_months),
          pet.gender,
          formatSize(pet.size),
        ]
          .filter(Boolean)
          .join(' • ')}
        actions={
          <>
            <StatusBadge
              kind='pet'
              status={pet.status ?? 'unknown'}
              label={petStatusLongLabel(pet.status)}
              size='md'
            />
            {isAuthenticated && (
              <Button
                variant='outline'
                size='sm'
                onClick={handleFavoriteToggle}
                disabled={favoriteLoading}
                startIcon={
                  <Heart
                    size='1em'
                    aria-hidden='true'
                    fill={isFavorite ? 'currentColor' : 'none'}
                  />
                }
              >
                {isFavorite ? 'Favourited' : 'Add to Favourites'}
              </Button>
            )}
          </>
        }
      />

      <div className={styles.mainContent}>
        <div className={styles.imageSection}>
          <div className='primary-image'>
            {resolvedPrimaryPhotoUrl ? (
              <img
                src={resolvedPrimaryPhotoUrl}
                alt={pet.name}
                onError={e => {
                  e.currentTarget.style.display = 'none';
                  const fallback = e.currentTarget.nextElementSibling;
                  if (fallback instanceof HTMLElement) {
                    fallback.style.display = 'flex';
                  }
                }}
              />
            ) : null}
            <div
              className={styles.placeholderImage}
              style={{ display: resolvedPrimaryPhotoUrl ? 'none' : 'flex' }}
            />
          </div>
          {pet.images && pet.images.length > 1 && (
            <div className='thumbnail-grid'>
              {pet.images.map((image, index) => (
                <div
                  key={image.image_id ?? image.url}
                  className={`thumbnail ${index === selectedImageIndex ? 'active' : ''}`}
                  onClick={() => handleImageSelect(index)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleImageSelect(index);
                    }
                  }}
                  role='button'
                  tabIndex={0}
                  aria-label={`View photo ${index + 1} of ${pet.name}`}
                >
                  {resolveFileUrl(image.url) ? (
                    <>
                      <img
                        src={resolveFileUrl(image.url)!}
                        alt={`${pet.name} ${index + 1}`}
                        onError={e => {
                          e.currentTarget.style.display = 'none';
                          e.currentTarget.nextElementSibling?.setAttribute(
                            'style',
                            'display: flex'
                          );
                        }}
                      />
                      <div className={styles.thumbnailPlaceholder} style={{ display: 'none' }} />
                    </>
                  ) : (
                    <div className={styles.thumbnailPlaceholder} />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={styles.sidebar}>
          <Card className={styles.infoCard}>
            <h2>Pet Details</h2>
            <div className='info-grid'>
              <div className='info-item'>
                <span className='label'>Type</span>
                <span className='value'>{pet.type}</span>
              </div>
              {pet.breed && (
                <div className='info-item'>
                  <span className='label'>Breed</span>
                  <span className='value'>{pet.breed}</span>
                </div>
              )}
              <div className='info-item'>
                <span className='label'>Age</span>
                <span className='value'>{formatAge(pet.age_years, pet.age_months)}</span>
              </div>
              <div className='info-item'>
                <span className='label'>Size</span>
                <span className='value'>{formatSize(pet.size)}</span>
              </div>
              <div className='info-item'>
                <span className='label'>Gender</span>
                <span className='value'>{pet.gender}</span>
              </div>
              {pet.rescue?.location && (
                <div className='info-item'>
                  <span className='label'>Location</span>
                  <span className='value'>{pet.rescue.location}</span>
                </div>
              )}
              {pet.distance !== undefined && (
                <div className='info-item'>
                  <span className='label'>Distance</span>
                  <span className='value'>{pet.distance.toFixed(1)} mi away</span>
                </div>
              )}
            </div>
          </Card>

          <Card className={styles.actionCard}>
            <h3>Interested in {pet.name}?</h3>
            {(() => {
              // A13: surface rescue verification state. `status` is missing
              // on legacy API responses and isn't part of the lib.pets
              // PetRescueSchema type yet — read it through a narrowed
              // index access so the call site stays type-safe.
              const rescueStatus = (pet.rescue as { status?: string } | undefined)?.status;
              const isUnverified = !!rescueStatus && rescueStatus !== 'verified';
              const verificationTooltip =
                'This rescue is awaiting verification — please check back soon';
              return (
                <>
                  {pet.rescue_id && pet.rescue?.name && (
                    <div className='rescue-info'>
                      <div className='rescue-name'>
                        From{' '}
                        <Link to={`/rescues/${pet.rescue_id}`} onClick={handleRescueProfileClick}>
                          {pet.rescue.name}
                        </Link>
                        {pet.rescue.location ? ` · ${pet.rescue.location}` : ''}
                      </div>
                      {isUnverified && <Badge variant='warning'>Pending verification</Badge>}
                    </div>
                  )}
                  <div className='actions'>
                    {pet.status === 'available' &&
                      (() => {
                        const applyCta = renderApplyCta({
                          isAuthenticated,
                          isUnverified,
                          verificationTooltip,
                          petId: pet.pet_id,
                          onApplyClick: handleApplyClick,
                        });
                        return waitlistEnabled ? (
                          <WaitlistApplyCta
                            petId={pet.pet_id}
                            isAuthenticated={isAuthenticated}
                            isUnverified={isUnverified}
                            applyCta={applyCta}
                          />
                        ) : (
                          applyCta
                        );
                      })()}
                    {pet.rescue_id &&
                      renderContactCta({
                        isAuthenticated,
                        isUnverified,
                        verificationTooltip,
                        petId: pet.pet_id,
                        onContactClick: handleContactRescue,
                      })}
                    {pet.rescue_id && (
                      <DonateLink
                        donationUrl={rescueQuery.data?.donationUrl}
                        rescueId={pet.rescue_id}
                        source='pet_page'
                        rescueName={rescueQuery.data?.name ?? pet.rescue?.name ?? 'this rescue'}
                      />
                    )}
                    {/*
                      ADS-639: tertiary "View Rescue Profile" inline link.
                      Only shown to signed-in users — ADS-638's signed-out
                      block deliberately limits itself to the two sign-in
                      CTAs and is out of scope for the new hierarchy.
                    */}
                    {pet.rescue_id && isAuthenticated && (
                      <Link
                        className={styles.tertiaryLink}
                        to={`/rescues/${pet.rescue_id}`}
                        onClick={handleRescueProfileClick}
                      >
                        View Rescue Profile
                      </Link>
                    )}
                  </div>
                </>
              );
            })()}
          </Card>
        </div>

        {pet.long_description && (
          <Card className={styles.descriptionCard}>
            <h2>About {pet.name}</h2>
            <p>{pet.long_description}</p>
          </Card>
        )}
      </div>
    </div>
  );
};
