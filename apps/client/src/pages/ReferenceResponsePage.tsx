import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { ApiError, ValidationError } from '@adopt-dont-shop/lib.api';
import {
  Alert,
  Button,
  Container,
  FormField,
  Input,
  Spinner,
  TextArea,
} from '@adopt-dont-shop/lib.components';
import { formatDisplayDate } from '@adopt-dont-shop/lib.utils';
import {
  MAX_REFERENCE_CONCERNS_LENGTH,
  MAX_REFERENCE_RELATIONSHIP_LENGTH,
  REFERENCE_RESPONSE_MAX_KNOWN_MONTHS,
  ReferenceResponseSchema,
  type ReferenceResponse,
} from '@adopt-dont-shop/lib.validation';
import { BooleanTiles } from '@/components/application/BooleanTiles';
import { OptionTiles } from '@/components/application/OptionTiles';
import { useReferenceRequest, useSubmitReferenceResponse } from '@/hooks/useReferenceResponse';
import {
  isConnectionFailure,
  referenceLinkProblem,
  type ReferenceLinkProblem,
} from '@/services/referenceResponseService';
import * as recruitment from './RecruitmentApplicationPage.css';
import * as styles from './ReferenceResponsePage.css';

// In rating order: the first is 1, the last 5.
const RATINGS = ['1 – Not suitable', '2', '3', '4', '5 – Highly suitable'] as const;

type Draft = {
  years: string;
  months: string;
  relationship: string;
  rating: string | undefined;
  concerns: string;
  consentToContact: boolean | undefined;
};

const EMPTY_DRAFT: Draft = {
  years: '',
  months: '',
  relationship: '',
  rating: undefined,
  concerns: '',
  consentToContact: undefined,
};

type FieldErrors = Partial<Record<keyof ReferenceResponse, string>>;

// The first control of each question, in the order they are shown.
const FIRST_CONTROL: ReadonlyArray<readonly [keyof ReferenceResponse, string]> = [
  ['knownForMonths', 'years'],
  ['relationship', 'relationship'],
  ['suitabilityRating', 'rating'],
  ['concerns', 'concerns'],
  ['consentToContact', 'consent'],
];

const wholeNumber = (text: string): number => {
  const trimmed = text.trim();
  return /^\d*$/.test(trimmed) ? Number(trimmed) : NaN;
};

const knownForError = ({ years, months }: Draft): string => {
  if (!years.trim() && !months.trim()) {
    return 'Enter how long you have known them, in years, months or both';
  }
  return Number.isNaN(wholeNumber(years) + wholeNumber(months))
    ? 'Use whole numbers, such as 2 years and 6 months'
    : `Enter ${REFERENCE_RESPONSE_MAX_KNOWN_MONTHS / 12} years or less`;
};

const knownForMonths = ({ years, months }: Draft): number | undefined =>
  years.trim() || months.trim() ? wholeNumber(years) * 12 + wholeNumber(months) : undefined;

const parseDraft = (draft: Draft) =>
  ReferenceResponseSchema.safeParse({
    knownForMonths: knownForMonths(draft),
    relationship: draft.relationship,
    suitabilityRating: RATINGS.findIndex(rating => rating === draft.rating) + 1,
    concerns: draft.concerns,
    consentToContact: draft.consentToContact,
  });

const errorsFor = (draft: Draft, invalid: ReadonlySet<PropertyKey>): FieldErrors => ({
  ...(invalid.has('knownForMonths') && { knownForMonths: knownForError(draft) }),
  ...(invalid.has('relationship') && { relationship: 'Enter how you know them' }),
  ...(invalid.has('suitabilityRating') && { suitabilityRating: 'Choose a rating from 1 to 5' }),
  ...(invalid.has('concerns') && {
    concerns: `Use ${MAX_REFERENCE_CONCERNS_LENGTH} characters or fewer`,
  }),
  ...(invalid.has('consentToContact') && { consentToContact: 'Choose yes or no' }),
});

const focusControl = (form: HTMLFormElement, name: string): void => {
  const control = form.elements.namedItem(name);
  const target = control instanceof RadioNodeList ? control[0] : control;
  if (target instanceof HTMLElement) {
    target.focus();
  }
};

const failureMessage = (error: unknown): string => {
  if (isConnectionFailure(error)) {
    return 'We could not reach Adopt Don’t Shop. Check your connection and try again.';
  }
  if (error instanceof ApiError && error.status === 429) {
    const minutes = error.retryAfterSeconds && Math.ceil(error.retryAfterSeconds / 60);
    const wait = minutes ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}` : 'a few minutes';
    return `There have been too many tries. Wait ${wait} and try again.`;
  }
  if (error instanceof ValidationError) {
    return 'Some of your answers were not accepted. Check them and try again.';
  }
  return 'Something went wrong. Please try again.';
};

type ScreenProps = { title: string; focused: boolean; children: React.ReactNode };

// Its heading takes focus when it replaces what the referee was using, so keyboard and screen
// reader users land on what changed.
const Screen: React.FC<ScreenProps> = ({ title, focused, children }) => {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focused) {
      headingRef.current?.focus();
    }
  }, [focused]);
  return (
    <Container size='sm' className={styles.screen}>
      <h1 ref={headingRef} tabIndex={-1} className={styles.title}>
        {title}
      </h1>
      {children}
    </Container>
  );
};

const LINK_PROBLEMS: Record<ReferenceLinkProblem, { title: string; lines: readonly string[] }> = {
  expired: {
    title: 'This link has expired',
    lines: [
      'Links to give a reference only work for a limited time.',
      'If you still want to give a reference, contact the rescue named in your email and ask for a new link.',
    ],
  },
  used: {
    title: 'This reference has already been answered',
    lines: [
      'Each request can be answered once, and the rescue has the answers. If you sent them, there is nothing more to do.',
      'If you did not, contact the rescue named in your email.',
    ],
  },
  invalid: {
    title: 'This link does not work',
    lines: [
      'Part of the link may be missing, a newer email may have replaced it, or the rescue may no longer need a reference.',
      'Try opening the link from the latest email again. If it still does not work, contact the rescue named in that email.',
    ],
  },
};

type LinkProblemProps = {
  problem: ReferenceLinkProblem;
  focused: boolean;
  /** The link stopped working between opening the form and sending it. */
  whileSending?: boolean;
};

const LinkProblem: React.FC<LinkProblemProps> = ({ problem, focused, whileSending = false }) => (
  <Screen title={LINK_PROBLEMS[problem].title} focused={focused}>
    {whileSending && problem !== 'used' && (
      <p className={styles.text}>Your answers were not sent.</p>
    )}
    {LINK_PROBLEMS[problem].lines.map(line => (
      <p key={line} className={styles.text}>
        {line}
      </p>
    ))}
  </Screen>
);

const PrivacyNotice: React.FC = () => (
  <section className={styles.notice} aria-labelledby='reference-privacy'>
    <h2 id='reference-privacy' className={styles.noticeTitle}>
      Who sees your answers
    </h2>
    <p className={styles.text}>
      Your answers go to the rescue handling the application, to help it decide. Adopt Don’t Shop
      stores them for the rescue.
    </p>
    <p className={styles.text}>
      They are kept only for as long as the application is kept, and deleted with it.
    </p>
    <p className={styles.text}>
      <a className={styles.link} href='/privacy' target='_blank' rel='noreferrer'>
        Privacy policy (opens in a new tab)
      </a>
    </p>
  </section>
);

type ChoiceProps = { id: string; legend: string; error?: string; children: React.ReactNode };

const Choice: React.FC<ChoiceProps> = ({ id, legend, error, children }) => (
  <fieldset className={recruitment.fieldset} aria-describedby={error ? `${id}-error` : undefined}>
    <legend className={recruitment.legend}>{legend}</legend>
    {children}
    {error && (
      <p id={`${id}-error`} className={recruitment.errorText} role='alert'>
        {error}
      </p>
    )}
  </fieldset>
);

type ReferenceFormProps = {
  sending: boolean;
  error: unknown;
  onSend: (answers: ReferenceResponse) => void;
};

const ReferenceForm: React.FC<ReferenceFormProps> = ({ sending, error, onSend }) => {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<FieldErrors>({});
  const sendRef = useRef<HTMLButtonElement>(null);

  // The button is disabled while sending, which drops focus. Give it back next to the message.
  useEffect(() => {
    if (error) {
      sendRef.current?.focus();
    }
  }, [error]);

  const update = (field: keyof ReferenceResponse, change: Partial<Draft>) => {
    setDraft(current => ({ ...current, ...change }));
    setErrors(current => ({ ...current, [field]: undefined }));
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = parseDraft(draft);
    if (parsed.success) {
      setErrors({});
      onSend(parsed.data);
      return;
    }
    const invalid = new Set(parsed.error.issues.map(issue => issue.path[0]));
    setErrors(errorsFor(draft, invalid));
    const first = FIRST_CONTROL.find(([field]) => invalid.has(field));
    if (first) {
      focusControl(event.currentTarget, first[1]);
    }
  };

  const durationProps = {
    inputMode: 'numeric',
    autoComplete: 'off',
    maxLength: 4,
    variant: errors.knownForMonths ? 'error' : 'default',
    'aria-invalid': errors.knownForMonths ? true : undefined,
    'aria-describedby': errors.knownForMonths
      ? 'reference-known-for-hint reference-known-for-error'
      : 'reference-known-for-hint',
  } as const;

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate>
      <Choice
        id='reference-known-for'
        legend='How long have you known them?'
        error={errors.knownForMonths}
      >
        <p id='reference-known-for-hint' className={styles.hint}>
          For less than a month, enter 0.
        </p>
        <div className={styles.duration}>
          <FormField label='Years' htmlFor='reference-years'>
            <Input
              id='reference-years'
              name='years'
              value={draft.years}
              onChange={event => update('knownForMonths', { years: event.target.value })}
              {...durationProps}
            />
          </FormField>
          <FormField label='Months' htmlFor='reference-months'>
            <Input
              id='reference-months'
              name='months'
              value={draft.months}
              onChange={event => update('knownForMonths', { months: event.target.value })}
              {...durationProps}
            />
          </FormField>
        </div>
      </Choice>

      <FormField
        label='How do you know them?'
        htmlFor='reference-relationship'
        description='For example: friend, neighbour, colleague or vet.'
        error={errors.relationship}
      >
        <Input
          id='reference-relationship'
          name='relationship'
          value={draft.relationship}
          onChange={event => update('relationship', { relationship: event.target.value })}
          maxLength={MAX_REFERENCE_RELATIONSHIP_LENGTH}
          autoComplete='off'
          variant={errors.relationship ? 'error' : 'default'}
          aria-required
        />
      </FormField>

      <Choice
        id='reference-rating'
        legend='How suitable do you think they are to adopt a pet?'
        error={errors.suitabilityRating}
      >
        <OptionTiles
          name='rating'
          options={RATINGS}
          value={draft.rating}
          onChange={rating => update('suitabilityRating', { rating })}
          hasError={Boolean(errors.suitabilityRating)}
          ariaLabel='Rating from 1 to 5'
          isRequired
          compact
        />
      </Choice>

      <FormField
        label='Do you have any concerns? (optional)'
        htmlFor='reference-concerns'
        error={errors.concerns}
      >
        <TextArea
          id='reference-concerns'
          name='concerns'
          value={draft.concerns}
          onChange={event => update('concerns', { concerns: event.target.value })}
          maxLength={MAX_REFERENCE_CONCERNS_LENGTH}
          showCharacterCount
          rows={4}
          fullWidth
        />
      </FormField>

      <Choice
        id='reference-consent'
        legend='Can the rescue contact you about your answers?'
        error={errors.consentToContact}
      >
        <BooleanTiles
          name='consent'
          value={draft.consentToContact}
          onChange={consentToContact => update('consentToContact', { consentToContact })}
          hasError={Boolean(errors.consentToContact)}
          ariaLabel='Yes or no'
          isRequired
        />
      </Choice>

      {Boolean(error) && (
        <Alert variant='error' title='Your answers were not sent'>
          {failureMessage(error)} Your answers are still on this page.
        </Alert>
      )}

      <Button ref={sendRef} type='submit' size='lg' isLoading={sending}>
        Send my answers
      </Button>
    </form>
  );
};

const ReferenceRequest: React.FC<{ token: string }> = ({ token }) => {
  const request = useReferenceRequest(token);
  const submit = useSubmitReferenceResponse(token);
  const [retried, setRetried] = useState(false);

  if (request.isPending) {
    return <Spinner size='lg' label='Opening your link' />;
  }

  if (submit.isSuccess) {
    return (
      <Screen key='sent' title='Thank you for your reference' focused>
        <p className={styles.text}>
          Your answers have been sent to the rescue. There is nothing more to do, and you can close
          this page.
        </p>
      </Screen>
    );
  }

  const problemOnSend = referenceLinkProblem(submit.error);
  if (problemOnSend) {
    return <LinkProblem key='refused' problem={problemOnSend} focused whileSending />;
  }

  if (request.isError) {
    // The gateway rejects a token too long to be one with a 400.
    const problem =
      request.error instanceof ValidationError ? 'invalid' : referenceLinkProblem(request.error);
    if (problem) {
      return <LinkProblem key='problem' problem={problem} focused={retried} />;
    }
    return (
      <Screen key='failed' title='We could not open this link' focused={retried}>
        <p className={styles.text}>{failureMessage(request.error)}</p>
        <Button
          className={styles.retry}
          onClick={() => {
            setRetried(true);
            void request.refetch();
          }}
        >
          Try again
        </Button>
      </Screen>
    );
  }

  return (
    <Screen key='form' title='Give a reference' focused={retried}>
      <p className={styles.text}>
        Someone applying to adopt a pet named you as a reference. The email you were sent says who
        they are. Please answer {FIRST_CONTROL.length} short questions about them. You do not need
        an account.
      </p>
      <p className={styles.text}>
        You can answer once, until{' '}
        {formatDisplayDate(request.data.expiresAt, { includeTime: true })}.
      </p>
      <PrivacyNotice />
      <ReferenceForm sending={submit.isPending} error={submit.error} onSend={submit.mutate} />
    </Screen>
  );
};

/**
 * Where a referee answers a reference request (#1941), at /reference-response/:token, the link
 * services/applications emails them. They have no account: the token is their only credential, so
 * keep it out of logs, analytics and storage.
 */
export const ReferenceResponsePage: React.FC = () => {
  const { token = '' } = useParams<{ token: string }>();
  return <ReferenceRequest key={token} token={token} />;
};
