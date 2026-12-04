import { describe, expect, it } from 'vitest';

import { devStackRefusal } from './dev-stack-guard';

describe('devStackRefusal', () => {
  it('refuses to run against the dev stack gateway', () => {
    expect(devStackRefusal('http://localhost:4000', {})).toMatch(/pnpm e2e:isolated/);
    expect(devStackRefusal('http://127.0.0.1:4000/', {})).toMatch(/E2E_ALLOW_DEV_STACK=true/);
  });

  it('allows the dev stack when the run opts in', () => {
    expect(devStackRefusal('http://localhost:4000', { E2E_ALLOW_DEV_STACK: 'true' })).toBeNull();
  });

  it('allows the isolated stack and any other gateway', () => {
    expect(devStackRefusal('http://localhost:14000', {})).toBeNull();
    expect(devStackRefusal('https://api.staging.example', {})).toBeNull();
  });
});
