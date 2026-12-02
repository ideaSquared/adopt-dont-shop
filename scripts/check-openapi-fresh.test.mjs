import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ARTIFACTS, findStaleArtifacts } from './check-openapi-fresh.mjs';

let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'openapi-fresh-test-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const write = (name, content) => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};

describe('check-openapi-fresh', () => {
  it('passes when the committed spec matches a fresh generation', () => {
    const committed = write('gateway.json', '{"openapi":"3.0.3"}\n');
    const fresh = write('fresh.json', '{"openapi":"3.0.3"}\n');

    expect(findStaleArtifacts([{ committed, fresh }])).toEqual([]);
  });

  it('flags a committed spec that no longer matches the gateway', () => {
    const committed = write('gateway.json', '{"paths":{}}\n');
    const fresh = write('fresh.json', '{"paths":{"/api/v1/pets":{}}}\n');

    expect(findStaleArtifacts([{ committed, fresh }])).toEqual([committed]);
  });

  it('flags a committed spec that is missing altogether', () => {
    const fresh = write('fresh.json', '{}\n');

    expect(findStaleArtifacts([{ committed: join(dir, 'absent.json'), fresh }])).toEqual([
      join(dir, 'absent.json'),
    ]);
  });

  it('guards the spec and the client types generated from it, spec first', () => {
    expect(ARTIFACTS.map(a => a.committed)).toEqual([
      expect.stringMatching(/packages\/lib\.api\/openapi\/gateway\.json$/),
      expect.stringMatching(/packages\/lib\.api\/src\/generated\/gateway-api\.ts$/),
    ]);
  });
});
