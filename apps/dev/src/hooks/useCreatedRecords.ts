import { useRef, useState } from 'react';

import { loadCreated, saveCreated, type CreatedRecord } from '../utils/created-store';

export const useCreatedRecords = (environment: string) => {
  const [records, setRecords] = useState<CreatedRecord[]>(() =>
    loadCreated(environment, window.localStorage)
  );

  // Removals can run back to back from one async loop, so each must start from the latest list,
  // not the one captured when its handler was created.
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
