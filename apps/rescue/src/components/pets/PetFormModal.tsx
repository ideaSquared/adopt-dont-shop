import React, { useEffect, useRef, useState } from 'react';
import {
  Button,
  CheckboxInput,
  FileUpload,
  FormField,
  Input,
  Modal,
  SelectInput,
  type SelectOption,
  TextArea,
} from '@adopt-dont-shop/lib.components';
import { apiService, type ImageUploadResponse } from '@adopt-dont-shop/lib.api';
import { Pet, PetCreateData, PetUpdateData } from '@adopt-dont-shop/lib.pets';
import { usePetBreeds } from '../../hooks/usePetBreeds';
import { useIsPhone } from '@adopt-dont-shop/lib.components/theme';
import { resolveFileUrl } from '@adopt-dont-shop/lib.utils';
import PetApplicationCapacityPanel from './PetApplicationCapacityPanel';
import { planLimitMessage } from '../plans/plan-catalogue';
import PetFormSection from './PetFormSection';
import * as styles from './PetFormModal.css';

// ADS-574: image uploader configuration.
//
// `MAX_IMAGES` matches the rescue-side product cap (a handful of photos per
// pet — not a hard backend limit, just a sensible UX ceiling).
// `MAX_IMAGE_BYTES` mirrors the backend multer `petImageUpload` size limit
// so we reject locally before the network round trip rather than after a
// 413. The backend also magic-byte-checks the MIME so we still validate
// `image/*` here to spare the user a server rejection.
const PET_TYPE_OPTIONS: SelectOption[] = [
  { value: 'dog', label: 'Dog' },
  { value: 'cat', label: 'Cat' },
  { value: 'rabbit', label: 'Rabbit' },
  { value: 'bird', label: 'Bird' },
  { value: 'other', label: 'Other' },
];

const AGE_GROUP_OPTIONS: SelectOption[] = [
  { value: 'baby', label: 'Baby' },
  { value: 'young', label: 'Young' },
  { value: 'adult', label: 'Adult' },
  { value: 'senior', label: 'Senior' },
];

const GENDER_OPTIONS: SelectOption[] = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
];

const SIZE_OPTIONS: SelectOption[] = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
  { value: 'extra_large', label: 'Extra Large' },
];

// SelectInput reports string[] for multi-selects; these single selects always get a string.
const selectedValue = (next: string | string[]): string => (typeof next === 'string' ? next : '');

const ENERGY_LEVEL_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'very_high', label: 'Very High' },
];

// Unknown is a real answer for compatibility fields, so it is its own option
// rather than an unchecked box.
const TRI_STATE_OPTIONS = [
  { value: 'unknown', label: 'Unknown' },
  { value: 'true', label: 'Yes' },
  { value: 'false', label: 'No' },
];

const TRI_STATE_FIELDS = [
  { field: 'goodWithChildren', label: 'Good with Children' },
  { field: 'goodWithDogs', label: 'Good with Dogs' },
  { field: 'goodWithCats', label: 'Good with Cats' },
] as const;

type FormSectionId = 'basics' | 'adoption' | 'descriptions' | 'photos' | 'behaviour';

// On phones every section but the first starts collapsed.
const INITIAL_OPEN_SECTIONS: Record<FormSectionId, boolean> = {
  basics: true,
  adoption: false,
  descriptions: false,
  photos: false,
  behaviour: false,
};

// Which section holds the field each validation error is shown next to, so a
// failed save can open the sections the user needs to look at.
const SECTION_OF_ERROR: Record<string, FormSectionId> = {
  name: 'basics',
  age: 'basics',
  adoptionFee: 'adoption',
  maxOpenApplications: 'adoption',
};

const triStateValue = (value: boolean | null | undefined): string =>
  value === null || value === undefined ? 'unknown' : String(value);

const parseTriState = (value: string): boolean | undefined =>
  value === 'unknown' ? undefined : value === 'true';

const readMaxOpenApplications = (pet: Pet | undefined): number | null =>
  pet?.max_open_applications ?? null;

// Blank clears the cap; otherwise a whole number greater than 0 (mirrors the
// pets.max_open_applications CHECK and lib.validation's pet schema).
const parseMaxOpenApplications = (raw: string): { value: number | null; valid: boolean } => {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { value: null, valid: true };
  }
  const value = Number(trimmed);
  return Number.isInteger(value) && value >= 1 && /^\d+$/.test(trimmed)
    ? { value, valid: true }
    : { value: null, valid: false };
};

// The submit button sits outside the form on phones (pinned in the Modal footer), so it names the
// form it belongs to.
const FORM_ID = 'pet-form';

const MAX_IMAGES = 10;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const HEIC_MESSAGE =
  'iPhone HEIC photos are not supported yet. Choose the photo from your photo library or save it as a JPG first.';

// FileUpload words every type rejection as "<file name> is not an accepted file type" and joins
// several with ", ". HEIC/HEIF photos get their own explanation; other types keep the generic one.
const explainRejection = (message: string): string =>
  Array.from(
    new Set(
      message
        .split(', ')
        .map(part => (/\.hei[cf] is not an accepted file type$/i.test(part) ? HEIC_MESSAGE : part))
    )
  ).join(', ');

const ACCEPTED_IMAGE_TYPES = 'image/png,image/jpeg,image/jpg,image/webp,image/gif';

type UploadedImage = {
  // Local id keyed off the file slot so React can track items across reorders
  // without using array index as the key.
  localId: string;
  filename: string;
  status: 'uploading' | 'uploaded' | 'error';
  // Populated once the upload succeeds. Stays undefined while uploading /
  // after a failure so the submit payload only contains finalised URLs.
  url?: string;
  thumbnailUrl?: string;
  errorMessage?: string;
  // Kept so a failed upload can be tried again without picking the file again.
  file?: File;
};

type UploadImageFn = (file: File) => Promise<ImageUploadResponse>;

interface PetFormModalProps {
  isOpen: boolean;
  pet?: Pet;
  onClose: () => void;
  onSubmit: (data: PetCreateData | PetUpdateData) => Promise<void>;
  /**
   * Test seam — defaults to the real `apiService.uploadImage`. The rescue
   * page renders the modal without overriding this; tests inject a mock so
   * they don't depend on `fetch`.
   */
  uploadImage?: UploadImageFn;
}

type BreedFieldProps = {
  id: string;
  label: string;
  // Label of the empty choice: breed and secondary breed are both optional.
  emptyLabel: string;
  value: string;
  // undefined until the breeds for the pet's type have loaded.
  breeds: string[] | undefined;
  isLoading: boolean;
  isError: boolean;
  onChange: (value: string) => void;
};

// A breed picker over the names the pets service accepts for the pet's type.
// A pet saved before names were validated can hold a breed that is not in the
// list (e.g. "Lab cross" typed into the old free-text box). That value is kept
// as an extra option so the field shows it instead of looking blank, and so
// saving some other change to the pet sends it back unchanged.
const BreedField: React.FC<BreedFieldProps> = ({
  id,
  label,
  emptyLabel,
  value,
  breeds,
  isLoading,
  isError,
  onChange,
}) => {
  const known = breeds ?? [];
  const options: SelectOption[] = [
    { value: '', label: emptyLabel },
    ...(value !== '' && !known.includes(value) ? [{ value, label: value }] : []),
    ...known.map(breed => ({ value: breed, label: breed })),
  ];
  const helperText = isLoading
    ? 'Loading breeds…'
    : isError
      ? "Couldn't load breeds. You can still save without one."
      : known.length === 0
        ? 'No breeds are listed for this type.'
        : undefined;

  return (
    <FormField label={label} htmlFor={id}>
      {/* SelectInput uses data-testid as the id of its trigger, which is what
          the label's htmlFor points at.

          The key remounts the select whenever its option list changes. Radix
          Select keeps a hidden native <select> whose options lag one render
          behind the items; if the value changes to an option that was only
          just added (the saved breed on edit, before the list has loaded) it
          reads that as "no match" and fires onChange('') — which would wipe the
          breed. A fresh mount with the value already present does not. */}
      <SelectInput
        key={options.map(option => option.value).join('|')}
        data-testid={id}
        options={options}
        value={value}
        onChange={next => onChange(typeof next === 'string' ? next : '')}
        disabled={isLoading}
        helperText={helperText}
        fullWidth
      />
    </FormField>
  );
};

const PetFormModal: React.FC<PetFormModalProps> = ({
  isOpen,
  pet,
  onClose,
  onSubmit,
  uploadImage = (file: File) => apiService.uploadImage(file),
}) => {
  // ADS-646: minimal required fields to publish a pet are name + type +
  // gender + size. Everything else (breed, colour, descriptions, behaviour
  // flags, photos) is editable post-publish from the same modal. The
  // backend's PetCreateRequestSchema (lib.validation/src/schemas/pet.ts)
  // also requires ageGroup; we default it to 'adult' here so staff can
  // publish without having to think about it. They can refine the value
  // later from the same modal.
  const [formData, setFormData] = useState<PetCreateData>({
    name: '',
    type: 'dog',
    breed: '',
    rescueId: '', // Will be set when submitting
    ageGroup: 'adult',
    ageYears: 0,
    ageMonths: 0,
    gender: 'male',
    size: 'medium',
    color: '',
    adoptionFee: '',
    shortDescription: '',
    longDescription: '',
    specialNeeds: false,
    houseTrained: false,
    goodWithChildren: undefined,
    goodWithDogs: undefined,
    goodWithCats: undefined,
    energyLevel: 'medium',
    temperament: [],
  });

  const breedsQuery = usePetBreeds(formData.type);

  const [maxOpenApplicationsInput, setMaxOpenApplicationsInput] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const isPhone = useIsPhone();
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [openSections, setOpenSections] =
    useState<Record<FormSectionId, boolean>>(INITIAL_OPEN_SECTIONS);
  const toggleSection = (id: FormSectionId) =>
    setOpenSections(prev => ({ ...prev, [id]: !prev[id] }));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [imageError, setImageError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  // Monotonically increasing id so each upload slot has a stable React key
  // across reorders / removals.
  const nextLocalIdRef = useRef(0);
  const allocateLocalId = (): string => {
    const id = `img-${nextLocalIdRef.current}`;
    nextLocalIdRef.current += 1;
    return id;
  };

  useEffect(() => {
    setIsDirty(false);
    setShowDiscardConfirm(false);
    if (pet) {
      // Pet schema fields are optional because different API responses
      // return different subsets (lib.pets/src/schemas.ts:55-57). The
      // PetCreateData form fields that the rescue UI surfaces as
      // required selects (type / gender / size) need concrete defaults
      // when the API didn't include them; PetCreateData also requires
      // string-shaped name / breed / rescueId / color.
      setFormData({
        name: pet.name,
        type: pet.type ?? 'dog',
        breed: pet.breed ?? '',
        rescueId: pet.rescue_id ?? '',
        ageGroup: pet.age_group ?? 'adult',
        secondaryBreed: pet.secondary_breed,
        ageYears: pet.age_years,
        ageMonths: pet.age_months,
        gender: pet.gender ?? 'male',
        size: pet.size ?? 'medium',
        color: pet.color ?? '',
        markings: pet.markings,
        weightKg: pet.weight_kg,
        adoptionFee: pet.adoption_fee,
        shortDescription: pet.short_description,
        longDescription: pet.long_description,
        specialNeeds: pet.special_needs,
        specialNeedsDescription: pet.special_needs_description,
        houseTrained: pet.house_trained,
        goodWithChildren: pet.good_with_children,
        goodWithDogs: pet.good_with_dogs,
        goodWithCats: pet.good_with_cats,
        goodWithSmallAnimals: pet.good_with_small_animals,
        energyLevel: pet.energy_level,
        exerciseNeeds: pet.exercise_needs,
        groomingNeeds: pet.grooming_needs,
        temperament: pet.temperament,
        medicalNotes: pet.medical_notes,
        behavioralNotes: pet.behavioral_notes,
      });
      // Seed the uploader from the existing pet record so the editor can
      // reorder / remove existing photos. Pet.images carries an
      // order_index; we honour it via the array sort.
      const seeded: UploadedImage[] = (pet.images ?? [])
        .slice()
        .sort((a, b) => a.order_index - b.order_index)
        .map(img => ({
          localId: allocateLocalId(),
          filename: img.url.split('/').pop() ?? img.url,
          status: 'uploaded' as const,
          url: img.url,
          thumbnailUrl: img.thumbnail_url,
        }));
      setImages(seeded);
      const cap = readMaxOpenApplications(pet);
      setMaxOpenApplicationsInput(cap === null ? '' : String(cap));
    } else {
      setFormData({
        name: '',
        type: 'dog',
        breed: '',
        rescueId: '',
        ageGroup: 'adult',
        ageYears: 0,
        ageMonths: 0,
        gender: 'male',
        size: 'medium',
        color: '',
        adoptionFee: '',
        shortDescription: '',
        longDescription: '',
        specialNeeds: false,
        houseTrained: false,
        goodWithChildren: undefined,
        goodWithDogs: undefined,
        goodWithCats: undefined,
        energyLevel: 'medium',
        temperament: [],
      });
      setImages([]);
      setMaxOpenApplicationsInput('');
    }
    setErrors({});
    setOpenSections(INITIAL_OPEN_SECTIONS);
    setImageError(null);
  }, [pet, isOpen]);

  const handleInputChange = (field: string, value: unknown) => {
    setIsDirty(true);
    setFormData(prev => ({ ...prev, [field]: value }) as typeof prev);
    if (errors[field]) {
      setErrors(prev => ({ ...prev, [field]: '' }));
    }
  };

  // The breed lists differ per type, so a breed chosen for the old type is
  // not valid for the new one. Clear both rather than send a name the pets
  // service would reject.
  const handleTypeChange = (type: string) => {
    setIsDirty(true);
    setFormData(prev => ({ ...prev, type, breed: '', secondaryBreed: undefined }) as typeof prev);
  };

  const validateForm = () => {
    const newErrors: Record<string, string> = {};

    // ADS-646: only Name is required at the form level — backend additionally
    // requires type / gender / size / ageGroup, all of which the selects
    // default to sensible values. Everything else (breed, colour, descriptions,
    // behaviour flags, photos) is captured here but editable post-publish.
    if (!formData.name.trim()) {
      newErrors.name = 'Pet name is required';
    }

    if (
      (formData.ageYears || 0) < 0 ||
      (formData.ageMonths || 0) < 0 ||
      (formData.ageMonths || 0) > 11
    ) {
      newErrors.age = 'Please enter a valid age';
    }

    // Adoption fee: optional, but if provided must be a non-negative number
    // with up to 2 decimal places. Mirrors AdoptionFeeStringSchema in
    // lib.pets so the form rejects "free", "£150", "tbd", etc. (ADS-578).
    const adoptionFeeRaw = (formData.adoptionFee ?? '').trim();
    if (adoptionFeeRaw !== '' && !/^\d+(\.\d{1,2})?$/.test(adoptionFeeRaw)) {
      newErrors.adoptionFee =
        'Adoption fee must be a non-negative number with up to 2 decimal places';
    }

    if (!parseMaxOpenApplications(maxOpenApplicationsInput).valid) {
      newErrors.maxOpenApplications = 'Enter a whole number greater than 0, or leave blank';
    }

    setErrors(newErrors);
    const sectionsWithErrors = Object.keys(newErrors).flatMap(key =>
      SECTION_OF_ERROR[key] ? [SECTION_OF_ERROR[key]] : []
    );
    if (sectionsWithErrors.length > 0) {
      setOpenSections(prev => ({
        ...prev,
        ...Object.fromEntries(sectionsWithErrors.map(id => [id, true])),
      }));
    }
    return Object.keys(newErrors).length === 0;
  };

  // ADS-574: image upload helpers.
  //
  // Each selected file gets a placeholder UploadedImage in `uploading` state
  // appended synchronously. The upload runs asynchronously per-file (so a
  // failure on one doesn't block the others) and patches the matching row
  // by `localId` when it resolves. Submission only includes URLs from rows
  // in the `uploaded` state so in-flight or failed uploads never leak into
  // the create payload.
  const validateImageFile = (file: File): string | null => {
    if (!file.type.startsWith('image/')) {
      return `${file.name} is not a supported image type.`;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      const mb = (MAX_IMAGE_BYTES / 1024 / 1024).toFixed(0);
      return `${file.name} is too large. Maximum size is ${mb}MB.`;
    }
    return null;
  };

  const startUpload = (localId: string, file: File) => {
    uploadImage(file)
      .then(response => {
        setImages(prev =>
          prev.map(img =>
            img.localId === localId
              ? {
                  ...img,
                  status: 'uploaded',
                  url: response.url,
                  thumbnailUrl: response.thumbnail_url,
                }
              : img
          )
        );
      })
      .catch((error: unknown) => {
        console.error('Pet photo upload failed:', error);
        setImages(prev =>
          prev.map(img =>
            img.localId === localId
              ? { ...img, status: 'error', errorMessage: "This photo didn't upload." }
              : img
          )
        );
      });
  };

  // FileUpload reports the files it rejected (onError) just before it hands over the accepted
  // ones (onFilesSelect), synchronously in the same change event. Hold the rejection until that
  // event finishes so handleFilesSelected shows it instead of clearing it.
  const uploadRejectionRef = useRef<string | null>(null);
  const handleUploadRejected = (rawMessage: string) => {
    const message = explainRejection(rawMessage);
    uploadRejectionRef.current = message;
    setImageError(message);
    queueMicrotask(() => {
      uploadRejectionRef.current = null;
    });
  };

  const handleFilesSelected = (selected: File[]) => {
    setImageError(uploadRejectionRef.current);
    if (selected.length === 0) {
      return;
    }
    const remainingSlots = Math.max(0, MAX_IMAGES - images.length);
    const overflow = selected.length > remainingSlots;
    const toProcess = overflow ? selected.slice(0, remainingSlots) : selected;

    const newRows: UploadedImage[] = [];
    for (const file of toProcess) {
      const validation = validateImageFile(file);
      if (validation) {
        setImageError(validation);
        continue;
      }
      const localId = allocateLocalId();
      newRows.push({
        localId,
        filename: file.name,
        status: 'uploading',
        file,
      });
      startUpload(localId, file);
    }

    if (newRows.length > 0) {
      setIsDirty(true);
      setImages(prev => [...prev, ...newRows]);
    }

    if (overflow) {
      setImageError(`You can attach a maximum of ${MAX_IMAGES} images per pet.`);
    }
  };

  const retryUpload = (localId: string) => {
    const failed = images.find(img => img.localId === localId);
    if (!failed?.file) {
      return;
    }
    setImageError(null);
    setImages(prev =>
      prev.map(img =>
        img.localId === localId ? { ...img, status: 'uploading', errorMessage: undefined } : img
      )
    );
    startUpload(localId, failed.file);
  };

  const removeImage = (localId: string) => {
    setIsDirty(true);
    setImages(prev => prev.filter(img => img.localId !== localId));
    setImageError(null);
  };

  const moveToPrimary = (localId: string) => {
    setImages(prev => {
      const idx = prev.findIndex(img => img.localId === localId);
      if (idx <= 0) {
        return prev;
      }
      const next = prev.slice();
      const [moved] = next.splice(idx, 1);
      next.unshift(moved);
      return next;
    });
  };

  const reorderImages = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0) {
      return;
    }
    setImages(prev => {
      if (from >= prev.length || to >= prev.length) {
        return prev;
      }
      const next = prev.slice();
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) {
      return;
    }

    // UX P0/P1 #10: if any uploads errored, block submit and let the user
    // either retry or remove the failed entries explicitly. Previously we
    // silently dropped errored uploads, which made it look like the form
    // had saved fewer photos than the user thought.
    if (images.some(img => img.status === 'error')) {
      setImageError('Some photos did not upload. Try them again or remove them before saving.');
      return;
    }

    // Photos still uploading would be left out of the saved pet, so wait for them.
    if (images.some(img => img.status === 'uploading')) {
      setImageError('Photos are still uploading. Wait for them to finish before saving.');
      return;
    }

    // Only finalised uploads contribute to the submit payload — uploading /
    // errored slots are dropped silently (the user sees them as not-yet-
    // attached in the preview).
    const imageUrls = images
      .filter(
        (img): img is UploadedImage & { url: string } =>
          img.status === 'uploaded' && typeof img.url === 'string'
      )
      .map(img => img.url);

    // Only send the cap when it differs from what the pet already has, so
    // saving some other change never touches it. `null` removes the cap.
    const cap = parseMaxOpenApplications(maxOpenApplicationsInput).value;
    const capChange = cap === readMaxOpenApplications(pet) ? {} : { max_open_applications: cap };

    const payload: PetCreateData = {
      ...formData,
      images: imageUrls,
      ...capChange,
    };

    setIsSubmitting(true);
    try {
      await onSubmit(payload);
      onClose();
    } catch (error) {
      console.error('Error submitting pet form:', error);
      setErrors({
        submit: planLimitMessage(error) ?? 'Failed to save pet. Please try again.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const remainingSlots = Math.max(0, MAX_IMAGES - images.length);

  // Closing with typed-in changes would throw them away, so ask first.
  const requestClose = () => {
    if (isDirty && !isSubmitting) {
      setShowDiscardConfirm(true);
      return;
    }
    onClose();
  };

  const formActions = (
    <div className={isPhone ? styles.pinnedActions : styles.modalActions}>
      <Button type="button" variant="outline" onClick={requestClose} disabled={isSubmitting}>
        Cancel
      </Button>
      <Button
        type="submit"
        form={FORM_ID}
        variant="primary"
        disabled={isSubmitting || !formData.name.trim()}
      >
        {isSubmitting ? 'Saving...' : pet ? 'Update Pet' : 'Add Pet'}
      </Button>
    </div>
  );

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={requestClose}
        title={pet ? 'Edit Pet' : 'Add New Pet'}
        size="xl"
        closeOnEscape={!isSubmitting}
        closeOnOverlayClick={!isSubmitting}
        fullScreenOnPhones
        footer={isPhone ? formActions : undefined}
      >
        {!pet && (
          <p className={styles.minimalFieldsHint}>
            Only the pet&apos;s name is required to publish — type, gender, size and age group
            default to sensible values. You can fill in breed, photos, descriptions and behaviour
            details now or after publishing.
          </p>
        )}

        {pet && <PetApplicationCapacityPanel petId={pet.pet_id} />}

        <form id={FORM_ID} onSubmit={handleSubmit}>
          <div className={styles.formGrid}>
            <PetFormSection
              id="pet-section-basics"
              title="Basics"
              open={openSections.basics}
              onToggle={() => toggleSection('basics')}
            >
              <FormField label="Pet Name" htmlFor="name" required error={errors.name}>
                <Input
                  id="name"
                  type="text"
                  value={formData.name}
                  onChange={e => handleInputChange('name', e.target.value)}
                  placeholder="Enter pet's name"
                  aria-invalid={!!errors.name}
                />
              </FormField>

              <FormField label="Pet Type" required htmlFor="type">
                <SelectInput
                  data-testid="type"
                  options={PET_TYPE_OPTIONS}
                  value={formData.type}
                  onChange={next => handleTypeChange(selectedValue(next))}
                  fullWidth
                />
              </FormField>

              <BreedField
                id="breed"
                label="Primary Breed"
                emptyLabel="Not specified"
                value={formData.breed}
                breeds={breedsQuery.data}
                isLoading={breedsQuery.isLoading}
                isError={breedsQuery.isError}
                onChange={value => handleInputChange('breed', value)}
              />

              <BreedField
                id="secondaryBreed"
                label="Secondary Breed"
                emptyLabel="None"
                value={formData.secondaryBreed || ''}
                breeds={breedsQuery.data}
                isLoading={breedsQuery.isLoading}
                isError={breedsQuery.isError}
                onChange={value => handleInputChange('secondaryBreed', value)}
              />

              <FormField label="Age (Years)" htmlFor="ageYears">
                <Input
                  id="ageYears"
                  type="number"
                  min={0}
                  max={30}
                  value={formData.ageYears}
                  onChange={e => handleInputChange('ageYears', parseInt(e.target.value) || 0)}
                />
              </FormField>

              <FormField label="Age (Months)" htmlFor="ageMonths" error={errors.age}>
                <Input
                  id="ageMonths"
                  type="number"
                  min={0}
                  max={11}
                  value={formData.ageMonths}
                  onChange={e => handleInputChange('ageMonths', parseInt(e.target.value) || 0)}
                  aria-invalid={!!errors.age}
                />
              </FormField>

              <FormField label="Age Group" htmlFor="ageGroup">
                <SelectInput
                  data-testid="ageGroup"
                  options={AGE_GROUP_OPTIONS}
                  value={formData.ageGroup ?? 'adult'}
                  onChange={next => handleInputChange('ageGroup', selectedValue(next))}
                  fullWidth
                />
              </FormField>

              <FormField label="Gender" required htmlFor="gender">
                <SelectInput
                  data-testid="gender"
                  options={GENDER_OPTIONS}
                  value={formData.gender}
                  onChange={next => handleInputChange('gender', selectedValue(next))}
                  fullWidth
                />
              </FormField>

              <FormField label="Size" required htmlFor="size">
                <SelectInput
                  data-testid="size"
                  options={SIZE_OPTIONS}
                  value={formData.size}
                  onChange={next => handleInputChange('size', selectedValue(next))}
                  fullWidth
                />
              </FormField>

              <FormField label="Colour" htmlFor="color" error={errors.color}>
                <Input
                  id="color"
                  type="text"
                  value={formData.color}
                  onChange={e => handleInputChange('color', e.target.value)}
                  placeholder="Enter primary color"
                />
              </FormField>
            </PetFormSection>
            <PetFormSection
              id="pet-section-adoption"
              title="Adoption"
              open={openSections.adoption}
              onToggle={() => toggleSection('adoption')}
            >
              <FormField label="Adoption Fee" htmlFor="adoptionFee" error={errors.adoptionFee}>
                <div className={styles.currencyInputWrapper}>
                  <span className={styles.currencyAdornment} aria-hidden="true">
                    £
                  </span>
                  <Input
                    id="adoptionFee"
                    type="number"
                    min={0}
                    step={0.01}
                    inputMode="decimal"
                    value={formData.adoptionFee || ''}
                    onChange={e => handleInputChange('adoptionFee', e.target.value)}
                    placeholder="150.00"
                    aria-invalid={!!errors.adoptionFee}
                  />
                </div>
              </FormField>

              <FormField
                label="Most applications at once"
                description="Leave blank for no limit."
                htmlFor="maxOpenApplications"
                error={errors.maxOpenApplications}
              >
                <Input
                  id="maxOpenApplications"
                  type="number"
                  inputMode="numeric"
                  value={maxOpenApplicationsInput}
                  onChange={e => {
                    setIsDirty(true);
                    setMaxOpenApplicationsInput(e.target.value);
                    if (errors.maxOpenApplications) {
                      setErrors(prev => ({ ...prev, maxOpenApplications: '' }));
                    }
                  }}
                  aria-invalid={!!errors.maxOpenApplications}
                />
              </FormField>
            </PetFormSection>
            <PetFormSection
              id="pet-section-descriptions"
              title="Descriptions"
              open={openSections.descriptions}
              onToggle={() => toggleSection('descriptions')}
            >
              <div className={styles.formGroup({ fullWidth: true })}>
                <FormField
                  label="Short Description"
                  htmlFor="shortDescription"
                  error={errors.shortDescription}
                >
                  <TextArea
                    id="shortDescription"
                    value={formData.shortDescription || ''}
                    onChange={e => handleInputChange('shortDescription', e.target.value)}
                    placeholder="Brief description for listings (1-2 sentences)"
                    rows={2}
                  />
                </FormField>
              </div>

              <div className={styles.formGroup({ fullWidth: true })}>
                <FormField label="Long Description" htmlFor="longDescription">
                  <TextArea
                    id="longDescription"
                    value={formData.longDescription || ''}
                    onChange={e => handleInputChange('longDescription', e.target.value)}
                    placeholder="Detailed description of the pet's personality, history, and needs"
                    rows={4}
                  />
                </FormField>
              </div>
            </PetFormSection>
            <PetFormSection
              id="pet-section-photos"
              title="Photos"
              open={openSections.photos}
              onToggle={() => toggleSection('photos')}
            >
              <div className={styles.formGroup({ fullWidth: true })}>
                <FileUpload
                  label="Add Pet Photos"
                  multiple
                  fullWidth
                  size="sm"
                  accept={ACCEPTED_IMAGE_TYPES}
                  disabled={remainingSlots === 0}
                  placeholder="Choose photos, or drop them here"
                  onFilesSelect={handleFilesSelected}
                  onError={handleUploadRejected}
                />
                <div className={styles.imageHelper}>
                  JPG, PNG, WebP or GIF, up to 10MB each. You can add {remainingSlots} more (up to{' '}
                  {MAX_IMAGES}). The first photo is the one adopters see first; use the buttons to
                  change the order.
                </div>
                {imageError && <div className="error">{imageError}</div>}

                {images.length > 0 && (
                  <ul className={styles.imageList} aria-label="Attached pet photos">
                    {images.map((img, index) => {
                      const isPrimary = index === 0;
                      // ADS-1343: same http(s)-only / same-origin guard as PetCard —
                      // a stored image URL is untrusted until it clears this check.
                      const previewSrc = resolveFileUrl(img.thumbnailUrl ?? img.url);
                      return (
                        <li
                          key={img.localId}
                          className={styles.imageItem}
                          draggable={img.status === 'uploaded'}
                          onDragStart={() => setDragIndex(index)}
                          onDragOver={e => {
                            if (dragIndex === null) {
                              return;
                            }
                            e.preventDefault();
                          }}
                          onDrop={e => {
                            if (dragIndex === null) {
                              return;
                            }
                            e.preventDefault();
                            reorderImages(dragIndex, index);
                            setDragIndex(null);
                          }}
                          onDragEnd={() => setDragIndex(null)}
                        >
                          <div className={styles.imageThumbWrapper}>
                            {previewSrc ? (
                              <img
                                className={styles.imageThumb}
                                src={previewSrc}
                                alt={img.filename}
                              />
                            ) : (
                              <div className={styles.imageThumbPlaceholder} aria-hidden="true" />
                            )}
                            {isPrimary && <span className={styles.primaryBadge}>First</span>}
                          </div>
                          <div className={styles.imageMeta}>
                            <span className={styles.imageFilename} title={img.filename}>
                              {img.filename}
                            </span>
                            {img.status === 'uploading' && (
                              <span className={styles.imageStatus}>Uploading...</span>
                            )}
                            {img.status === 'error' && (
                              <span className={styles.imageStatusError}>
                                {img.errorMessage ?? "This photo didn't upload."}
                              </span>
                            )}
                          </div>
                          <div className={styles.imageActions}>
                            <button
                              type="button"
                              onClick={() => moveToPrimary(img.localId)}
                              disabled={isPrimary || img.status !== 'uploaded'}
                              aria-label={`Make first: ${img.filename}`}
                            >
                              Make first
                            </button>
                            {/* Keyboard-accessible reorder controls — the drag handlers
                              above are mouse-only, so AT users need explicit buttons. */}
                            <button
                              type="button"
                              onClick={() => reorderImages(index, index - 1)}
                              disabled={index === 0 || img.status !== 'uploaded'}
                              aria-label={`Move up: ${img.filename}`}
                            >
                              Move up
                            </button>
                            <button
                              type="button"
                              onClick={() => reorderImages(index, index + 1)}
                              disabled={index === images.length - 1 || img.status !== 'uploaded'}
                              aria-label={`Move down: ${img.filename}`}
                            >
                              Move down
                            </button>
                            {img.status === 'error' && img.file && (
                              <button
                                type="button"
                                onClick={() => retryUpload(img.localId)}
                                aria-label={`Try again: ${img.filename}`}
                              >
                                Try again
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => removeImage(img.localId)}
                              aria-label={`Remove image: ${img.filename}`}
                            >
                              Remove
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </PetFormSection>
            <PetFormSection
              id="pet-section-behaviour"
              title="Behaviour and health"
              open={openSections.behaviour}
              onToggle={() => toggleSection('behaviour')}
            >
              <FormField label="Energy Level" htmlFor="energyLevel">
                <SelectInput
                  data-testid="energyLevel"
                  options={ENERGY_LEVEL_OPTIONS}
                  value={formData.energyLevel ?? 'medium'}
                  onChange={next => handleInputChange('energyLevel', selectedValue(next))}
                  fullWidth
                />
              </FormField>

              <div className={styles.checkboxRow}>
                <CheckboxInput
                  id="specialNeeds"
                  label="Special Needs"
                  checked={formData.specialNeeds}
                  onChange={e => handleInputChange('specialNeeds', e.target.checked)}
                />
                <CheckboxInput
                  id="houseTrained"
                  label="House Trained"
                  checked={formData.houseTrained}
                  onChange={e => handleInputChange('houseTrained', e.target.checked)}
                />
              </div>

              {TRI_STATE_FIELDS.map(({ field, label }) => (
                <FormField key={field} label={label} htmlFor={field}>
                  <SelectInput
                    data-testid={field}
                    options={TRI_STATE_OPTIONS}
                    value={triStateValue(formData[field])}
                    onChange={next => handleInputChange(field, parseTriState(selectedValue(next)))}
                    fullWidth
                  />
                </FormField>
              ))}
            </PetFormSection>
          </div>

          {errors.submit && <div className={styles.submitError}>{errors.submit}</div>}

          {!isPhone && formActions}
        </form>
      </Modal>

      <Modal
        isOpen={showDiscardConfirm}
        onClose={() => setShowDiscardConfirm(false)}
        title="Discard changes?"
        size="sm"
      >
        <p>You have unsaved changes to this pet. If you close now they will be lost.</p>
        <div className={styles.modalActions}>
          <Button type="button" variant="outline" onClick={() => setShowDiscardConfirm(false)}>
            Keep editing
          </Button>
          <Button type="button" variant="danger" onClick={onClose}>
            Discard changes
          </Button>
        </div>
      </Modal>
    </>
  );
};

export default PetFormModal;
