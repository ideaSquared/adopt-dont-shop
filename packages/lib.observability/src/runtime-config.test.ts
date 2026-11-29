import { describe, expect, it } from 'vitest';
import { runtimeConfig } from './runtime-config';

const SHA = '0123456789abcdef0123456789abcdef01234567';

describe('runtimeConfig', () => {
  it('reads the release and environment the container published', () => {
    const source = { __ADS_RUNTIME__: { release: SHA, environment: 'staging' } };

    expect(runtimeConfig(source)).toEqual({ release: SHA, environment: 'staging' });
  });

  it('is empty when nothing was published (dev server, tests)', () => {
    expect(runtimeConfig({})).toEqual({});
  });

  it('drops values that were left unset', () => {
    const source = { __ADS_RUNTIME__: { release: null, environment: null } };

    expect(runtimeConfig(source)).toEqual({});
  });

  it('keeps whichever value was published when the other is missing', () => {
    expect(runtimeConfig({ __ADS_RUNTIME__: { environment: 'production' } })).toEqual({
      environment: 'production',
    });
  });

  it('ignores anything that is not a string', () => {
    expect(runtimeConfig({ __ADS_RUNTIME__: 'nope' })).toEqual({});
    expect(runtimeConfig({ __ADS_RUNTIME__: { release: 42, environment: {} } })).toEqual({});
  });

  it('reads from the page by default', () => {
    expect(runtimeConfig()).toEqual({});
  });
});
