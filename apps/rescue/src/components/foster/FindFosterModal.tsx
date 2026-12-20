import React, { useState } from 'react';
import {
  Alert,
  Button,
  FormField,
  Input,
  Modal,
  SelectInput,
  TextArea,
} from '@adopt-dont-shop/lib.components';
import type { Pet } from '@adopt-dont-shop/lib.pets';
import { useFosterMatchCount, useSendFosterRequest } from '../../hooks/useFosterRequests';
import type { FosterMatchCriteria, FosterRequest } from '../../services/fosterRequestService';
import * as styles from './FindFosterModal.css';

const MESSAGE_MAX = 1000;

// The rescue service checks `neededBy` against today in UTC, so the form does too.
const todayUtc = (): string => new Date().toISOString().slice(0, 10);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

type FindFosterValues = { petId: string; neededBy: string; message: string };
type FindFosterErrors = Partial<Record<keyof FindFosterValues, string>>;

const neededByError = (neededBy: string): string | undefined => {
  if (!ISO_DAY.test(neededBy)) {
    return 'Choose the day the foster is needed from';
  }
  return neededBy < todayUtc() ? 'Choose today or a later day' : undefined;
};

const messageError = (message: string): string | undefined => {
  if (message.trim().length === 0) {
    return 'Write a message to the fosters';
  }
  return message.trim().length > MESSAGE_MAX
    ? `Keep the message to ${MESSAGE_MAX} characters`
    : undefined;
};

// The app has no Zod; the rescue service validates again.
const validate = (values: FindFosterValues): FindFosterErrors => ({
  petId: values.petId ? undefined : 'Choose a pet',
  neededBy: neededByError(values.neededBy),
  message: messageError(values.message),
});

const criteriaFor = (pet: Pet | undefined, neededBy: string): FosterMatchCriteria | null =>
  pet?.type && pet.size && ISO_DAY.test(neededBy)
    ? { species: pet.type, size: pet.size, neededBy }
    : null;

const fosterCount = (count: number): string => (count === 1 ? '1 foster' : `${count} fosters`);

type MatchPreviewProps = {
  rescueId: string | null;
  pet: Pet | undefined;
  neededBy: string;
};

/** The matching count staff see before sending. Announced politely as it changes. */
const MatchPreview: React.FC<MatchPreviewProps> = ({ rescueId, pet, neededBy }) => {
  const criteria = criteriaFor(pet, neededBy);
  const query = useFosterMatchCount(rescueId, criteria);

  const text = ((): string => {
    if (!pet) {
      return 'Choose a pet to see how many fosters match.';
    }
    if (!pet.type || !pet.size) {
      return `${pet.name} needs a type and a size before you can ask fosters.`;
    }
    if (!criteria) {
      return 'Choose a day to see how many fosters match.';
    }
    if (query.isError) {
      return 'Could not count the matching fosters. You can still send the request.';
    }
    if (query.isPending) {
      return 'Counting matching fosters…';
    }
    if (query.data === 0) {
      return 'No fosters match right now. A request sent now reaches nobody but still counts towards the 5 a day.';
    }
    return `${fosterCount(query.data)} match${query.data === 1 ? 'es' : ''} this pet on that day. Fosters already asked twice in the last 24 hours are skipped.`;
  })();

  return (
    <p className={styles.preview} role="status" aria-live="polite">
      {text}
    </p>
  );
};

type FindFosterModalProps = {
  isOpen: boolean;
  onClose: () => void;
  rescueId: string | null;
  pets: Pet[];
  /** Pre-selects a pet, e.g. from `/foster?petId=…`. */
  initialPetId?: string;
  onSent: (request: FosterRequest) => void;
};

/**
 * "Find a foster" (#1926): staff choose a pet and a day, see how many fosters match, and send
 * the rescue's matching fosters a request. Replies show on the Requests tab.
 */
const FindFosterModal: React.FC<FindFosterModalProps> = ({
  isOpen,
  onClose,
  rescueId,
  pets,
  initialPetId,
  onSent,
}) => {
  const [values, setValues] = useState<FindFosterValues>(() => ({
    petId: initialPetId ?? '',
    neededBy: todayUtc(),
    message: '',
  }));
  const [errors, setErrors] = useState<FindFosterErrors>({});
  const [sendError, setSendError] = useState<string | null>(null);
  const sendMutation = useSendFosterRequest();

  const pet = pets.find(p => p.pet_id === values.petId);
  const petReady = Boolean(pet?.type && pet.size);

  const update = (field: keyof FindFosterValues, value: string) => {
    setValues(v => ({ ...v, [field]: value }));
    if (errors[field]) {
      setErrors(prev => ({ ...prev, [field]: undefined }));
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const found = validate(values);
    if (Object.values(found).some(Boolean)) {
      setErrors(found);
      return;
    }
    if (!rescueId) {
      setSendError('Your account is not associated with a rescue.');
      return;
    }
    setErrors({});
    setSendError(null);
    try {
      const request = await sendMutation.mutateAsync({
        rescueId,
        petId: values.petId,
        neededBy: values.neededBy,
        message: values.message.trim(),
      });
      setValues({ petId: '', neededBy: todayUtc(), message: '' });
      onSent(request);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Failed to send the request');
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Find a foster">
      <form onSubmit={handleSubmit} className={styles.form} noValidate>
        <p className={styles.intro}>
          Ask your available fosters who take this kind of pet whether they can have it. You choose
          who to assign from the replies.
        </p>
        {sendError && <Alert variant="error">{sendError}</Alert>}
        <FormField label="Pet" htmlFor="find-foster-pet" required error={errors.petId}>
          <SelectInput
            data-testid="find-foster-pet"
            options={[
              { value: '', label: pets.length === 0 ? 'No pets in your rescue' : 'Select a pet' },
              ...pets.map(p => ({
                value: p.pet_id,
                label: `${p.name} (${p.breed ?? 'unknown breed'})`,
              })),
            ]}
            value={values.petId}
            onChange={next => update('petId', typeof next === 'string' ? next : '')}
            required
            fullWidth
          />
        </FormField>
        <FormField
          label="Needed from"
          htmlFor="find-foster-needed-by"
          required
          error={errors.neededBy}
        >
          <Input
            id="find-foster-needed-by"
            type="date"
            min={todayUtc()}
            value={values.neededBy}
            onChange={e => update('neededBy', e.target.value)}
            aria-invalid={Boolean(errors.neededBy)}
          />
        </FormField>
        <FormField
          label="Message to fosters"
          htmlFor="find-foster-message"
          required
          error={errors.message}
        >
          <TextArea
            id="find-foster-message"
            value={values.message}
            maxLength={MESSAGE_MAX}
            onChange={e => update('message', e.target.value)}
            aria-invalid={Boolean(errors.message)}
          />
        </FormField>
        <MatchPreview rescueId={rescueId} pet={pet} neededBy={values.neededBy} />
        <div className={styles.actions}>
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={sendMutation.isPending || (pet !== undefined && !petReady)}
          >
            {sendMutation.isPending ? 'Sending…' : 'Send request'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default FindFosterModal;
