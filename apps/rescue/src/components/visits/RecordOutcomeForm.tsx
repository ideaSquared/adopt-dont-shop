import React, { useState } from 'react';
import { Alert, Button, FormField, SelectInput, TextArea } from '@adopt-dont-shop/lib.components';
import type { RecordedOutcome, VisitOutcome } from '../../services/myVisitService';
import type { VisitType } from '../../services/visitSlotService';
import { isVisitOutcome, visitOutcomeOptions } from '../../utils/visits';
import * as styles from './visits.css';

const NOTES_MAX = 2000;

type RecordOutcomeFormProps = {
  visitId: string;
  visitType: VisitType;
  isSaving: boolean;
  /** Why the last attempt failed. */
  error: string | null;
  onSubmit: (recorded: RecordedOutcome) => void;
  onCancel: () => void;
};

type FormErrors = { outcome?: string; notes?: string };

/** What a checker found. Staff read it on the application and make the decision. */
export const RecordOutcomeForm: React.FC<RecordOutcomeFormProps> = ({
  visitId,
  visitType,
  isSaving,
  error,
  onSubmit,
  onCancel,
}) => {
  const [outcome, setOutcome] = useState<VisitOutcome | ''>('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const outcomeNotes = notes.trim();
    if (outcome === '' || outcomeNotes === '') {
      setErrors({
        outcome: outcome === '' ? 'Choose an outcome' : undefined,
        notes: outcomeNotes === '' ? 'Say what you found' : undefined,
      });
      return;
    }
    setErrors({});
    onSubmit({ outcome, outcomeNotes });
  };

  return (
    <form className={styles.form} onSubmit={handleSubmit} noValidate>
      {error && <Alert variant="error">{error}</Alert>}
      <SelectInput
        label="Outcome"
        required
        value={outcome}
        placeholder="Select an outcome"
        options={visitOutcomeOptions(visitType)}
        error={errors.outcome}
        onChange={value =>
          setOutcome(typeof value === 'string' && isVisitOutcome(value) ? value : '')
        }
        fullWidth
      />
      <FormField
        label="What you found"
        htmlFor={`outcome-notes-${visitId}`}
        required
        error={errors.notes}
        description="Only the rescue's staff see this."
      >
        <TextArea
          id={`outcome-notes-${visitId}`}
          value={notes}
          maxLength={NOTES_MAX}
          rows={4}
          onChange={e => setNotes(e.target.value)}
          aria-invalid={Boolean(errors.notes)}
        />
      </FormField>
      <div className={styles.actions}>
        <Button type="submit" disabled={isSaving}>
          {isSaving ? 'Saving…' : 'Save outcome'}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel} disabled={isSaving}>
          Cancel
        </Button>
      </div>
    </form>
  );
};
