import { useRef, useState } from 'react';

import { loadCreated, saveCreated, type CreatedRecord } from '../utils/created-store';

export const useCreatedRecords = (environment: string) => {
  const [records, setRecords] = useState<CreatedRecord[]>(() =>
    loadCreated(environment, window.localStorage)
  );

  // The latest list, so several records added in one run (a scenario's steps) each build on the
  // one before rather than on this render's list.
  const latest = useRef(records);

  const update = (next: CreatedRecord[]) => {
    latest.current = next;
    setRecords(next);
    saveCreated(environment, next, window.localStorage);
  };

  return {
    records,
    add: (record: CreatedRecord) => update([record, ...latest.current]),
    remove: (id: string) => update(latest.current.filter(record => record.id !== id)),
  };
};
