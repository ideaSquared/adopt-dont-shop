import { Metadata } from '@grpc/grpc-js';
import { describe, expect, it } from 'vitest';

import { extractRequestIdFromMetadata } from './grpc-instrumentation.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const metadataWith = (id: string): Metadata => {
  const m = new Metadata();
  m.set('x-request-id', id);
  return m;
};

describe('extractRequestIdFromMetadata', () => {
  it('reuses the request id the gateway forwarded', () => {
    expect(extractRequestIdFromMetadata(metadataWith('3f1c2a9e-8b7d-4c6e-9f0a-1b2c3d4e5f60'))).toBe(
      '3f1c2a9e-8b7d-4c6e-9f0a-1b2c3d4e5f60'
    );
  });

  it('mints a fresh UUID when the metadata carries free text instead of an id', () => {
    expect(extractRequestIdFromMetadata(metadataWith('someone@example.com'))).toMatch(UUID);
  });

  it('mints a fresh UUID when there is no request id', () => {
    expect(extractRequestIdFromMetadata(new Metadata())).toMatch(UUID);
  });
});
