import { useState } from 'react';

import { loadCreated, saveCreated, type CreatedRecord } from '../utils/created-store';

export const useCreatedRecords = (environment: string) => {
  const [records, setRecords] = useState<CreatedRecord[]>(() =>
    loadCreated(environment, window.localStorage)
  );

  const update = (next: CreatedRecord[]) => {
    setRecords(next);
    saveCreated(environment, next, window.localStorage);
  };

  return {
    records,
    add: (record: CreatedRecord) => update([record, ...records]),
    remove: (id: string) => update(records.filter(record => record.id !== id)),
  };
};
