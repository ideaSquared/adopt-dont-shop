/**
 * What the app container published at start-up in `/runtime-config.js`
 * (scripts/app-runtime-config.sh): the deployed git SHA and the deploy
 * environment. Runtime, not build-time, because app images are reused across
 * commits, so only the running container knows which deploy it belongs to.
 */
export type RuntimeConfig = {
  /** The deployed commit SHA — the same release the backend services report. */
  release?: string;
  /** `staging` or `production`. */
  environment?: string;
};

const GLOBAL_KEY = '__ADS_RUNTIME__';

const stringField = (value: object, key: 'release' | 'environment'): string | undefined => {
  const field: unknown = key in value ? Reflect.get(value, key) : undefined;
  return typeof field === 'string' && field !== '' ? field : undefined;
};

/**
 * Read the runtime config from the page. Empty on the dev server and in
 * tests, where nothing is published; callers fall back to their own defaults.
 */
export const runtimeConfig = (source: object = globalThis): RuntimeConfig => {
  const published: unknown = GLOBAL_KEY in source ? Reflect.get(source, GLOBAL_KEY) : undefined;
  if (published === null || typeof published !== 'object') {
    return {};
  }
  const release = stringField(published, 'release');
  const environment = stringField(published, 'environment');
  return {
    ...(release ? { release } : {}),
    ...(environment ? { environment } : {}),
  };
};
