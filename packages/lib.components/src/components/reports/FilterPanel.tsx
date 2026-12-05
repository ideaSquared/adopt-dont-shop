import React from 'react';

import * as styles from './FilterPanel.css';

/**
 * ADS-105: Compact filter bar for the builder.
 *
 * Edits the report's `filters` block. Date range and groupBy only —
 * rescueId is implicit from the user's affiliation in app.rescue and
 * exposed as an explicit picker only in app.admin (passed as
 * `extraFields`).
 */

export type FilterPanelValue = {
  startDate?: Date;
  endDate?: Date;
  groupBy?: 'day' | 'week' | 'month';
  rescueId?: string;
};

export type FilterPanelProps = {
  value: FilterPanelValue;
  onChange: (next: FilterPanelValue) => void;
  /** Slot for app-specific filters (e.g. rescue picker on admin). */
  extraFields?: React.ReactNode;
};

const formatDateForInput = (d: Date | undefined): string => (d ? d.toISOString().slice(0, 10) : '');

export const FilterPanel: React.FC<FilterPanelProps> = ({ value, onChange, extraFields }) => {
  const update = (patch: Partial<FilterPanelValue>): void => {
    onChange({ ...value, ...patch });
  };
  return (
    <div className={styles.row} data-testid='filter-panel'>
      <label>
        <span className={styles.label}>From</span>
        <input
          type='date'
          className={styles.input}
          value={formatDateForInput(value.startDate)}
          onChange={e =>
            update({ startDate: e.target.value ? new Date(e.target.value) : undefined })
          }
        />
      </label>
      <label>
        <span className={styles.label}>To</span>
        <input
          type='date'
          className={styles.input}
          value={formatDateForInput(value.endDate)}
          onChange={e => update({ endDate: e.target.value ? new Date(e.target.value) : undefined })}
        />
      </label>
      <label>
        <span className={styles.label}>Group by</span>
        <select
          className={styles.input}
          value={value.groupBy ?? ''}
          onChange={e =>
            update({
              groupBy: (e.target.value || undefined) as 'day' | 'week' | 'month' | undefined,
            })
          }
        >
          <option value=''>—</option>
          <option value='day'>Day</option>
          <option value='week'>Week</option>
          <option value='month'>Month</option>
        </select>
      </label>
      {extraFields}
    </div>
  );
};
