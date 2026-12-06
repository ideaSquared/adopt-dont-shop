import { z } from 'zod';

import { cleanupFor } from './cleanup';
import { findLogins, LoginSchema } from './logins';

// What this tool remembers about the accounts it created, per viewer, so they can be signed in to
// and removed later. The logins keep their passwords, in this browser only: they are throwaway demo
// accounts on dev or staging, and signing in again later is the point. Records saved before the
// logins were kept have only `emails`.
export const CreatedRecordSchema = z.object({
  id: z.string(),
  label: z.string(),
  createdAt: z.string(),
  emails: z.array(z.string()),
  logins: z.array(LoginSchema).default([]),
  cleanup: z.object({ command: z.string(), args: z.record(z.string(), z.string()) }).nullable(),
});
export type CreatedRecord = z.infer<typeof CreatedRecordSchema>;

// The record kept for one recipe run: its logins and the command that undoes it.
export const recordFor = (
  command: string,
  label: string,
  args: Record<string, unknown>,
  result: unknown
): CreatedRecord => {
  const logins = findLogins(result);
  return {
    id: crypto.randomUUID(),
    label,
    createdAt: new Date().toISOString(),
    emails: logins.map(login => login.email),
    logins,
    cleanup: cleanupFor(command, args, result),
  };
};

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
