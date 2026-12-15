import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { z } from 'zod';
import {
  ApiError,
  AuthenticationError,
  ConflictError,
  ValidationError,
} from '@adopt-dont-shop/lib.api';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import { useFeatureGate } from '@adopt-dont-shop/lib.feature-flags';
import {
  Alert,
  Button,
  CheckboxInput,
  Container,
  ErrorState,
  FormField,
  PageHeader,
  Spinner,
  TextArea,
} from '@adopt-dont-shop/lib.components';
import { PET_TYPES, type PetType } from '@adopt-dont-shop/lib.types';
import { BooleanTiles } from '@/components/application/BooleanTiles';
import {
  RECRUITMENT_FORMS_GATE,
  findLiveApplication,
  isRecruitmentKind,
  loginPathFor,
} from '@/components/rescue/recruitment';
import {
  useMyRecruitmentApplications,
  useSubmitRecruitmentApplication,
} from '@/hooks/useRecruitmentApplications';
import type { RecruitmentKind } from '@/services/recruitmentService';
import { useRescue } from './useRescueDetails';
import * as styles from './RecruitmentApplicationPage.css';

const REASON_MAX = 1000;
const EXPERIENCE_MAX = 1000;
const AVAILABILITY_MAX = 500;

const SPECIES_LABEL: Record<PetType, string> = {
  dog: 'Dogs',
  cat: 'Cats',
  rabbit: 'Rabbits',
  bird: 'Birds',
  reptile: 'Reptiles',
  small_mammal: 'Small mammals',
  fish: 'Fish',
  other: 'Other animals',
};

const KIND_COPY: Record<RecruitmentKind, { title: string; reasonLabel: string }> = {
  foster: { title: 'Apply to foster', reasonLabel: 'Why would you like to foster?' },
  volunteer: { title: 'Apply to volunteer', reasonLabel: 'Why would you like to volunteer?' },
};

// Mirrors the rescue service's strict answers schema
// (services/rescue/src/grpc/recruitment-answers.ts), with messages for people.
const answersSchema = z.object({
  reason: z.string().trim().min(1, 'Tell the rescue why you would like to help').max(REASON_MAX),
  experience: z
    .string()
    .trim()
    .min(1, 'Tell the rescue about your experience, even if it is none')
    .max(EXPERIENCE_MAX),
  hasOtherPets: z.boolean({ error: 'Choose yes or no' }),
  hasChildren: z.boolean({ error: 'Choose yes or no' }),
  speciesComfort: z.array(z.enum(PET_TYPES)).min(1, 'Choose at least one kind of animal'),
  availability: z
    .string()
    .trim()
    .min(1, 'Tell the rescue when you are available')
    .max(AVAILABILITY_MAX),
});

type Answers = z.infer<typeof answersSchema>;
type FieldErrors = Partial<Record<keyof Answers, string>>;

type Draft = {
  reason: string;
  experience: string;
  hasOtherPets: boolean | undefined;
  hasChildren: boolean | undefined;
  speciesComfort: PetType[];
  availability: string;
};

const EMPTY_DRAFT: Draft = {
  reason: '',
  experience: '',
  hasOtherPets: undefined,
  hasChildren: undefined,
  speciesComfort: [],
  availability: '',
};

const fieldErrorsFrom = (error: z.ZodError<Answers>): FieldErrors => {
  const { fieldErrors } = z.flattenError(error);
  return {
    reason: fieldErrors.reason?.[0],
    experience: fieldErrors.experience?.[0],
    hasOtherPets: fieldErrors.hasOtherPets?.[0],
    hasChildren: fieldErrors.hasChildren?.[0],
    speciesComfort: fieldErrors.speciesComfort?.[0],
    availability: fieldErrors.availability?.[0],
  };
};

const waitText = (seconds: number | undefined): string => {
  if (seconds === undefined) {
    return 'a while';
  }
  const minutes = Math.ceil(seconds / 60);
  return minutes <= 1 ? 'a minute' : `${minutes} minutes`;
};

type SubmitFailure = { title: string; message: string; signIn?: boolean };

const submitFailureFor = (err: unknown, kind: RecruitmentKind): SubmitFailure => {
  if (err instanceof ApiError && err.status === 429) {
    return {
      title: 'Too many applications',
      message: `You have sent too many applications for now. Please wait ${waitText(err.retryAfterSeconds)} and try again.`,
    };
  }
  if (err instanceof ConflictError) {
    return {
      title: 'Your application was not sent',
      message: `You may already have a ${kind} application with this rescue, or it has stopped taking ${kind} applications.`,
    };
  }
  if (err instanceof ValidationError) {
    return {
      title: 'Your application was not sent',
      message: 'Some of your answers were not accepted. Check them and try again.',
    };
  }
  if (err instanceof AuthenticationError) {
    return {
      title: 'You have been signed out',
      message: 'Sign in again to send your application.',
      signIn: true,
    };
  }
  return {
    title: 'Your application was not sent',
    message: 'Something went wrong. Please try again.',
  };
};

type YesNoFieldProps = {
  id: string;
  legend: string;
  value: boolean | undefined;
  error: string | undefined;
  onChange: (value: boolean | undefined) => void;
};

const YesNoField: React.FC<YesNoFieldProps> = ({ id, legend, value, error, onChange }) => (
  <fieldset
    className={styles.fieldset}
    aria-describedby={error ? `${id}-error` : undefined}
    aria-invalid={error ? true : undefined}
  >
    <legend className={styles.legend}>{legend}</legend>
    <BooleanTiles name={id} value={value} onChange={onChange} hasError={!!error} isRequired />
    {error && (
      <p id={`${id}-error`} className={styles.errorText} role='alert'>
        {error}
      </p>
    )}
  </fieldset>
);

type ApplicationFormProps = {
  rescueId: string;
  kind: RecruitmentKind;
  onSent: () => void;
};

const ApplicationForm: React.FC<ApplicationFormProps> = ({ rescueId, kind, onSent }) => {
  const location = useLocation();
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<FieldErrors>({});
  const submit = useSubmitRecruitmentApplication(rescueId, kind);
  const failure = submit.isError ? submitFailureFor(submit.error, kind) : null;

  const update = <K extends keyof Draft>(field: K, value: Draft[K]) => {
    setDraft(current => ({ ...current, [field]: value }));
    setErrors(current => ({ ...current, [field]: undefined }));
  };

  const toggleSpecies = (species: PetType, checked: boolean) =>
    update(
      'speciesComfort',
      checked
        ? [...draft.speciesComfort, species]
        : draft.speciesComfort.filter(item => item !== species)
    );

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = answersSchema.safeParse(draft);
    if (!parsed.success) {
      setErrors(fieldErrorsFrom(parsed.error));
      return;
    }
    setErrors({});
    submit.mutate(parsed.data, { onSuccess: onSent });
  };

  return (
    <form className={styles.panel} onSubmit={handleSubmit} noValidate>
      <p className={styles.bodyText}>
        All questions are required. Only this rescue&apos;s staff see your answers.
      </p>

      <FormField
        label={KIND_COPY[kind].reasonLabel}
        htmlFor='recruitment-reason'
        required
        error={errors.reason}
      >
        <TextArea
          id='recruitment-reason'
          value={draft.reason}
          onChange={event => update('reason', event.target.value)}
          maxLength={REASON_MAX}
          showCharacterCount
          rows={4}
          fullWidth
        />
      </FormField>

      <FormField
        label='What experience do you have with animals?'
        htmlFor='recruitment-experience'
        required
        error={errors.experience}
      >
        <TextArea
          id='recruitment-experience'
          value={draft.experience}
          onChange={event => update('experience', event.target.value)}
          maxLength={EXPERIENCE_MAX}
          showCharacterCount
          rows={4}
          fullWidth
        />
      </FormField>

      <YesNoField
        id='recruitment-other-pets'
        legend='Do you have other pets at home?'
        value={draft.hasOtherPets}
        error={errors.hasOtherPets}
        onChange={value => update('hasOtherPets', value)}
      />

      <YesNoField
        id='recruitment-children'
        legend='Do children live with you or visit often?'
        value={draft.hasChildren}
        error={errors.hasChildren}
        onChange={value => update('hasChildren', value)}
      />

      <fieldset
        className={styles.fieldset}
        aria-describedby={errors.speciesComfort ? 'recruitment-species-error' : undefined}
      >
        <legend className={styles.legend}>Which animals are you comfortable with?</legend>
        <div className={styles.speciesGrid}>
          {PET_TYPES.map(species => (
            <CheckboxInput
              key={species}
              id={`recruitment-species-${species}`}
              label={SPECIES_LABEL[species]}
              checked={draft.speciesComfort.includes(species)}
              onChange={event => toggleSpecies(species, event.target.checked)}
            />
          ))}
        </div>
        {errors.speciesComfort && (
          <p id='recruitment-species-error' className={styles.errorText} role='alert'>
            {errors.speciesComfort}
          </p>
        )}
      </fieldset>

      <FormField
        label='When are you available?'
        htmlFor='recruitment-availability'
        required
        description='For example: weekday evenings, weekends, or for a few weeks at a time.'
        error={errors.availability}
      >
        <TextArea
          id='recruitment-availability'
          value={draft.availability}
          onChange={event => update('availability', event.target.value)}
          maxLength={AVAILABILITY_MAX}
          showCharacterCount
          rows={3}
          fullWidth
        />
      </FormField>

      {failure && (
        <Alert variant='error' title={failure.title}>
          {failure.message}
          {failure.signIn && (
            <>
              {' '}
              <Link to={loginPathFor(location.pathname)}>Sign in</Link>
            </>
          )}
        </Alert>
      )}

      <Button type='submit' size='lg' isLoading={submit.isPending} className={styles.submit}>
        Send application
      </Button>
    </form>
  );
};

type NoticeProps = { id: string; title: string; children: React.ReactNode; focus?: boolean };

const Notice: React.FC<NoticeProps> = ({ id, title, children, focus = false }) => {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) {
      headingRef.current?.focus();
    }
  }, [focus]);
  return (
    <section className={styles.panel} aria-labelledby={id}>
      <h2
        id={id}
        ref={headingRef}
        tabIndex={focus ? -1 : undefined}
        className={styles.sectionTitle}
      >
        {title}
      </h2>
      {children}
    </section>
  );
};

type ApplicationContentProps = { rescueId: string; kind: RecruitmentKind };

const ApplicationContent: React.FC<ApplicationContentProps> = ({ rescueId, kind }) => {
  const [sent, setSent] = useState(false);
  const rescueQuery = useRescue(rescueId);
  const mineQuery = useMyRecruitmentApplications(rescueId, !sent);
  const rescuePath = `/rescues/${encodeURIComponent(rescueId)}`;
  const backLink = (
    <Link to={rescuePath} className={styles.backLink}>
      Back to {rescueQuery.data?.name ?? 'the rescue'}
    </Link>
  );

  if (sent) {
    return (
      <Notice id='recruitment-sent-heading' title='Thank you, your application has been sent' focus>
        <p className={styles.bodyText}>
          {rescueQuery.data?.name ?? 'The rescue'} will read it and get in touch with you.
        </p>
        {backLink}
      </Notice>
    );
  }
  if (rescueQuery.isLoading || mineQuery.isLoading) {
    return (
      <div className={styles.spinnerWrapper}>
        <Spinner size='lg' label='Loading the application' />
      </div>
    );
  }
  if (rescueQuery.isError || mineQuery.isError || !rescueQuery.data) {
    return (
      <ErrorState
        message='We couldn’t load this application. Please try again.'
        onRetry={() => {
          void rescueQuery.refetch();
          void mineQuery.refetch();
        }}
      />
    );
  }

  const rescue = rescueQuery.data;
  const accepting =
    kind === 'foster' ? rescue.acceptsFosterApplications : rescue.acceptsVolunteerApplications;
  if (findLiveApplication(mineQuery.data, kind)) {
    return (
      <Notice id='recruitment-already-heading' title='You have already applied'>
        <p className={styles.bodyText}>
          You already have a {kind} application with {rescue.name}. They will be in touch.
        </p>
        {backLink}
      </Notice>
    );
  }
  if (!accepting) {
    return (
      <Notice id='recruitment-closed-heading' title={`Not taking ${kind} applications`}>
        <p className={styles.bodyText}>
          {rescue.name} is not taking {kind} applications at the moment.
        </p>
        {backLink}
      </Notice>
    );
  }
  return (
    <>
      <p className={styles.bodyText}>You are applying to {rescue.name}.</p>
      <ApplicationForm rescueId={rescueId} kind={kind} onSent={() => setSent(true)} />
    </>
  );
};

/**
 * The foster or volunteer application for one rescue (#1921), at
 * /rescues/:id/apply/:kind. An account is required: signed-out visitors are
 * sent to sign in and brought back here.
 */
export const RecruitmentApplicationPage: React.FC = () => {
  const { id: rescueId = '', kind } = useParams<{ id: string; kind: string }>();
  const location = useLocation();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { value: enabled } = useFeatureGate(RECRUITMENT_FORMS_GATE);
  const rescuePath = `/rescues/${encodeURIComponent(rescueId)}`;

  if (!enabled || !isRecruitmentKind(kind)) {
    return <Navigate to={rescuePath} replace />;
  }
  if (authLoading) {
    return (
      <div className={styles.spinnerWrapper}>
        <Spinner size='lg' label='Loading' />
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to={loginPathFor(location.pathname)} replace />;
  }

  return (
    <Container size='sm' className={styles.pageContainer}>
      <PageHeader className={styles.header} title={KIND_COPY[kind].title} />
      <ApplicationContent rescueId={rescueId} kind={kind} />
    </Container>
  );
};
