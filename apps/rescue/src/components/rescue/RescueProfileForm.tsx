import React, { useState, useEffect } from 'react';
import {
  Button,
  Card,
  Input,
  FormField,
  Modal,
  SelectInput,
  TextArea as LibTextArea,
  toast,
} from '@adopt-dont-shop/lib.components';
import { validatePostcode, validatePhoneNumber } from '@adopt-dont-shop/lib.utils';
import type { RescueProfile, RescueAddress } from '../../types/rescue';
import * as styles from './RescueProfileForm.css';

// The pinned bar measures about 4.8rem (77px) tall; the Toaster adds its own gap above this.
const TOASTER_OFFSET_VAR = '--toaster-bottom-offset';
const PINNED_BAR_CLEARANCE = '5rem';

interface RescueProfileFormProps {
  rescue: RescueProfile | null;
  onSave: (profile: Partial<RescueProfile>) => Promise<void>;
  loading?: boolean;
}

type ProfileErrorField =
  'name' | 'email' | 'phone' | 'website' | 'donationUrl' | 'street' | 'city' | 'postcode';
type ProfileErrors = Partial<Record<ProfileErrorField, string>>;

const emptyAddress: RescueAddress = {
  street: '',
  city: '',
  county: '',
  postcode: '',
  country: 'GB',
};

const isValidEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

const isValidWebsite = (value: string): boolean => /^https?:\/\/.+\..+/i.test(value.trim());

const DONATION_URL_MAX_LENGTH = 2048;

// Mirrors the server rule (https only, no credentials, no whitespace, max length) so the
// rescue sees the problem next to the field instead of as a failed save.
const isValidDonationUrl = (value: string): boolean => {
  if (value.length > DONATION_URL_MAX_LENGTH || /\s/.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
};

const validateProfile = (data: Partial<RescueProfile>): ProfileErrors => {
  const errors: ProfileErrors = {};
  const address = data.address ?? emptyAddress;

  if (!data.name?.trim()) {
    errors.name = 'Name is required';
  }

  if (!data.email?.trim()) {
    errors.email = 'Email is required';
  } else if (!isValidEmail(data.email)) {
    errors.email = 'Enter a valid email address';
  }

  if (!data.phone?.trim()) {
    errors.phone = 'Phone number is required';
  } else if (!validatePhoneNumber(data.phone)) {
    errors.phone = 'Enter a valid UK phone number';
  }

  if (data.website?.trim() && !isValidWebsite(data.website)) {
    errors.website = 'Enter a valid URL (including https://)';
  }

  if (data.donationUrl?.trim() && !isValidDonationUrl(data.donationUrl.trim())) {
    errors.donationUrl =
      'Donation link must start with https:// and cannot contain a username or password';
  }

  if (!address.street?.trim()) {
    errors.street = 'Street address is required';
  }

  if (!address.city?.trim()) {
    errors.city = 'Town/City is required';
  }

  if (!address.postcode?.trim()) {
    errors.postcode = 'Postcode is required';
  } else if (!validatePostcode(address.postcode)) {
    errors.postcode = 'Enter a valid UK postcode';
  }

  return errors;
};

const buildFormData = (rescue: RescueProfile | null): Partial<RescueProfile> => ({
  name: rescue?.name ?? '',
  email: rescue?.email ?? '',
  phone: rescue?.phone ?? '',
  website: rescue?.website ?? '',
  donationUrl: rescue?.donationUrl ?? '',
  description: rescue?.description ?? '',
  address: rescue?.address ?? { ...emptyAddress },
});

const RescueProfileForm: React.FC<RescueProfileFormProps> = ({
  rescue,
  onSave,
  loading = false,
}) => {
  const [formData, setFormData] = useState<Partial<RescueProfile>>(() => buildFormData(rescue));
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [saving, setSaving] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);

  useEffect(() => {
    if (rescue) {
      setFormData(buildFormData(rescue));
      setHasChanges(false);
    }
  }, [rescue]);

  // On phones the Save bar is pinned over the bottom of the screen while there are unsaved edits.
  // Lift toasts above it for as long as it shows, so a failed save's message is not hidden behind
  // the very button the person needs to press again. Set through the CSSOM (not a style attribute)
  // because the production CSP forbids inline styles; the Toaster ignores it at md and above.
  useEffect(() => {
    if (!hasChanges) {
      return undefined;
    }
    const root = document.documentElement.style;
    root.setProperty(TOASTER_OFFSET_VAR, PINNED_BAR_CLEARANCE);
    return () => {
      root.removeProperty(TOASTER_OFFSET_VAR);
    };
  }, [hasChanges]);

  const handleField = (
    field: 'name' | 'email' | 'phone' | 'website' | 'donationUrl' | 'description',
    value: string
  ) => {
    setHasChanges(true);
    setFormData(prev => ({ ...prev, [field]: value }));
    if (field !== 'description' && errors[field]) {
      setErrors(prev => ({ ...prev, [field]: undefined }));
    }
  };

  const handleAddressField = (field: keyof RescueAddress, value: string) => {
    setHasChanges(true);
    setFormData(prev => ({
      ...prev,
      address: { ...(prev.address ?? emptyAddress), [field]: value },
    }));
    if ((field === 'street' || field === 'city' || field === 'postcode') && errors[field]) {
      setErrors(prev => ({ ...prev, [field]: undefined }));
    }
  };

  const handleCountrySelect = (selected: string | string[]) => {
    const value = Array.isArray(selected) ? (selected[0] ?? '') : selected;
    setHasChanges(true);
    setFormData(prev => ({
      ...prev,
      address: { ...(prev.address ?? emptyAddress), country: value },
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErrors = validateProfile(formData);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setErrors({});
    setSaving(true);

    try {
      await onSave({ ...formData, donationUrl: formData.donationUrl?.trim() ?? '' });
      toast.success('Rescue profile updated successfully!');
      setHasChanges(false);
    } catch (error) {
      console.error('Error saving rescue profile:', error);
      toast.error(
        error instanceof Error ? error.message : 'Failed to save rescue profile. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const handleReset = () => {
    setShowResetConfirm(false);
    if (rescue) {
      setFormData(buildFormData(rescue));
      setErrors({});
      setHasChanges(false);
    }
  };

  return (
    <Card className={styles.formContainer}>
      <form onSubmit={handleSubmit} noValidate className={styles.formWithSaveBar}>
        <div className={styles.formSection}>
          <h3 className={styles.sectionTitle}>Basic Information</h3>
          <div className={styles.formRow}>
            <FormField label="Rescue Name" htmlFor="rescue-name" required error={errors.name}>
              <Input
                id="rescue-name"
                value={formData.name ?? ''}
                onChange={e => handleField('name', e.target.value)}
                placeholder="Enter rescue organisation name"
                aria-invalid={!!errors.name}
              />
            </FormField>
          </div>

          <div className={styles.formRow}>
            <FormField
              label="Email Address"
              htmlFor="rescue-email"
              required
              error={errors.email}
              description="Primary contact email for your rescue"
            >
              <Input
                id="rescue-email"
                type="email"
                value={formData.email ?? ''}
                onChange={e => handleField('email', e.target.value)}
                placeholder="contact@rescue.org.uk"
                aria-invalid={!!errors.email}
              />
            </FormField>

            <FormField
              label="Phone Number"
              htmlFor="rescue-phone"
              required
              error={errors.phone}
              description="Main phone number for enquiries"
            >
              <Input
                id="rescue-phone"
                type="tel"
                value={formData.phone ?? ''}
                onChange={e => handleField('phone', e.target.value)}
                placeholder="020 7946 0958"
                aria-invalid={!!errors.phone}
              />
            </FormField>
          </div>

          <div className={styles.formRow}>
            <FormField label="Website" htmlFor="rescue-website" error={errors.website}>
              <Input
                id="rescue-website"
                type="url"
                value={formData.website ?? ''}
                onChange={e => handleField('website', e.target.value)}
                placeholder="https://www.rescue.org.uk"
                aria-invalid={!!errors.website}
              />
            </FormField>
          </div>

          <div className={styles.formRow}>
            <FormField
              label="Donation link"
              htmlFor="rescue-donation-url"
              error={errors.donationUrl}
              description="Optional. A page where supporters can donate, such as your JustGiving page. Adopters see a Donate button linking to it. Leave blank to hide the button."
            >
              <Input
                id="rescue-donation-url"
                type="url"
                value={formData.donationUrl ?? ''}
                onChange={e => handleField('donationUrl', e.target.value)}
                placeholder="https://www.justgiving.com/your-rescue"
                aria-invalid={!!errors.donationUrl}
              />
            </FormField>
          </div>

          <div className={styles.formRow}>
            <div className={`${styles.formGroup} ${styles.formGroupFullWidth}`}>
              <LibTextArea
                label="Description"
                value={formData.description || ''}
                onChange={e => handleField('description', e.target.value)}
                placeholder="Tell adopters about your rescue organisation..."
                rows={4}
                helperText="This description will be visible to potential adopters"
                fullWidth
              />
            </div>
          </div>
        </div>

        <div className={styles.formSection}>
          <h3 className={styles.sectionTitle}>Location</h3>
          <div className={styles.formRow}>
            <FormField
              label="Street Address"
              htmlFor="rescue-street"
              required
              error={errors.street}
              className={styles.formGroupFullWidth}
            >
              <Input
                id="rescue-street"
                value={formData.address?.street ?? ''}
                onChange={e => handleAddressField('street', e.target.value)}
                placeholder="123 High Street"
                aria-invalid={!!errors.street}
              />
            </FormField>
          </div>

          <div className={styles.formRow}>
            <FormField label="Town/City" htmlFor="rescue-city" required error={errors.city}>
              <Input
                id="rescue-city"
                value={formData.address?.city ?? ''}
                onChange={e => handleAddressField('city', e.target.value)}
                placeholder="London"
                aria-invalid={!!errors.city}
              />
            </FormField>

            <FormField label="County" htmlFor="rescue-county">
              <Input
                id="rescue-county"
                value={formData.address?.county ?? ''}
                onChange={e => handleAddressField('county', e.target.value)}
                placeholder="Greater London"
              />
            </FormField>
          </div>

          <div className={styles.formRow}>
            <FormField label="Postcode" htmlFor="rescue-postcode" required error={errors.postcode}>
              <Input
                id="rescue-postcode"
                value={formData.address?.postcode ?? ''}
                onChange={e => handleAddressField('postcode', e.target.value.toUpperCase())}
                placeholder="SW1A 1AA"
                aria-invalid={!!errors.postcode}
              />
            </FormField>

            <div className={styles.formGroup}>
              <SelectInput
                label="Country"
                value={formData.address?.country || 'GB'}
                onChange={handleCountrySelect}
                options={[]}
                isCountrySelect
                searchable
                required
                fullWidth
              />
            </div>
          </div>
        </div>

        <div
          className={styles.buttonGroup}
          data-testid="save-bar"
          data-unsaved={hasChanges ? 'true' : 'false'}
        >
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowResetConfirm(true)}
            disabled={!hasChanges || saving || loading}
          >
            Reset
          </Button>
          <Button type="submit" variant="primary" disabled={!hasChanges || saving || loading}>
            {saving ? 'Saving...' : 'Save Changes'}
          </Button>
        </div>
      </form>

      <Modal
        isOpen={showResetConfirm}
        onClose={() => setShowResetConfirm(false)}
        title="Discard your changes?"
        size="sm"
      >
        <p>Your edits to the rescue profile will be thrown away and the saved details put back.</p>
        <div className={styles.buttonGroup}>
          <Button type="button" variant="outline" onClick={() => setShowResetConfirm(false)}>
            Keep editing
          </Button>
          <Button type="button" variant="danger" onClick={handleReset}>
            Discard changes
          </Button>
        </div>
      </Modal>
    </Card>
  );
};

export default RescueProfileForm;
