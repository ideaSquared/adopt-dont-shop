import React from 'react';
import { FormField, Input, SelectInput } from '@adopt-dont-shop/lib.components';
import type { StaffMember } from '../../../services/staffService';
import {
  checkerName,
  staffName,
  VIDEO_LINK_MAX,
  videoLinkError,
  VISIT_MODE_OPTIONS,
} from '../../../utils/visits';
import * as styles from '../ApplicationReview.css';
import type { VisitDetails } from './visitDetails';

type VisitDetailsFieldsProps = {
  /** Keeps the field ids unique when more than one form is open. */
  idPrefix: string;
  values: VisitDetails;
  onChange: (changes: Partial<VisitDetails>) => void;
  staff: StaffMember[];
  staffLoading: boolean;
};

const checkerOptions = (staff: StaffMember[], assignedStaff: string) => {
  const options = staff.map(member => ({
    value: member.userId,
    label: member.title ? `${staffName(member)} - ${member.title}` : staffName(member),
  }));
  const isListed = assignedStaff === '' || staff.some(member => member.userId === assignedStaff);
  return isListed
    ? options
    : [{ value: assignedStaff, label: checkerName(staff, assignedStaff) }, ...options];
};

/** How the visit happens, the link when it is a video call, and who does it. */
export const VisitDetailsFields: React.FC<VisitDetailsFieldsProps> = ({
  idPrefix,
  values,
  onChange,
  staff,
  staffLoading,
}) => {
  const linkError = videoLinkError(values.videoLink);

  return (
    <>
      <div className={styles.formRow}>
        <div className={styles.formGroup}>
          <SelectInput
            label="How"
            value={values.mode}
            onChange={value => onChange({ mode: value === 'video' ? 'video' : 'in_person' })}
            options={VISIT_MODE_OPTIONS}
            fullWidth
          />
        </div>
        <div className={styles.formGroup}>
          <SelectInput
            label="Checker"
            value={values.assignedStaff}
            onChange={value => onChange({ assignedStaff: typeof value === 'string' ? value : '' })}
            disabled={staffLoading}
            placeholder={staffLoading ? 'Loading staff...' : 'Select a staff member or volunteer'}
            options={checkerOptions(staff, values.assignedStaff)}
            fullWidth
          />
        </div>
      </div>
      {values.mode === 'video' && (
        <div className={styles.formRow}>
          <div className={styles.formGroup}>
            <FormField
              label="Video call link"
              htmlFor={`${idPrefix}-video-link`}
              required
              error={linkError}
              description="The adopter sees this link. It must start with https://."
            >
              <Input
                id={`${idPrefix}-video-link`}
                type="url"
                inputMode="url"
                maxLength={VIDEO_LINK_MAX}
                value={values.videoLink}
                onChange={e => onChange({ videoLink: e.target.value })}
                aria-invalid={Boolean(linkError)}
              />
            </FormField>
          </div>
        </div>
      )}
    </>
  );
};
