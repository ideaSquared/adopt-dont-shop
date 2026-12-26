import React, { useState } from 'react';
import { Button } from '@adopt-dont-shop/lib.components';
import type { StaffMember } from '../../../services/staffService';
import type { HomeVisit } from '../../../types/applications';
import * as styles from '../ApplicationReview.css';
import { canSaveVisitDetails, visitDetailsOf, type VisitDetails } from './visitDetails';
import { VisitDetailsFields } from './VisitDetailsFields';

type ChangeVisitDetailsFormProps = {
  visit: HomeVisit;
  staff: StaffMember[];
  staffLoading: boolean;
  isSaving: boolean;
  onSave: (details: VisitDetails) => void;
  onCancel: () => void;
};

/** Changes who does an open visit and how it happens. The visit type cannot change. */
export const ChangeVisitDetailsForm: React.FC<ChangeVisitDetailsFormProps> = ({
  visit,
  staff,
  staffLoading,
  isSaving,
  onSave,
  onCancel,
}) => {
  const [values, setValues] = useState<VisitDetails>(() => visitDetailsOf(visit));

  return (
    <div className={styles.rescheduleForm}>
      <h5 className={styles.rescheduleTitle}>Change Visit Details</h5>
      <VisitDetailsFields
        idPrefix={`change-visit-${visit.id}`}
        values={values}
        onChange={changes => setValues(prev => ({ ...prev, ...changes }))}
        staff={staff}
        staffLoading={staffLoading}
      />
      <div className={styles.formActions}>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button onClick={() => onSave(values)} disabled={!canSaveVisitDetails(values) || isSaving}>
          {isSaving ? 'Saving...' : 'Save Details'}
        </Button>
      </div>
    </div>
  );
};
