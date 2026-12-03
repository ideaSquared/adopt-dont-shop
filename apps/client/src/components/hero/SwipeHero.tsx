import React from 'react';
import { Hand, Search, TrendingUp, WandSparkles, Zap } from 'lucide-react';
import { Link } from 'react-router';
import { useStatsig } from '@/hooks/useStatsig';
import * as styles from './SwipeHero.css';

export const SwipeHero: React.FC = () => {
  const { logEvent } = useStatsig();

  const trackHeroCtaClick = (entryPath: 'discover' | 'search') => {
    logEvent('hero_cta_clicked', 1, {
      entry_path: entryPath,
      source: 'swipe_hero',
    });
  };

  return (
    <section className={styles.heroContainer}>
      <div className={styles.heroContent}>
        <div className={styles.swipeBadge}>
          <WandSparkles size='1em' className={styles.sparkle} />
          New: Smart Pet Matching
        </div>

        <h1 className={styles.mainHeading}>
          Find Your Next
          <br />
          Companion with a Swipe
        </h1>

        <p className={styles.subtitle}>
          Swipe through adoptable pets matched to your preferences and lifestyle. Like the ones that
          catch your eye — we'll connect you with their rescue.
        </p>

        <div className={styles.ctaContainer}>
          <Link
            className={styles.primaryButton}
            to='/discover'
            title='Swipe through matches'
            onClick={() => trackHeroCtaClick('discover')}
          >
            <Hand size='1em' className={styles.primaryButtonIcon} />
            Start Swiping Now
          </Link>
          <Link
            className={styles.secondaryButton}
            to='/search'
            title='Filter and browse all pets'
            onClick={() => trackHeroCtaClick('search')}
          >
            <Search size='1em' />
            Browse All Pets
          </Link>
        </div>

        <div className={styles.featureCards}>
          <div className={styles.featureCard}>
            <Hand size='1em' className='icon' />
            <h2>Smart Swiping</h2>
            <p>Swipe right to like, left to pass. Matches improve as you set more preferences.</p>
          </div>

          <div className={styles.featureCard}>
            <TrendingUp size='1em' className='icon' />
            <h2>Preference Matching</h2>
            <p>See pets that fit your home, lifestyle, and experience level first.</p>
          </div>

          <div className={styles.featureCard}>
            <Zap size='1em' className='icon' />
            <h2>Quick & Fun</h2>
            <p>A faster way to browse adoptable pets — no endless scrolling required.</p>
          </div>
        </div>
      </div>
    </section>
  );
};
