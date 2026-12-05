import React, { useEffect, useState } from 'react';
import clsx from 'clsx';
import { Button } from '@adopt-dont-shop/lib.components';
import type { SaveStatus } from '@/hooks/useApplicationDraft';
import type { Pet } from '@/services';
import { QuestionCategoryStep } from './QuestionCategoryStep';
import type { Question } from './QuestionField';
import { formatHouseholdMembers, parseHouseholdMembers } from './HouseholdMembersField';
import { formatCurrentPets, parseCurrentPets } from './CurrentPetsField';
import { shouldShowQuestion } from './questionConditions';
import * as styles from './ApplicationForm.css';

export type CategoryGroup = {
  category: string;
  title: string;
  description?: string;
  questions: Question[];
};

type ApplicationFormProps = {
  categories: CategoryGroup[];
  currentStep: number;
  answers: Record<string, unknown>;
  pet: Pet | null;
  prefilledKeys?: ReadonlySet<string>;
  onStepComplete: (answers: Record<string, unknown>) => void;
  onStepBack: () => void;
  onEditStep?: (step: number) => void;
  onSubmit: () => void;
  onSaveDraft: () => void;
  onChange: (answers: Record<string, unknown>) => void;
  isSubmitting: boolean;
  saveStatus: SaveStatus;
  lastSaved: Date | null;
  referencesConsented: boolean;
  onReferencesConsentChange: (consented: boolean) => void;
};

const formatLastSaved = (date: Date): string => {
  const diffSeconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSeconds < 60) {
    return 'just now';
  }
  const diffMinutes = Math.floor(diffSeconds / 60);
  return diffMinutes === 1 ? '1 minute ago' : `${diffMinutes} minutes ago`;
};

const LAST_SAVED_TICK_MS = 30_000;

const SaveStatusMessage: React.FC<{ status: SaveStatus; lastSaved: Date | null }> = ({
  status,
  lastSaved,
}) => {
  // Tick a render every 30s so the relative "X minutes ago" label stays fresh
  // even while the user is idle and the save status has settled.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!lastSaved) {
      return;
    }
    const interval = setInterval(() => {
      setTick(t => t + 1);
    }, LAST_SAVED_TICK_MS);
    return () => clearInterval(interval);
  }, [lastSaved]);

  if (status === 'saving') {
    return (
      <span className={clsx(styles.saveStatusText, styles.saveStatusVariants.saving)}>
        Saving draft…
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className={clsx(styles.saveStatusText, styles.saveStatusVariants.error)}>
        Failed to save draft
      </span>
    );
  }
  // Keep the confirmation visible for the whole session once a save has
  // happened, not just immediately after — anxiety reducer.
  if (lastSaved) {
    return (
      <span className={clsx(styles.saveStatusText, styles.saveStatusVariants.saved)}>
        Draft saved {formatLastSaved(lastSaved)}
      </span>
    );
  }
  return null;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// 1990-04-12 -> 12 April 1990. UTC so the date never shifts with the viewer's time zone.
const formatIsoDate = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const formatAnswerValue = (value: unknown): string => {
  if (value === null || value === undefined || value === '') {
    return '—';
  }
  if (value === true) {
    return 'Yes';
  }
  if (value === false) {
    return 'No';
  }
  if (Array.isArray(value)) {
    const householdMembers = parseHouseholdMembers(value);
    if (householdMembers.length > 0) {
      return formatHouseholdMembers(householdMembers);
    }
    const currentPets = parseCurrentPets(value);
    if (currentPets.length > 0) {
      return formatCurrentPets(currentPets);
    }
    return value.join(', ');
  }
  if (typeof value === 'string' && ISO_DATE.test(value)) {
    return formatIsoDate(value);
  }
  return String(value);
};

const ReviewStep: React.FC<{
  categories: CategoryGroup[];
  answers: Record<string, unknown>;
  referencesConsented: boolean;
  showConsentError: boolean;
  onReferencesConsentChange: (consented: boolean) => void;
  onEditStep?: (step: number) => void;
}> = ({
  categories,
  answers,
  referencesConsented,
  showConsentError,
  onReferencesConsentChange,
  onEditStep,
}) => (
  <div className={styles.reviewContainer}>
    <h2 className={styles.reviewTitle}>One last look 👀</h2>
    <p className={styles.reviewDescription}>
      Everything checked? Press Edit on any section to pop back and tweak an answer before we send
      it off.
    </p>
    {categories.map(({ category, title, questions }, index) => {
      const answeredQuestions = questions.filter(
        q =>
          shouldShowQuestion(q, answers) &&
          answers[q.questionKey] !== undefined &&
          answers[q.questionKey] !== ''
      );
      if (answeredQuestions.length === 0) {
        return null;
      }
      return (
        <div className={styles.reviewCategory} key={category}>
          <div className={styles.reviewCategoryHeader}>
            <h3 className={styles.reviewCategoryTitle}>{title}</h3>
            {onEditStep && (
              <Button
                variant='link'
                size='sm'
                aria-label={`Edit ${title}`}
                onClick={() => onEditStep(index + 1)}
              >
                Edit
              </Button>
            )}
          </div>
          {answeredQuestions.map(q => (
            <div className={styles.reviewItem} key={q.questionId}>
              <span className={styles.reviewLabel}>{q.questionText}</span>
              <span className={styles.reviewValue}>
                {formatAnswerValue(answers[q.questionKey])}
              </span>
            </div>
          ))}
        </div>
      );
    })}
    <div className={styles.reviewCategory}>
      <label className={styles.consentRow}>
        <input
          type='checkbox'
          checked={referencesConsented}
          onChange={e => onReferencesConsentChange(e.target.checked)}
          aria-required='true'
          aria-invalid={showConsentError && !referencesConsented}
        />
        <span className={styles.reviewLabel}>
          I confirm my references have agreed to be contacted about this application.
        </span>
      </label>
      {showConsentError && !referencesConsented && (
        <p className={styles.consentError} role='alert'>
          Tick the box above to confirm your references
        </p>
      )}
    </div>
  </div>
);

export const ApplicationForm: React.FC<ApplicationFormProps> = ({
  categories,
  currentStep,
  answers,
  pet: _pet,
  prefilledKeys,
  onStepComplete,
  onStepBack,
  onEditStep,
  onSubmit,
  onSaveDraft,
  onChange,
  isSubmitting,
  saveStatus,
  lastSaved,
  referencesConsented,
  onReferencesConsentChange,
}) => {
  const totalSteps = categories.length + 1;
  const isFirstStep = currentStep === 1;
  const isReviewStep = currentStep === totalSteps;
  const [showConsentError, setShowConsentError] = useState(false);

  const handleSubmit = () => {
    if (!referencesConsented) {
      setShowConsentError(true);
      return;
    }
    onSubmit();
  };

  const renderStep = () => {
    if (isReviewStep) {
      return (
        <ReviewStep
          categories={categories}
          answers={answers}
          referencesConsented={referencesConsented}
          showConsentError={showConsentError}
          onReferencesConsentChange={onReferencesConsentChange}
          onEditStep={onEditStep}
        />
      );
    }

    const categoryGroup = categories[currentStep - 1];
    if (!categoryGroup) {
      return null;
    }

    return (
      <QuestionCategoryStep
        stepId={String(currentStep)}
        title={categoryGroup.title}
        description={categoryGroup.description}
        questions={categoryGroup.questions}
        answers={answers}
        prefilledKeys={prefilledKeys}
        onComplete={onStepComplete}
        onChange={onChange}
      />
    );
  };

  return (
    <div className={styles.formContainer}>
      {renderStep()}

      <div className={styles.navigationButtons}>
        <div>
          {!isFirstStep && (
            <Button variant='secondary' onClick={onStepBack} disabled={isSubmitting}>
              Back
            </Button>
          )}
        </div>

        <div className={styles.buttonGroup}>
          <div className={styles.saveIndicator}>
            <SaveStatusMessage status={saveStatus} lastSaved={lastSaved} />
            <Button
              variant='ghost'
              onClick={onSaveDraft}
              disabled={isSubmitting || saveStatus === 'saving'}
              aria-label='Save for later'
            >
              Save for later
            </Button>
          </div>

          {isReviewStep ? (
            <Button
              variant='primary'
              onClick={handleSubmit}
              disabled={isSubmitting}
              // Announced as unavailable but still tappable, so tapping explains what to tick.
              aria-disabled={isSubmitting || !referencesConsented}
              isLoading={isSubmitting}
            >
              Send my application 💌
            </Button>
          ) : (
            <Button variant='primary' type='submit' form={`step-${currentStep}-form`}>
              Continue →
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};
