import React, { useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { z } from 'zod';
import { ApiError, AuthenticationError, ValidationError } from '@adopt-dont-shop/lib.api';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import { useFeatureGate } from '@adopt-dont-shop/lib.feature-flags';
import {
  Alert,
  Button,
  CheckboxInput,
  Container,
  ErrorState,
  FormField,
  Input,
  PageHeader,
  Spinner,
  TextArea,
} from '@adopt-dont-shop/lib.components';
import { PET_SIZES, PET_TYPES, type PetSize, type PetType } from '@adopt-dont-shop/lib.types';
import { RECRUITMENT_FORMS_GATE, loginPathFor } from '@/components/rescue/recruitment';
import { useMyFosterProfile, useUpdateMyFosterProfile } from '@/hooks/useFosterProfile';
import type { FosterAvailability, FosterProfile } from '@/services/fosterProfileService';
import { useRescue } from './useRescueDetails';
import * as styles from './RecruitmentApplicationPage.css';

const MAX_CAPACITY = 100;
const NOTES_MAX = 500;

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

const SIZE_LABEL: Record<PetSize, string> = {
  extra_small: 'Extra small',
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
  extra_large: 'Extra large',
};

// Mirrors the rescue service's checks in UpdateMyFosterProfile
// (services/rescue/src/grpc/foster-profile-handlers.ts), with messages for people.
const availabilitySchema = z
  .object({
    paused: z.boolean(),
    capacity: z
      .string()
      .regex(/^\d+$/, `Enter a whole number from 0 to ${MAX_CAPACITY}`)
      .transform(Number)
      .refine(value => value <= MAX_CAPACITY, `Enter a whole number from 0 to ${MAX_CAPACITY}`),
    species: z.array(z.enum(PET_TYPES)),
    sizes: z.array(z.enum(PET_SIZES)),
    availableFrom: z.string(),
    availableUntil: z.string(),
    notes: z.string().trim().max(NOTES_MAX, `Keep this to ${NOTES_MAX} characters`),
    contactable: z.boolean(),
  })
  .refine(
    value =>
      !value.availableFrom || !value.availableUntil || value.availableUntil >= value.availableFrom,
    { path: ['availableUntil'], message: 'The end date cannot be before the start date' }
  )
  .transform((value): FosterAvailability => ({
    status: value.paused ? 'paused' : 'available',
    capacity: value.capacity,
    species: value.species,
    sizes: value.sizes,
    availableFrom: value.availableFrom || undefined,
    availableUntil: value.availableUntil || undefined,
    notes: value.notes || undefined,
    contactable: value.contactable,
  }));

type Draft = z.input<typeof availabilitySchema>;
type FieldErrors = Partial<Record<'capacity' | 'availableUntil' | 'notes', string>>;

const draftFrom = (profile: FosterProfile): Draft => ({
  paused: profile.status === 'paused',
  capacity: String(profile.capacity),
  species: profile.species,
  sizes: profile.sizes,
  availableFrom: profile.availableFrom ?? '',
  availableUntil: profile.availableUntil ?? '',
  notes: profile.notes ?? '',
  contactable: profile.contactable,
});

type SaveFailure = { message: string; signIn?: boolean };

const saveFailureFor = (err: unknown): SaveFailure => {
  if (err instanceof ApiError && err.status === 429) {
    return { message: 'You have made too many changes for now. Please wait a minute.' };
  }
  if (err instanceof ValidationError) {
    return { message: 'Some of your answers were not accepted. Check them and try again.' };
  }
  if (err instanceof AuthenticationError) {
    return { message: 'You have been signed out. Sign in again to save.', signIn: true };
  }
  return { message: 'Something went wrong. Please try again.' };
};

const toggle = <T,>(items: ReadonlyArray<T>, item: T, checked: boolean): T[] =>
  checked ? [...items, item] : items.filter(existing => existing !== item);

type AvailabilityFormProps = { rescueId: string; profile: FosterProfile };

const AvailabilityForm: React.FC<AvailabilityFormProps> = ({ rescueId, profile }) => {
  const location = useLocation();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(profile));
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useUpdateMyFosterProfile(rescueId);
  const failure = save.isError ? saveFailureFor(save.error) : null;

  const update = <K extends keyof Draft>(field: K, value: Draft[K]) => {
    setDraft(current => ({ ...current, [field]: value }));
    setErrors(current => ({ ...current, [field]: undefined }));
    save.reset();
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = availabilitySchema.safeParse(draft);
    if (!parsed.success) {
      const { fieldErrors } = z.flattenError(parsed.error);
      setErrors({
        capacity: fieldErrors.capacity?.[0],
        availableUntil: fieldErrors.availableUntil?.[0],
        notes: fieldErrors.notes?.[0],
      });
      return;
    }
    setErrors({});
    save.mutate(parsed.data);
  };

  return (
    <form className={styles.panel} onSubmit={handleSubmit} noValidate>
      <CheckboxInput
        id='foster-paused'
        label='Pause my availability'
        description='While you are paused, the rescue will not ask you to take an animal.'
        checked={draft.paused}
        onChange={event => update('paused', event.target.checked)}
      />

      <Input
        id='foster-capacity'
        type='number'
        inputMode='numeric'
        min={0}
        max={MAX_CAPACITY}
        label='How many animals can you take at once?'
        value={draft.capacity}
        error={errors.capacity}
        onChange={event => update('capacity', event.target.value)}
      />

      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Which animals can you take?</legend>
        <div className={styles.speciesGrid}>
          {PET_TYPES.map(species => (
            <CheckboxInput
              key={species}
              id={`foster-species-${species}`}
              label={SPECIES_LABEL[species]}
              checked={draft.species.includes(species)}
              onChange={event =>
                update('species', toggle(draft.species, species, event.target.checked))
              }
            />
          ))}
        </div>
      </fieldset>

      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Which sizes can you take?</legend>
        <div className={styles.speciesGrid}>
          {PET_SIZES.map(size => (
            <CheckboxInput
              key={size}
              id={`foster-size-${size}`}
              label={SIZE_LABEL[size]}
              checked={draft.sizes.includes(size)}
              onChange={event => update('sizes', toggle(draft.sizes, size, event.target.checked))}
            />
          ))}
        </div>
      </fieldset>

      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>When can you foster?</legend>
        <p className={styles.bodyText}>Leave a date empty if there is no limit on that side.</p>
        <div className={styles.speciesGrid}>
          <Input
            id='foster-available-from'
            type='date'
            label='Available from'
            value={draft.availableFrom}
            onChange={event => update('availableFrom', event.target.value)}
          />
          <Input
            id='foster-available-until'
            type='date'
            label='Available until'
            value={draft.availableUntil}
            error={errors.availableUntil}
            onChange={event => update('availableUntil', event.target.value)}
          />
        </div>
      </fieldset>

      <FormField
        label='Anything else the rescue should know?'
        htmlFor='foster-notes'
        description='For example: no stairs, or only animals that are house trained.'
        error={errors.notes}
      >
        <TextArea
          id='foster-notes'
          value={draft.notes}
          onChange={event => update('notes', event.target.value)}
          maxLength={NOTES_MAX}
          showCharacterCount
          rows={3}
          fullWidth
        />
      </FormField>

      <CheckboxInput
        id='foster-contactable'
        label='The rescue can contact me about animals that need a foster'
        checked={draft.contactable}
        onChange={event => update('contactable', event.target.checked)}
      />

      <div aria-live='polite'>
        {save.isSuccess && (
          <Alert variant='success' title='Your availability has been saved'>
            {save.data.status === 'paused'
              ? 'You are paused. The rescue will not ask you to take an animal.'
              : 'The rescue can now ask you when an animal that fits needs a foster.'}
          </Alert>
        )}
      </div>

      {failure && (
        <Alert variant='error' title='Your availability was not saved'>
          {failure.message}
          {failure.signIn && (
            <>
              {' '}
              <Link to={loginPathFor(location.pathname)}>Sign in</Link>
            </>
          )}
        </Alert>
      )}

      <Button type='submit' size='lg' isLoading={save.isPending} className={styles.submit}>
        Save availability
      </Button>
    </form>
  );
};

const AvailabilityContent: React.FC<{ rescueId: string }> = ({ rescueId }) => {
  const rescueQuery = useRescue(rescueId);
  const profileQuery = useMyFosterProfile(rescueId);
  const rescueName = rescueQuery.data?.name ?? 'this rescue';
  const backLink = (
    <Link to={`/rescues/${encodeURIComponent(rescueId)}`} className={styles.backLink}>
      Back to {rescueQuery.data?.name ?? 'the rescue'}
    </Link>
  );

  if (rescueQuery.isLoading || profileQuery.isLoading) {
    return (
      <div className={styles.spinnerWrapper}>
        <Spinner size='lg' label='Loading your availability' />
      </div>
    );
  }
  if (rescueQuery.isError || profileQuery.isError) {
    return (
      <ErrorState
        message='We couldn’t load your availability. Please try again.'
        onRetry={() => {
          void rescueQuery.refetch();
          void profileQuery.refetch();
        }}
      />
    );
  }
  if (!profileQuery.data) {
    return (
      <section className={styles.panel} aria-labelledby='foster-none-heading'>
        <h2 id='foster-none-heading' className={styles.sectionTitle}>
          You are not a foster with {rescueName}
        </h2>
        <p className={styles.bodyText}>
          You can set your availability here once {rescueName} has approved your foster application.
        </p>
        {backLink}
      </section>
    );
  }

  const profile = profileQuery.data;
  return (
    <>
      <p className={styles.bodyText}>
        {profile.status === 'paused'
          ? `You are paused, so ${rescueName} will not ask you to take an animal.`
          : `${rescueName} can ask you when an animal that fits needs a foster.`}
      </p>
      <AvailabilityForm rescueId={rescueId} profile={profile} />
      {backLink}
    </>
  );
};

/**
 * "My foster availability" at one rescue (#1924), at
 * /rescues/:id/foster/availability. Only an approved foster has a profile to
 * edit; anyone else is told so. Signed-out visitors sign in and come back.
 */
export const FosterAvailabilityPage: React.FC = () => {
  const { id: rescueId = '' } = useParams<{ id: string }>();
  const location = useLocation();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { value: enabled } = useFeatureGate(RECRUITMENT_FORMS_GATE);

  if (!enabled) {
    return <Navigate to={`/rescues/${encodeURIComponent(rescueId)}`} replace />;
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
      <PageHeader className={styles.header} title='My foster availability' />
      <AvailabilityContent rescueId={rescueId} />
    </Container>
  );
};
