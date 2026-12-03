import { PetCard } from '@/components/PetCard';
import { SwipeHero } from '@/components/hero/SwipeHero';
import { TopPicksHomeModule } from '@/components/home/TopPicksHomeModule';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import { useStatsig } from '@/hooks/useStatsig';
import { petService } from '@/services';
import { Button, EmptyState, ErrorState } from '@adopt-dont-shop/lib.components';
import { useQuery } from '@tanstack/react-query';
import { PetCardSkeletonGrid } from '@/components/skeletons';
import {
  ArrowRight,
  ClipboardCheck,
  HeartHandshake,
  House,
  MessageCircle,
  Search,
  Sparkles,
} from 'lucide-react';
import React, { useEffect } from 'react';
import { Link } from 'react-router';
import * as styles from './HomePage.css';

const FEATURED_PET_COUNT = 8;

const ADOPTION_STEPS = [
  {
    icon: Search,
    title: 'Discover',
    body: "Swipe or search by species, size and distance, and save the pets you can't stop thinking about.",
  },
  {
    icon: MessageCircle,
    title: 'Talk to the rescue',
    body: 'Message the people who know the animal best about temperament, history and the home that would suit.',
  },
  {
    icon: ClipboardCheck,
    title: 'Apply in one place',
    body: 'Fill in your details once, then follow every application from sent to home visit.',
  },
] as const;

const ADOPTION_REASONS = [
  {
    icon: Sparkles,
    title: 'A second chance',
    body: 'Every animal in a rescue is there through no fault of its own.',
  },
  {
    icon: HeartHandshake,
    title: 'An honest match',
    body: 'Rescues know their animals and will tell you who suits your life.',
  },
  {
    icon: House,
    title: 'Room for the next one',
    body: 'Each adoption frees a space for another animal that needs help.',
  },
] as const;

export const HomePage: React.FC = () => {
  const { isAuthenticated } = useAuth();
  const { logEvent } = useStatsig();

  useEffect(() => {
    // Log page view
    logEvent('homepage_viewed', 1, {
      user_authenticated: isAuthenticated.toString(),
      timestamp: new Date().toISOString(),
    });
  }, [isAuthenticated, logEvent]);

  const featuredQuery = useQuery({
    queryKey: ['pets', 'featured', FEATURED_PET_COUNT],
    queryFn: async () => {
      const featured = await petService.getFeaturedPets(FEATURED_PET_COUNT);
      // No pet is flagged as featured yet: show the newest listings instead of a blank section.
      return featured.length > 0 ? featured : petService.getRecentPets(FEATURED_PET_COUNT);
    },
    staleTime: 5 * 60 * 1000,
  });
  const featuredPets = featuredQuery.data ?? [];
  const isLoading = featuredQuery.isLoading;
  const error = featuredQuery.isError
    ? 'Failed to load featured pets. Please try again later.'
    : null;

  useEffect(() => {
    const pets = featuredQuery.data;
    if (!pets) {
      return;
    }
    // Log successful load (existing Statsig tracking)
    logEvent('featured_pets_loaded', pets.length, {
      pet_count: pets.length.toString(),
      load_time_ms: (Date.now() - performance.now()).toString(),
    });
    // Fire once per successful fetch, not on every identity change of the trackers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [featuredQuery.dataUpdatedAt]);

  useEffect(() => {
    const err = featuredQuery.error;
    if (!err) {
      return;
    }
    console.error('Error loading featured pets:', err);

    // Log error (existing Statsig tracking)
    logEvent('featured_pets_load_error', 1, {
      error_message: err.message || 'Unknown error',
    });
    // Fire once per failed fetch, not on every identity change of the trackers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [featuredQuery.errorUpdatedAt]);

  const handleViewAllPetsClick = () => {
    // Existing Statsig tracking
    logEvent('homepage_view_all_pets_clicked', 1, {
      featured_pets_count: featuredPets.length.toString(),
      user_authenticated: isAuthenticated.toString(),
    });
  };

  const handleCTAClick = (action: 'browse_pets' | 'get_started' | 'learn_more') => {
    // Existing Statsig tracking
    logEvent('homepage_cta_clicked', 1, {
      cta_action: action,
      user_authenticated: isAuthenticated.toString(),
      featured_pets_visible: featuredPets.length.toString(),
    });
  };

  return (
    <div>
      <SwipeHero />

      {/* ADS-636: surface personalised picks when the user has prefs */}
      <TopPicksHomeModule />

      <section className={styles.section} aria-labelledby='home-steps-heading'>
        <div className={styles.container}>
          <header className={styles.sectionHeader}>
            <p className={styles.kicker}>From scrolling to sofa</p>
            <h2 id='home-steps-heading' className={styles.sectionHeading}>
              How adoption works
            </h2>
          </header>
          <ol className={styles.steps}>
            {ADOPTION_STEPS.map(({ icon: Icon, title, body }, index) => (
              <li key={title} className={styles.step}>
                <span className={styles.stepNumber} aria-hidden='true'>
                  {index + 1}
                </span>
                <h3 className={styles.cardTitle}>
                  <Icon size='1em' aria-hidden='true' className={styles.cardIcon} />
                  {title}
                </h3>
                <p className={styles.cardBody}>{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Featured Pets Section */}
      <section className={styles.featuredSection} aria-labelledby='home-featured-heading'>
        <div className={styles.container}>
          <header className={styles.sectionHeader}>
            <p className={styles.kicker}>Looking for a home</p>
            <h2 id='home-featured-heading' className={styles.sectionHeading}>
              Featured Pets
            </h2>
          </header>

          {isLoading && (
            <div className={styles.petGrid}>
              <PetCardSkeletonGrid count={8} />
            </div>
          )}

          {error && <ErrorState message={error} onRetry={() => void featuredQuery.refetch()} />}

          {!isLoading && !error && (
            <>
              {featuredPets.length === 0 ? (
                <EmptyState
                  title='No pets listed right now'
                  description='New pets are added all the time, so please check back soon.'
                />
              ) : (
                <div className={styles.petGrid}>
                  {featuredPets.map(pet => (
                    <PetCard key={pet.pet_id} pet={pet} />
                  ))}
                </div>
              )}

              <div className={styles.centerAlign}>
                <Link to='/search' onClick={handleViewAllPetsClick}>
                  <Button variant='outline'>
                    View All Pets <ArrowRight size='1em' aria-hidden='true' />
                  </Button>
                </Link>
              </div>
            </>
          )}
        </div>
      </section>

      <section className={styles.section} aria-labelledby='home-reasons-heading'>
        <div className={styles.container}>
          <header className={styles.sectionHeader}>
            <p className={styles.kicker}>{"Adopt, don't shop"}</p>
            <h2 id='home-reasons-heading' className={styles.sectionHeading}>
              Why adopt?
            </h2>
          </header>
          <ul className={styles.reasons}>
            {ADOPTION_REASONS.map(({ icon: Icon, title, body }) => (
              <li key={title} className={styles.reason}>
                <span className={styles.reasonIcon} aria-hidden='true'>
                  <Icon size='1em' />
                </span>
                <h3 className={styles.cardTitle}>{title}</h3>
                <p className={styles.cardBody}>{body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Call to Action Section */}
      <section className={styles.ctaSection}>
        <div className={styles.container}>
          <h2 className={styles.ctaHeading}>Ready to Make a Difference?</h2>
          <p>
            {isAuthenticated
              ? 'Browse our available pets and find your next companion.'
              : 'Create your account and start your adoption journey.'}
          </p>
          {isAuthenticated ? (
            <Link to='/search' onClick={() => handleCTAClick('browse_pets')}>
              <Button variant='outline' className={styles.ctaSecondaryButton}>
                Browse Pets
              </Button>
            </Link>
          ) : (
            <Link to='/register' onClick={() => handleCTAClick('get_started')}>
              <Button size='lg' variant='secondary'>
                Get Started
              </Button>
            </Link>
          )}
        </div>
      </section>
    </div>
  );
};
