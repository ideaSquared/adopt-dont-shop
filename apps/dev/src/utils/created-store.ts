import { z } from 'zod';

// What this tool remembers about the accounts it created, per viewer, so they can be removed
// later. Passwords are never stored: they are shown once, in the recipe's result.
export const CreatedRecordSchema = z.object({
  id: z.string(),
  label: z.string(),
  createdAt: z.string(),
  emails: z.array(z.string()),
  cleanup: z.object({ command: z.string(), args: z.record(z.string(), z.string()) }).nullable(),
});
export type CreatedRecord = z.infer<typeof CreatedRecordSchema>;

const storageKey = (environment: string): string => `ads-dev:created:${environment}`;

// Browser storage can be missing or refuse access (private windows, blocked site data), so a
// failure reads as an empty list and a write that fails is dropped.
export const loadCreated = (environment: string, storage: Storage): CreatedRecord[] => {
  try {
    const parsed = z
      .array(CreatedRecordSchema)
      .safeParse(JSON.parse(storage.getItem(storageKey(environment)) ?? '[]'));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
};

export const saveCreated = (
  environment: string,
  records: readonly CreatedRecord[],
  storage: Storage
): void => {
  try {
    storage.setItem(storageKey(environment), JSON.stringify(records));
  } catch {
    // Not stored: the list lasts until the page is reloaded.
  }
};
