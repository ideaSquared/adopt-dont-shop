import React, { useState, useEffect, useRef } from 'react';
import {
  Button,
  Card,
  Input,
  FormField,
  TextArea as LibTextArea,
  CheckboxInput,
  FormSection,
  FormRow,
  toast,
} from '@adopt-dont-shop/lib.components';
import type { AdoptionPolicy } from '@adopt-dont-shop/lib.rescue';
import { useCheckInSettings, useUpdateCheckInSettings } from '../../hooks/useCheckInSettings';
import type { CheckInSettings } from '../../services/checkInSettingsService';
import * as styles from './AdoptionPolicyForm.css';

type PolicyErrors = {
  feeRange?: string;
};

const validatePolicy = (data: AdoptionPolicy): PolicyErrors => {
  const errors: PolicyErrors = {};
  if (data.adoptionFeeRange.max < data.adoptionFeeRange.min) {
    errors.feeRange = 'Maximum fee must be greater than or equal to the minimum fee';
  }
  return errors;
};

// Post-adoption check-in schedule (#1912). Offsets are kept as the typed
// strings so a half-edited value is shown as typed until submit.
type CheckInDraft = {
  enabled: boolean;
  offsets: string[];
};

const DEFAULT_CHECK_IN_OFFSETS = [3, 21, 90];
const MIN_CHECK_IN_OFFSET = 1;
const MAX_CHECK_IN_OFFSET = 365;
const MAX_CHECK_INS = 5;

const toCheckInDraft = (settings: CheckInSettings): CheckInDraft => ({
  enabled: settings.enabled,
  offsets: (settings.offsetsDays.length > 0 ? settings.offsetsDays : DEFAULT_CHECK_IN_OFFSETS).map(
    String
  ),
});

const parseOffset = (value: string): number | null => {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const days = Number(trimmed);
  return days >= MIN_CHECK_IN_OFFSET && days <= MAX_CHECK_IN_OFFSET ? days : null;
};

// One message per offset (undefined when it is fine). Only checked while
// check-ins are on: a switched-off schedule saves without its offsets.
const validateCheckIns = (draft: CheckInDraft): (string | undefined)[] => {
  if (!draft.enabled) {
    return [];
  }
  const parsed = draft.offsets.map(parseOffset);
  return parsed.map((days, index) => {
    if (days === null) {
      return `Enter a whole number of days from ${MIN_CHECK_IN_OFFSET} to ${MAX_CHECK_IN_OFFSET}`;
    }
    return parsed.indexOf(days) < index ? 'Each check-in must be on a different day' : undefined;
  });
};

interface AdoptionPolicyFormProps {
  policy: AdoptionPolicy | null;
  onSave: (policy: AdoptionPolicy) => Promise<void>;
  loading?: boolean;
  /** Shows the check-in schedule settings for this rescue. */
  rescueId?: string;
}

const DEFAULT_POLICY: AdoptionPolicy = {
  requireHomeVisit: true,
  requireReferences: true,
  minimumReferenceCount: 2,
  requireVeterinarianReference: true,
  adoptionFeeRange: { min: 0, max: 500 },
  requirements: [],
  policies: [],
};

let _idCounter = 0;
const nextId = () => `list-item-${++_idCounter}`;

const AdoptionPolicyForm: React.FC<AdoptionPolicyFormProps> = ({
  policy,
  onSave,
  loading = false,
  rescueId,
}) => {
  const [formData, setFormData] = useState<AdoptionPolicy>(DEFAULT_POLICY);
  const [errors, setErrors] = useState<PolicyErrors>({});
  const [saving, setSaving] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  const requirementIds = useRef<string[]>([]);
  const policyIds = useRef<string[]>([]);
  const checkInIds = useRef<string[]>([]);

  const checkInQuery = useCheckInSettings(rescueId);
  const updateCheckIns = useUpdateCheckInSettings(rescueId);
  const [checkIns, setCheckIns] = useState<CheckInDraft | null>(null);
  const [checkInErrors, setCheckInErrors] = useState<(string | undefined)[]>([]);
  const [checkInsChanged, setCheckInsChanged] = useState(false);

  const seedCheckIns = (settings: CheckInSettings | undefined) => {
    if (!settings) {
      return;
    }
    const draft = toCheckInDraft(settings);
    checkInIds.current = draft.offsets.map(() => nextId());
    setCheckIns(draft);
    setCheckInErrors([]);
    setCheckInsChanged(false);
  };

  useEffect(() => {
    seedCheckIns(checkInQuery.data);
  }, [checkInQuery.data]);

  useEffect(() => {
    const source = policy ?? DEFAULT_POLICY;
    requirementIds.current = source.requirements.map(
      (_, i) => requirementIds.current[i] ?? nextId()
    );
    policyIds.current = source.policies.map((_, i) => policyIds.current[i] ?? nextId());
    setFormData(source);
  }, [policy]);

  const handleChange = (field: keyof AdoptionPolicy, value: unknown) => {
    setHasChanges(true);
    setFormData(prev => ({ ...prev, [field]: value }) as AdoptionPolicy);
  };

  const handleFeeChange = (type: 'min' | 'max', value: string) => {
    setHasChanges(true);
    if (errors.feeRange) {
      setErrors({});
    }
    const numValue = parseFloat(value) || 0;
    setFormData(prev => ({
      ...prev,
      adoptionFeeRange: {
        ...prev.adoptionFeeRange,
        [type]: numValue,
      },
    }));
  };

  const addListItem = (field: 'requirements' | 'policies') => {
    setHasChanges(true);
    const ids = field === 'requirements' ? requirementIds : policyIds;
    ids.current = [...ids.current, nextId()];
    setFormData(prev => ({
      ...prev,
      [field]: [...prev[field], ''],
    }));
  };

  const updateListItem = (field: 'requirements' | 'policies', index: number, value: string) => {
    setHasChanges(true);
    setFormData(prev => ({
      ...prev,
      [field]: prev[field].map((item, i) => (i === index ? value : item)),
    }));
  };

  const removeListItem = (field: 'requirements' | 'policies', index: number) => {
    setHasChanges(true);
    const ids = field === 'requirements' ? requirementIds : policyIds;
    ids.current = ids.current.filter((_, i) => i !== index);
    setFormData(prev => ({
      ...prev,
      [field]: prev[field].filter((_, i) => i !== index),
    }));
  };

  const editCheckIns = (update: (draft: CheckInDraft) => CheckInDraft) => {
    setHasChanges(true);
    setCheckInsChanged(true);
    setCheckInErrors([]);
    setCheckIns(prev => (prev ? update(prev) : prev));
  };

  const toggleCheckIns = (enabled: boolean) =>
    editCheckIns(draft => {
      if (!enabled || draft.offsets.length > 0) {
        return { ...draft, enabled };
      }
      checkInIds.current = DEFAULT_CHECK_IN_OFFSETS.map(() => nextId());
      return { enabled, offsets: DEFAULT_CHECK_IN_OFFSETS.map(String) };
    });

  const updateCheckInOffset = (index: number, value: string) =>
    editCheckIns(draft => ({
      ...draft,
      offsets: draft.offsets.map((offset, i) => (i === index ? value : offset)),
    }));

  const addCheckInOffset = () => {
    checkInIds.current = [...checkInIds.current, nextId()];
    editCheckIns(draft => ({ ...draft, offsets: [...draft.offsets, ''] }));
  };

  const removeCheckInOffset = (index: number) => {
    checkInIds.current = checkInIds.current.filter((_, i) => i !== index);
    editCheckIns(draft => ({ ...draft, offsets: draft.offsets.filter((_, i) => i !== index) }));
  };

  const saveCheckIns = async () => {
    if (!checkIns || !checkInsChanged) {
      return;
    }
    // The service wants the offsets unique and ascending.
    const offsetsDays = checkIns.offsets.map(Number).sort((a, b) => a - b);
    await updateCheckIns.mutateAsync(
      checkIns.enabled ? { enabled: true, offsetsDays } : { enabled: false }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const validationErrors = validatePolicy(formData);
    const checkInValidation = checkIns ? validateCheckIns(checkIns) : [];
    const checkInsInvalid = checkInValidation.some(Boolean);
    if (Object.keys(validationErrors).length > 0 || checkInsInvalid) {
      setErrors(validationErrors);
      setCheckInErrors(checkInValidation);
      return;
    }
    setErrors({});
    setCheckInErrors([]);

    setSaving(true);

    try {
      // Filter out empty strings from lists
      const cleanedData = {
        ...formData,
        requirements: formData.requirements.filter(r => r.trim()),
        policies: formData.policies.filter(p => p.trim()),
      };

      await onSave(cleanedData);
      await saveCheckIns();
      toast.success('Adoption policies updated successfully!');
      setHasChanges(false);
    } catch (error) {
      console.error('Error saving adoption policies:', error);
      toast.error(
        error instanceof Error
          ? error.message
          : 'Failed to save adoption policies. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    if (policy) {
      setFormData(policy);
      setHasChanges(false);
    }
    seedCheckIns(checkInQuery.data);
  };

  const renderCheckIns = () => {
    if (checkInQuery.isError) {
      return (
        <p role="alert">Could not load the check-in schedule. Reload the page to try again.</p>
      );
    }
    if (!checkIns) {
      return <p>Loading check-in schedule...</p>;
    }
    return (
      <>
        <div className={styles.checkboxWrapper}>
          <CheckboxInput
            id="policy-check-ins-enabled"
            label="Send post-adoption check-ins"
            checked={checkIns.enabled}
            onChange={e => toggleCheckIns(e.target.checked)}
          />
        </div>
        {checkIns.enabled && (
          <div className={styles.listInput}>
            <p className={styles.fieldHint}>
              Up to {MAX_CHECK_INS} check-ins, each {MIN_CHECK_IN_OFFSET} to {MAX_CHECK_IN_OFFSET}{' '}
              days after adoption.
            </p>
            {checkIns.offsets.map((offset, index) => {
              const id = `policy-check-in-${index + 1}`;
              const error = checkInErrors[index];
              return (
                <div key={checkInIds.current[index]} className={styles.checkInItem}>
                  <FormField
                    label={`Check-in ${index + 1} (days after adoption)`}
                    htmlFor={id}
                    error={error}
                    className={styles.narrowField}
                  >
                    <Input
                      id={id}
                      type="number"
                      inputMode="numeric"
                      min={MIN_CHECK_IN_OFFSET}
                      max={MAX_CHECK_IN_OFFSET}
                      step={1}
                      value={offset}
                      onChange={e => updateCheckInOffset(index, e.target.value)}
                      aria-invalid={!!error}
                    />
                  </FormField>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    aria-label={`Remove check-in ${index + 1}`}
                    disabled={checkIns.offsets.length === 1}
                    onClick={() => removeCheckInOffset(index)}
                  >
                    Remove
                  </Button>
                </div>
              );
            })}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={checkIns.offsets.length >= MAX_CHECK_INS}
              onClick={addCheckInOffset}
            >
              + Add check-in
            </Button>
          </div>
        )}
      </>
    );
  };

  return (
    <Card className={styles.formContainer}>
      <form onSubmit={handleSubmit} noValidate className={styles.formWithSaveBar}>
        <div className={styles.formSection}>
          <h3 className={styles.sectionTitle}>Application Requirements</h3>

          <div className={styles.checkboxWrapper}>
            <CheckboxInput
              label="Require home visit for all adoptions"
              checked={formData.requireHomeVisit}
              onChange={e => handleChange('requireHomeVisit', e.target.checked)}
            />
          </div>

          <div className={styles.checkboxWrapper}>
            <CheckboxInput
              label="Require personal references"
              checked={formData.requireReferences}
              onChange={e => handleChange('requireReferences', e.target.checked)}
            />
          </div>

          {formData.requireReferences && (
            <div className={styles.formRow}>
              <div className={`${styles.formGroup} ${styles.narrowField}`}>
                <FormField label="Minimum Number of References" htmlFor="policy-min-references">
                  <Input
                    id="policy-min-references"
                    type="number"
                    min={0}
                    max={10}
                    value={formData.minimumReferenceCount.toString()}
                    onChange={e =>
                      handleChange('minimumReferenceCount', parseInt(e.target.value) || 0)
                    }
                  />
                </FormField>
              </div>
            </div>
          )}

          {formData.requireReferences && (
            <div className={styles.checkboxWrapper}>
              <CheckboxInput
                label="Require veterinarian reference"
                checked={formData.requireVeterinarianReference}
                onChange={e => handleChange('requireVeterinarianReference', e.target.checked)}
              />
            </div>
          )}
        </div>

        <FormSection title="Adoption Fees">
          <FormRow columns="two">
            <FormField label="Minimum Fee (£)" htmlFor="policy-fee-min">
              <Input
                id="policy-fee-min"
                type="number"
                min={0}
                step={0.01}
                value={formData.adoptionFeeRange.min.toString()}
                onChange={e => handleFeeChange('min', e.target.value)}
              />
            </FormField>
            <FormField
              label="Maximum Fee (£)"
              htmlFor="policy-fee-max"
              error={errors.feeRange}
              description="Set the range for your adoption fees"
            >
              <Input
                id="policy-fee-max"
                type="number"
                min={0}
                step={0.01}
                value={formData.adoptionFeeRange.max.toString()}
                onChange={e => handleFeeChange('max', e.target.value)}
                aria-invalid={!!errors.feeRange}
              />
            </FormField>
          </FormRow>
        </FormSection>

        <div className={styles.formSection}>
          <h3 className={styles.sectionTitle}>Adoption Requirements</h3>
          <div className={styles.listInput}>
            {formData.requirements.map((req, index) => (
              <div key={requirementIds.current[index]} className={styles.listItem}>
                <Input
                  aria-label={`Requirement ${index + 1}`}
                  value={req}
                  onChange={e => updateListItem('requirements', index, e.target.value)}
                  placeholder="e.g., Must be 21 years or older"
                />
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => removeListItem('requirements', index)}
                >
                  Remove
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => addListItem('requirements')}
            >
              + Add Requirement
            </Button>
          </div>
        </div>

        <div className={styles.formSection}>
          <h3 className={styles.sectionTitle}>Policies</h3>
          <div className={styles.listInput}>
            {formData.policies.map((p, index) => (
              <div key={policyIds.current[index]} className={styles.listItem}>
                <Input
                  aria-label={`Policy ${index + 1}`}
                  value={p}
                  onChange={e => updateListItem('policies', index, e.target.value)}
                  placeholder="e.g., All pets must be spayed/neutered"
                />
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => removeListItem('policies', index)}
                >
                  Remove
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => addListItem('policies')}
            >
              + Add Policy
            </Button>
          </div>
        </div>

        <div className={styles.formSection}>
          <h3 className={styles.sectionTitle}>Additional Policies</h3>
          <div className={styles.formGroup}>
            <LibTextArea
              label="Return Policy"
              value={formData.returnPolicy || ''}
              onChange={e => handleChange('returnPolicy', e.target.value)}
              placeholder="Describe your policy for returning adopted pets..."
              fullWidth
            />
          </div>

          <div className={styles.formGroup}>
            <LibTextArea
              label="Spay/Neuter Policy"
              value={formData.spayNeuterPolicy || ''}
              onChange={e => handleChange('spayNeuterPolicy', e.target.value)}
              placeholder="Describe your spay/neuter requirements..."
              fullWidth
            />
          </div>

          <div className={styles.formGroup}>
            <LibTextArea
              label="Follow-up Policy"
              value={formData.followUpPolicy || ''}
              onChange={e => handleChange('followUpPolicy', e.target.value)}
              placeholder="Describe your follow-up procedures after adoption..."
              fullWidth
            />
          </div>

          {rescueId && (
            <fieldset className={styles.checkInGroup}>
              <legend className={styles.checkInLegend}>Check-in schedule</legend>
              {renderCheckIns()}
            </fieldset>
          )}
        </div>

        <div
          className={styles.buttonGroup}
          data-testid="save-bar"
          data-unsaved={hasChanges ? 'true' : 'false'}
        >
          <Button
            type="button"
            variant="outline"
            onClick={handleReset}
            disabled={!hasChanges || saving || loading}
          >
            Reset
          </Button>
          <Button type="submit" variant="primary" disabled={!hasChanges || saving || loading}>
            {saving ? 'Saving...' : 'Save Policies'}
          </Button>
        </div>
      </form>
    </Card>
  );
};

export default AdoptionPolicyForm;
