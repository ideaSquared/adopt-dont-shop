import { useAuth } from '@adopt-dont-shop/lib.auth';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Spinner,
  Stepper,
  type StepperStep,
} from '@adopt-dont-shop/lib.components';
import type { AdopterLifestyle, AdopterMatchProfile } from '@adopt-dont-shop/lib.matching';
import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router';
import { matchingService } from '@/services';
import { MATCH_PROFILE_QUERY_KEY } from '@/hooks/useMatchPreferences';
import * as styles from './OnboardingWizardPage.css';

/**
 * ADS-635: Unified onboarding wizard — consolidates the old OnboardingQuizPage
 * and MatchOnboardingPage into a single multi-step flow.
 *
 * Steps:
 *   1. Home & Lifestyle (skippable with warning)
 *   2. Pet Preferences
 *   3. Discovery Settings
 *   4. Review & Submit
 *
 * Submits everything to PUT /api/v1/match/profile.
 */

type FormState = {
  // Step 1: Home & Lifestyle
  housing_type: string;
  has_children: string;
  has_other_pets: string;
  allergies: string;
  activity_level: string;
  hours_alone_daily: number;
  yard: boolean;
  // Step 2: Pet Preferences
  preferred_types: string[];
  preferred_sizes: string[];
  preferred_age_groups: string[];
  preferred_energy: string[];
  open_to_special_needs: boolean;
  // Step 3: Discovery Settings
  max_distance_km: number | '';
  notify_new_matches: boolean;
};

type Option = { value: string; label: string; icon: string };

const HOUSING_OPTIONS: Option[] = [
  { value: 'apartment', label: 'Apartment / flat', icon: '🏢' },
  { value: 'house', label: 'House', icon: '🏡' },
  { value: 'other', label: 'Other', icon: '✨' },
];

const CHILDREN_OPTIONS: Option[] = [
  { value: 'none', label: 'No children', icon: '🧑' },
  { value: 'young', label: 'Young children (under 10)', icon: '🧸' },
  { value: 'older', label: 'Older children (10+)', icon: '🎒' },
];

const OTHER_PETS_OPTIONS: Option[] = [
  { value: 'none', label: 'No other pets', icon: '🙌' },
  { value: 'dogs', label: 'Dog(s)', icon: '🐕' },
  { value: 'cats', label: 'Cat(s)', icon: '🐈' },
  { value: 'mixed', label: 'A mix', icon: '🐾' },
];

const ALLERGIES_OPTIONS: Option[] = [
  { value: 'none', label: 'No allergies', icon: '👍' },
  { value: 'dogs', label: 'Dogs', icon: '🐕' },
  { value: 'cats', label: 'Cats', icon: '🐈' },
  { value: 'multiple', label: 'Multiple', icon: '🤧' },
];

const ACTIVITY_OPTIONS: Option[] = [
  { value: 'low', label: 'Pretty relaxed', icon: '🛋️' },
  { value: 'medium', label: 'Moderately active', icon: '🚶' },
  { value: 'high', label: 'Very active', icon: '🏃' },
];

const TYPES: Option[] = [
  { value: 'dog', label: 'Dog', icon: '🐕' },
  { value: 'cat', label: 'Cat', icon: '🐈' },
  { value: 'rabbit', label: 'Rabbit', icon: '🐇' },
  { value: 'bird', label: 'Bird', icon: '🦜' },
  { value: 'small_mammal', label: 'Small mammal', icon: '🐹' },
];

const SIZES: Option[] = [
  { value: 'extra_small', label: 'Extra small', icon: '🐭' },
  { value: 'small', label: 'Small', icon: '🐰' },
  { value: 'medium', label: 'Medium', icon: '🐕' },
  { value: 'large', label: 'Large', icon: '🐩' },
  { value: 'extra_large', label: 'Extra large', icon: '🦮' },
];

const AGES: Option[] = [
  { value: 'baby', label: 'Baby', icon: '🍼' },
  { value: 'young', label: 'Young', icon: '🌱' },
  { value: 'adult', label: 'Adult', icon: '🌳' },
  { value: 'senior', label: 'Senior', icon: '🧓' },
];

const ENERGY: Option[] = [
  { value: 'low', label: 'Low', icon: '😴' },
  { value: 'medium', label: 'Medium', icon: '🚶' },
  { value: 'high', label: 'High', icon: '🏃' },
  { value: 'very_high', label: 'Very high', icon: '⚡' },
];

// ADS-C1: the shared Stepper drives the progress UI (unified with the
// application flow). Step titles live here so the header and the Stepper
// stay in sync.
const WIZARD_STEPS: StepperStep[] = [
  { id: 'lifestyle', title: 'Home & Lifestyle' },
  { id: 'preferences', title: 'Pet Preferences' },
  { id: 'discovery', title: 'Discovery Settings' },
  { id: 'review', title: 'Review & Submit' },
];

const TOTAL_STEPS = WIZARD_STEPS.length;

const toggle = (arr: string[], v: string): string[] =>
  arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v];

type ChipGroupProps = {
  name: string;
  options: Option[];
  selected: string[];
  onToggle: (value: string) => void;
};

const ChipGroup: React.FC<ChipGroupProps> = ({ name, options, selected, onToggle }) => (
  <div className={styles.chipGroup} role='group' aria-label={name}>
    {options.map(opt => {
      const isSelected = selected.includes(opt.value);
      return (
        <label
          key={opt.value}
          className={`${styles.chip} ${isSelected ? styles.chipSelected : ''}`}
        >
          <input
            type='checkbox'
            className={styles.srInput}
            checked={isSelected}
            onChange={() => onToggle(opt.value)}
          />
          <span className={styles.chipIcon} aria-hidden='true'>
            {opt.icon}
          </span>
          {opt.label}
        </label>
      );
    })}
  </div>
);

type RadioGroupProps = {
  name: string;
  options: Option[];
  selected: string;
  onChange: (value: string) => void;
};

const RadioGroup: React.FC<RadioGroupProps> = ({ name, options, selected, onChange }) => (
  <div className={styles.chipGroup} role='radiogroup' aria-label={name}>
    {options.map(opt => {
      const isSelected = selected === opt.value;
      return (
        <label
          key={opt.value}
          className={`${styles.chip} ${isSelected ? styles.chipSelected : ''}`}
        >
          <input
            type='radio'
            className={styles.srInput}
            name={name}
            value={opt.value}
            checked={isSelected}
            onChange={() => onChange(opt.value)}
          />
          <span className={styles.chipIcon} aria-hidden='true'>
            {opt.icon}
          </span>
          {opt.label}
        </label>
      );
    })}
  </div>
);

type TileProps = {
  icon: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
};

const Tile: React.FC<TileProps> = ({ icon, label, checked, onChange }) => (
  <label className={`${styles.tile} ${checked ? styles.tileSelected : ''}`}>
    <input
      type='checkbox'
      className={styles.srInput}
      checked={checked}
      onChange={e => onChange(e.target.checked)}
    />
    <span className={styles.tileIcon} aria-hidden='true'>
      {icon}
    </span>
    {label}
  </label>
);

// The API stores kilometres; people see miles (as on pet cards). Display-only conversion.
const KM_PER_MILE = 1.60934;
const kmToMiles = (km: number): number => Math.round(km / KM_PER_MILE);
const milesToKm = (miles: number): number => Math.round(miles * KM_PER_MILE);

const formatDistance = (v: number | '') => (v === '' ? 'Any' : `${kmToMiles(v)} miles`);

const labelFor = (
  value: string,
  options: ReadonlyArray<{ value: string; label: string }>
): string => options.find(o => o.value === value)?.label ?? value;

const listLabels = (values: string[], options: Option[]): string =>
  values.length === 0
    ? 'Not set'
    : values.map(v => options.find(o => o.value === v)?.label ?? v).join(', ');

const EMPTY_FORM: FormState = {
  housing_type: '',
  has_children: '',
  has_other_pets: '',
  allergies: '',
  activity_level: '',
  hours_alone_daily: 0,
  yard: false,
  preferred_types: [],
  preferred_sizes: [],
  preferred_age_groups: [],
  preferred_energy: [],
  open_to_special_needs: false,
  max_distance_km: '',
  notify_new_matches: false,
};

// ADS-688: prefer the granular `*_type` field the wizard now persists.
// Fall back to the boolean for profiles created before that field
// existed (true → first non-"none" choice; false → "none").
const formFromProfile = (p: Partial<AdopterMatchProfile> | null | undefined): FormState => {
  if (!p) {
    return EMPTY_FORM;
  }
  const restoredChildren =
    p.lifestyle?.children_type ?? (p.lifestyle?.has_children ? 'young' : 'none');
  const restoredOtherPets =
    p.lifestyle?.other_pets_type ?? (p.lifestyle?.has_other_pets ? 'dogs' : 'none');
  return {
    ...EMPTY_FORM,
    preferred_types: p.preferred_types ?? [],
    preferred_sizes: p.preferred_sizes ?? [],
    preferred_age_groups: p.preferred_age_groups ?? [],
    preferred_energy: p.preferred_energy ?? [],
    housing_type: p.lifestyle?.housing_type ?? '',
    has_children: restoredChildren,
    has_other_pets: restoredOtherPets,
    activity_level: p.lifestyle?.activity_level ?? '',
    hours_alone_daily: p.lifestyle?.hours_alone_daily ?? 0,
    yard: p.lifestyle?.yard ?? false,
    max_distance_km: p.max_distance_km ?? '',
    open_to_special_needs: !!p.open_to_special_needs,
    notify_new_matches: !!p.notify_new_matches,
    allergies: p.allergies ?? '',
  };
};

export const OnboardingWizardPage: React.FC = () => {
  const { isAuthenticated } = useAuth();
  // A missing or unreadable profile is fine on first visit: the wizard starts empty.
  const profileQuery = useQuery({
    queryKey: MATCH_PROFILE_QUERY_KEY,
    queryFn: () => matchingService.getMatchProfile(),
    enabled: isAuthenticated,
    retry: false,
  });

  if (!isAuthenticated) {
    return (
      <div className={styles.container}>
        <Card className={styles.card}>
          <div className={styles.header}>
            <span className={styles.heroIcon} aria-hidden='true'>
              🐾
            </span>
            <h1>Set up your match profile</h1>
            <p>Sign in to tell us what kind of pet you&apos;re looking for.</p>
          </div>
          <Link to='/login'>
            <Button>Sign in</Button>
          </Link>
        </Card>
      </div>
    );
  }

  if (profileQuery.isLoading) {
    return (
      <div className={styles.container}>
        <Spinner />
      </div>
    );
  }

  return <OnboardingWizard initialForm={formFromProfile(profileQuery.data)} />;
};

type OnboardingWizardProps = { initialForm: FormState };

const OnboardingWizard: React.FC<OnboardingWizardProps> = ({ initialForm }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [step, setStep] = useState(1);
  const [showSkipWarning, setShowSkipWarning] = useState(false);
  const [form, setForm] = useState<FormState>(initialForm);

  const saveProfile = useMutation({
    mutationFn: (payload: Parameters<typeof matchingService.updateMatchProfile>[0]) =>
      matchingService.updateMatchProfile(payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MATCH_PROFILE_QUERY_KEY }),
    // The wizard shows its own inline error; opt out of the app-wide generic toast.
    onError: err => console.error('Failed to save match profile', err),
  });
  const saving = saveProfile.isPending;
  const error = saveProfile.isError ? 'Failed to save preferences.' : null;

  const buildPayload = () => {
    const lifestyle: AdopterLifestyle = {
      housing_type:
        form.housing_type === ''
          ? undefined
          : (form.housing_type as AdopterLifestyle['housing_type']),
      has_children: form.has_children !== '' && form.has_children !== 'none',
      // ADS-688: persist the original selection alongside the boolean so the
      // wizard can show it on reload.
      children_type:
        form.has_children === ''
          ? undefined
          : (form.has_children as AdopterLifestyle['children_type']),
      has_other_pets: form.has_other_pets !== '' && form.has_other_pets !== 'none',
      other_pets_type:
        form.has_other_pets === ''
          ? undefined
          : (form.has_other_pets as AdopterLifestyle['other_pets_type']),
      // ADS-688: activity_level was collected but silently dropped before.
      activity_level:
        form.activity_level === ''
          ? undefined
          : (form.activity_level as AdopterLifestyle['activity_level']),
      hours_alone_daily: form.hours_alone_daily,
      yard: form.yard,
    };

    // Step 1 collects household activity_level (low/medium/high) but the
    // backend profile only has preferred_energy. If the adopter answered
    // Step 1 but skipped the Step 2 energy chips, the activity_level
    // answer would otherwise be silently dropped — mirror the legacy
    // quiz migration (10-migrate-quiz-data-to-match-profile.ts) and
    // derive preferred_energy from activity_level when chips are empty.
    const preferredEnergy =
      form.preferred_energy.length > 0
        ? form.preferred_energy
        : form.activity_level
          ? [form.activity_level]
          : [];

    return {
      preferred_types: form.preferred_types,
      preferred_sizes: form.preferred_sizes,
      preferred_age_groups: form.preferred_age_groups,
      preferred_energy: preferredEnergy,
      lifestyle,
      max_distance_km: form.max_distance_km === '' ? null : form.max_distance_km,
      open_to_special_needs: form.open_to_special_needs,
      notify_new_matches: form.notify_new_matches,
      allergies: form.allergies === '' ? null : form.allergies,
    };
  };

  const submit = () => {
    saveProfile.mutate(buildPayload(), { onSuccess: () => navigate('/match/top-picks') });
  };

  const handleSkipStep = () => {
    if (step === 1 && !showSkipWarning) {
      setShowSkipWarning(true);
      return;
    }
    setStep(s => Math.min(s + 1, TOTAL_STEPS));
    setShowSkipWarning(false);
  };

  const goNext = () => {
    setStep(s => Math.min(s + 1, TOTAL_STEPS));
    setShowSkipWarning(false);
  };

  const goBack = () => {
    setStep(s => Math.max(s - 1, 1));
    setShowSkipWarning(false);
  };

  const goToStep = (target: number) => {
    setStep(target);
    setShowSkipWarning(false);
  };

  const renderStep1 = () => (
    <>
      <div className={styles.section}>
        <h3>What kind of home do you live in?</h3>
        <RadioGroup
          name='Housing type'
          options={HOUSING_OPTIONS}
          selected={form.housing_type}
          onChange={v => setForm(f => ({ ...f, housing_type: v }))}
        />
      </div>

      <div className={styles.section}>
        <h3>Are there children in your home?</h3>
        <RadioGroup
          name='Children'
          options={CHILDREN_OPTIONS}
          selected={form.has_children}
          onChange={v => setForm(f => ({ ...f, has_children: v }))}
        />
      </div>

      <div className={styles.section}>
        <h3>Do you have other pets?</h3>
        <RadioGroup
          name='Other pets'
          options={OTHER_PETS_OPTIONS}
          selected={form.has_other_pets}
          onChange={v => setForm(f => ({ ...f, has_other_pets: v }))}
        />
      </div>

      <div className={styles.section}>
        <h3>Any allergies to consider?</h3>
        <RadioGroup
          name='Allergies'
          options={ALLERGIES_OPTIONS}
          selected={form.allergies}
          onChange={v => setForm(f => ({ ...f, allergies: v }))}
        />
      </div>

      <div className={styles.section}>
        <h3>How active is your household?</h3>
        <RadioGroup
          name='Activity level'
          options={ACTIVITY_OPTIONS}
          selected={form.activity_level}
          onChange={v => setForm(f => ({ ...f, activity_level: v }))}
        />
      </div>

      <div className={styles.section}>
        <div className={styles.sliderField}>
          <div className={styles.sliderHeader}>
            <span>Hours alone daily</span>
            <span className={styles.sliderValue}>{form.hours_alone_daily}h</span>
          </div>
          <input
            className={styles.slider}
            type='range'
            min={0}
            max={12}
            step={1}
            value={form.hours_alone_daily}
            onChange={e => setForm(f => ({ ...f, hours_alone_daily: Number(e.target.value) }))}
            aria-label='Hours alone daily'
          />
        </div>
      </div>

      <div className={styles.section}>
        <h3>Do you have a garden or yard?</h3>
        <p className='hint'>Tick if your new pet would have outdoor space at home.</p>
        <div className={styles.tileGrid}>
          <Tile
            icon='🌳'
            label='Yes, we have a garden or yard'
            checked={form.yard}
            onChange={checked => setForm(f => ({ ...f, yard: checked }))}
          />
        </div>
      </div>

      {showSkipWarning && (
        <div className={styles.alertWrap}>
          <Alert variant='warning'>
            Skipping this means Top Picks won&apos;t be personalized to your lifestyle. Click Skip
            again to continue anyway.
          </Alert>
        </div>
      )}
    </>
  );

  const renderStep2 = () => (
    <>
      <div className={styles.section}>
        <h3>What kind of pet?</h3>
        <p className='hint'>Pick one or more.</p>
        <ChipGroup
          name='Pet type'
          options={TYPES}
          selected={form.preferred_types}
          onToggle={v => setForm(f => ({ ...f, preferred_types: toggle(f.preferred_types, v) }))}
        />
      </div>

      <div className={styles.section}>
        <h3>Size</h3>
        <ChipGroup
          name='Size'
          options={SIZES}
          selected={form.preferred_sizes}
          onToggle={v => setForm(f => ({ ...f, preferred_sizes: toggle(f.preferred_sizes, v) }))}
        />
      </div>

      <div className={styles.section}>
        <h3>Age group</h3>
        <ChipGroup
          name='Age group'
          options={AGES}
          selected={form.preferred_age_groups}
          onToggle={v =>
            setForm(f => ({ ...f, preferred_age_groups: toggle(f.preferred_age_groups, v) }))
          }
        />
      </div>

      <div className={styles.section}>
        <h3>Energy level</h3>
        <ChipGroup
          name='Energy level'
          options={ENERGY}
          selected={form.preferred_energy}
          onToggle={v => setForm(f => ({ ...f, preferred_energy: toggle(f.preferred_energy, v) }))}
        />
      </div>

      <div className={styles.section}>
        <div className={styles.tileGrid}>
          <Tile
            icon='💖'
            label='Open to special needs'
            checked={form.open_to_special_needs}
            onChange={checked => setForm(f => ({ ...f, open_to_special_needs: checked }))}
          />
        </div>
      </div>
    </>
  );

  const renderStep3 = () => {
    const distanceKm = form.max_distance_km === '' ? milesToKm(30) : form.max_distance_km;
    const distanceMiles = kmToMiles(distanceKm);
    return (
      <>
        <div className={styles.section}>
          <h3>Max distance</h3>
          <div className={styles.sliderField}>
            <div className={styles.sliderHeader}>
              <span>How far are you willing to travel?</span>
              <span className={styles.sliderValue}>{formatDistance(distanceKm)}</span>
            </div>
            <input
              className={styles.slider}
              type='range'
              min={3}
              max={300}
              step={1}
              value={distanceMiles}
              onChange={e =>
                setForm(f => ({ ...f, max_distance_km: milesToKm(Number(e.target.value)) }))
              }
              aria-label='Max distance in miles'
            />
          </div>
        </div>

        <div className={styles.section}>
          <div className={styles.tileGrid}>
            <Tile
              icon='🔔'
              label='Notify on new matches'
              checked={form.notify_new_matches}
              onChange={checked => setForm(f => ({ ...f, notify_new_matches: checked }))}
            />
          </div>
        </div>
      </>
    );
  };

  const renderStep4 = () => (
    <>
      <div className={styles.reviewSection}>
        <h4>
          Home &amp; Lifestyle
          <Button variant='ghost' size='sm' onClick={() => goToStep(1)}>
            Edit
          </Button>
        </h4>
        <div className={styles.reviewItem}>
          <span>Housing</span>
          <span>
            {form.housing_type ? labelFor(form.housing_type, HOUSING_OPTIONS) : 'Not set'}
          </span>
        </div>
        <div className={styles.reviewItem}>
          <span>Children</span>
          <span>
            {form.has_children ? labelFor(form.has_children, CHILDREN_OPTIONS) : 'Not set'}
          </span>
        </div>
        <div className={styles.reviewItem}>
          <span>Other pets</span>
          <span>
            {form.has_other_pets ? labelFor(form.has_other_pets, OTHER_PETS_OPTIONS) : 'Not set'}
          </span>
        </div>
        <div className={styles.reviewItem}>
          <span>Allergies</span>
          <span>{form.allergies ? labelFor(form.allergies, ALLERGIES_OPTIONS) : 'Not set'}</span>
        </div>
        <div className={styles.reviewItem}>
          <span>Activity level</span>
          <span>
            {form.activity_level ? labelFor(form.activity_level, ACTIVITY_OPTIONS) : 'Not set'}
          </span>
        </div>
        <div className={styles.reviewItem}>
          <span>Hours alone</span>
          <span>{form.hours_alone_daily}h</span>
        </div>
        <div className={styles.reviewItem}>
          <span>Yard</span>
          <span>{form.yard ? 'Yes' : 'No'}</span>
        </div>
      </div>

      <div className={styles.reviewSection}>
        <h4>
          Pet Preferences
          <Button variant='ghost' size='sm' onClick={() => goToStep(2)}>
            Edit
          </Button>
        </h4>
        <div className={styles.reviewItem}>
          <span>Types</span>
          <span>{listLabels(form.preferred_types, TYPES)}</span>
        </div>
        <div className={styles.reviewItem}>
          <span>Sizes</span>
          <span>{listLabels(form.preferred_sizes, SIZES)}</span>
        </div>
        <div className={styles.reviewItem}>
          <span>Age groups</span>
          <span>{listLabels(form.preferred_age_groups, AGES)}</span>
        </div>
        <div className={styles.reviewItem}>
          <span>Energy</span>
          <span>{listLabels(form.preferred_energy, ENERGY)}</span>
        </div>
        <div className={styles.reviewItem}>
          <span>Special needs</span>
          <span>{form.open_to_special_needs ? 'Yes' : 'No'}</span>
        </div>
      </div>

      <div className={styles.reviewSection}>
        <h4>
          Discovery Settings
          <Button variant='ghost' size='sm' onClick={() => goToStep(3)}>
            Edit
          </Button>
        </h4>
        <div className={styles.reviewItem}>
          <span>Max distance</span>
          <span>{formatDistance(form.max_distance_km)}</span>
        </div>
        <div className={styles.reviewItem}>
          <span>Notifications</span>
          <span>{form.notify_new_matches ? 'On' : 'Off'}</span>
        </div>
      </div>
    </>
  );

  return (
    <div className={styles.container}>
      <Card className={styles.card}>
        <div className={styles.header}>
          <span className={styles.heroIcon} aria-hidden='true'>
            🐾
          </span>
          <h1>{WIZARD_STEPS[step - 1]?.title}</h1>
          <p>
            Step {step} of {TOTAL_STEPS}
          </p>
        </div>

        <Stepper
          steps={WIZARD_STEPS}
          activeStep={step - 1}
          className={styles.stepper}
          data-testid='onboarding-stepper'
        />

        {error && (
          <div className={styles.alertWrap}>
            <Alert variant='error'>{error}</Alert>
          </div>
        )}

        {step === 1 && renderStep1()}
        {step === 2 && renderStep2()}
        {step === 3 && renderStep3()}
        {step === 4 && renderStep4()}

        <div className={styles.actions}>
          <div>
            {step > 1 && (
              <Button variant='secondary' onClick={goBack} disabled={saving}>
                Back
              </Button>
            )}
            {step === 1 && (
              <Button variant='secondary' onClick={handleSkipStep} disabled={saving}>
                Skip
              </Button>
            )}
          </div>
          <div>
            {step < TOTAL_STEPS && (
              <Button onClick={goNext} disabled={saving}>
                Next
              </Button>
            )}
            {step === TOTAL_STEPS && (
              <Button onClick={submit} disabled={saving}>
                {saving ? 'Saving...' : 'Save preferences'}
              </Button>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
};
