import React, { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import { useFeatureGate } from '@adopt-dont-shop/lib.feature-flags';
import {
  Alert,
  Button,
  Container,
  ErrorState,
  PageHeader,
  Spinner,
  TextArea,
} from '@adopt-dont-shop/lib.components';
import { useMyPendingCheckIns, useOpenRescueChat, useRespondToCheckIn } from '@/hooks/useCheckIns';
import type { CheckInMood } from '@/services/checkInService';
import * as styles from './CheckInPage.css';

// Rollout gate for the post-adoption check-in page (#1910). Off, missing or
// before Statsig loads, the page is not shown. Remove once fully rolled out.
const CHECK_IN_PAGE_GATE = 'adopter_check_in_page';

const NOTE_MAX_LENGTH = 1000;

const MOOD_OPTIONS: ReadonlyArray<{ mood: CheckInMood; label: string; hint: string }> = [
  { mood: 'going_well', label: 'Going well', hint: 'Settling in nicely' },
  { mood: 'some_challenges', label: 'Some challenges', hint: 'A few things to work on' },
  { mood: 'struggling', label: 'Struggling', hint: 'We could use some help' },
];

// The behaviour support help articles seeded through the CMS
// (scripts/lib/seed-personas.mjs `helpArticles`). The copy is placeholder.
const BEHAVIOUR_HELP_ARTICLES: ReadonlyArray<{ slug: string; title: string }> = [
  { slug: 'behaviour-support-settling-in', title: 'Settling in: the first few weeks' },
  { slug: 'behaviour-support-home-alone', title: 'Helping your pet cope when left alone' },
  { slug: 'behaviour-support-house-training', title: 'House training setbacks' },
];

const BehaviourHelpLinks: React.FC = () => (
  <section className={styles.helpSection} aria-labelledby='check-in-help-heading'>
    <h2 id='check-in-help-heading' className={styles.sectionTitle}>
      Behaviour help
    </h2>
    <ul className={styles.helpList}>
      {BEHAVIOUR_HELP_ARTICLES.map(article => (
        <li key={article.slug}>
          <Link to={`/help/${article.slug}`} className={styles.helpLink}>
            <span>{article.title}</span>
            <ChevronRight size='1.25em' aria-hidden='true' />
          </Link>
        </li>
      ))}
    </ul>
  </section>
);

type Answered = { mood: CheckInMood; applicationId: string };

const TalkToRescue: React.FC<{ applicationId: string }> = ({ applicationId }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const openChat = useOpenRescueChat();

  const handleClick = () => {
    openChat.mutate(applicationId, {
      onSuccess: chatId => navigate(`/chat/${chatId}`, { state: { from: location.pathname } }),
    });
  };

  return (
    <>
      {openChat.isError && (
        <Alert variant='error' title='The chat could not be opened'>
          Please try again.
        </Alert>
      )}
      <Button
        type='button'
        size='lg'
        isLoading={openChat.isPending}
        className={styles.submit}
        onClick={handleClick}
      >
        Talk to the rescue
      </Button>
    </>
  );
};

const ThankYou: React.FC<Answered> = ({ mood, applicationId }) => {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <section className={styles.panel} aria-labelledby='check-in-thanks-heading'>
      <h2
        id='check-in-thanks-heading'
        ref={headingRef}
        tabIndex={-1}
        className={styles.sectionTitle}
      >
        Thank you for letting us know
      </h2>
      <p className={styles.bodyText}>
        {mood === 'struggling'
          ? 'The rescue has been told and will be in touch to help.'
          : 'Your answer has been sent to the rescue.'}
      </p>
      {mood === 'struggling' && <TalkToRescue applicationId={applicationId} />}
    </section>
  );
};

type CheckInFormProps = {
  checkInId: string;
  offsetDays: number;
  onAnswered: (mood: CheckInMood) => void;
};

const CheckInForm: React.FC<CheckInFormProps> = ({ checkInId, offsetDays, onAnswered }) => {
  const [mood, setMood] = useState<CheckInMood | null>(null);
  const [note, setNote] = useState('');
  const [showMoodError, setShowMoodError] = useState(false);
  const respond = useRespondToCheckIn(checkInId);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!mood) {
      setShowMoodError(true);
      return;
    }
    respond.mutate({ mood, note }, { onSuccess: () => onAnswered(mood) });
  };

  return (
    <form className={styles.panel} onSubmit={handleSubmit} noValidate>
      <fieldset
        className={styles.fieldset}
        aria-describedby={showMoodError && !mood ? 'check-in-mood-error' : undefined}
      >
        <legend className={styles.legend}>How is it going at day {offsetDays}?</legend>
        <div className={styles.moodGrid}>
          {MOOD_OPTIONS.map(option => {
            const selected = mood === option.mood;
            return (
              <button
                key={option.mood}
                type='button'
                aria-pressed={selected}
                className={clsx(styles.moodTile, selected && styles.moodTileSelected)}
                onClick={() => setMood(option.mood)}
              >
                <span className={styles.moodLabel}>{option.label}</span>
                <span className={styles.moodHint}>{option.hint}</span>
              </button>
            );
          })}
        </div>
        {showMoodError && !mood && (
          <p id='check-in-mood-error' className={styles.errorText} role='alert'>
            Choose how it is going.
          </p>
        )}
      </fieldset>

      <TextArea
        id='check-in-note'
        label='Anything you want the rescue to know? (optional)'
        helperText='Only the rescue’s staff can see this.'
        value={note}
        onChange={event => setNote(event.target.value)}
        maxLength={NOTE_MAX_LENGTH}
        showCharacterCount
        rows={3}
        fullWidth
      />

      {respond.isError && (
        <Alert variant='error' title='Your answer was not sent'>
          Please try again.
        </Alert>
      )}

      <Button type='submit' size='lg' isLoading={respond.isPending} className={styles.submit}>
        Send answer
      </Button>
    </form>
  );
};

const CheckInContent: React.FC<{ checkInId: string }> = ({ checkInId }) => {
  const [answered, setAnswered] = useState<Answered | null>(null);
  const { data, isLoading, isError, refetch } = useMyPendingCheckIns(answered === null);

  if (answered) {
    return <ThankYou mood={answered.mood} applicationId={answered.applicationId} />;
  }
  if (isLoading) {
    return (
      <div className={styles.spinnerWrapper}>
        <Spinner size='lg' label='Loading your check-in' />
      </div>
    );
  }
  if (isError) {
    return (
      <ErrorState
        message='We couldn’t load your check-in. Please try again.'
        onRetry={() => void refetch()}
      />
    );
  }
  const checkIn = data?.find(c => c.checkInId === checkInId);
  if (!checkIn) {
    return (
      <section className={styles.panel} aria-labelledby='check-in-closed-heading'>
        <h2 id='check-in-closed-heading' className={styles.sectionTitle}>
          This check-in is closed
        </h2>
        <p className={styles.bodyText}>It has already been answered or is no longer open.</p>
      </section>
    );
  }
  return (
    <CheckInForm
      checkInId={checkIn.checkInId}
      offsetDays={checkIn.offsetDays}
      onAnswered={mood => setAnswered({ mood, applicationId: checkIn.applicationId })}
    />
  );
};

export const CheckInPage: React.FC = () => {
  const { checkInId = '' } = useParams<{ checkInId: string }>();
  const location = useLocation();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { value: enabled } = useFeatureGate(CHECK_IN_PAGE_GATE);

  if (!enabled) {
    return <Navigate to='/' replace />;
  }
  if (authLoading) {
    return (
      <div className={styles.spinnerWrapper}>
        <Spinner size='lg' label='Loading' />
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to={`/login?redirect=${encodeURIComponent(location.pathname)}`} replace />;
  }

  return (
    <Container size='sm' className={styles.pageContainer}>
      <PageHeader
        className={styles.header}
        title='How is your new pet settling in?'
        description='It takes less than a minute. The rescue reads every answer.'
      />
      <CheckInContent checkInId={checkInId} />
      <BehaviourHelpLinks />
    </Container>
  );
};
