import { useRef, useState } from 'react';

import { loadCreated, saveCreated, type CreatedRecord } from '../utils/created-store';

export const useCreatedRecords = (environment: string) => {
  const [records, setRecords] = useState<CreatedRecord[]>(() =>
    loadCreated(environment, window.localStorage)
  );

  // Records can be added (a scenario's steps) or removed (Remove everything) back to back in one
  // async loop, so each change starts from the latest list, not this render's.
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
