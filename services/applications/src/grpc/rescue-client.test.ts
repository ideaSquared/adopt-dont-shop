// Behaviour of the applications rescue-client: transient failures are retried, real errors are not.
// Each test binds a real @grpc/grpc-js Server to 127.0.0.1:0.
import { Metadata, Server, ServerCredentials, status, type ServiceError } from '@grpc/grpc-js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RescueV1 } from '@adopt-dont-shop/proto';

import { createRescueClient } from './rescue-client.js';

const serviceError = (code: number): ServiceError =>
  Object.assign(new Error('boom'), { code, details: 'boom', metadata: new Metadata() });

describe('createRescueClient (applications)', () => {
  let server: Server;
  beforeEach(() => {
    server = new Server();
  });
  afterEach(async () => {
    await new Promise<void>(resolve => server.tryShutdown(() => resolve()));
  });

  const start = async (
    get: (cb: (err: unknown, res: unknown) => void) => void
  ): Promise<string> => {
    // Only Get is exercised; the rest of the service definition is irrelevant here.
    server.addService(RescueV1.RescueServiceService, {
      get: (_call: unknown, cb: (err: unknown, res: unknown) => void) => get(cb),
    } as never);
    const port = await new Promise<number>((resolve, reject) => {
      server.bindAsync('127.0.0.1:0', ServerCredentials.createInsecure(), (err, p) =>
        err ? reject(err) : resolve(p)
      );
    });
    return `127.0.0.1:${port}`;
  };

  it('retries UNAVAILABLE and resolves on the next attempt', async () => {
    let calls = 0;
    const address = await start(cb => {
      calls += 1;
      if (calls === 1) {
        cb(serviceError(status.UNAVAILABLE), null);
        return;
      }
      cb(null, { rescue: undefined });
    });
    const client = createRescueClient({ address, deadlineMs: 2_000, maxRetries: 2 });

    await expect(client.getRescue({ rescueId: 'r' }, new Metadata())).resolves.toEqual({});
    expect(calls).toBe(2);
    client.close();
  });

  it('does not retry NOT_FOUND', async () => {
    let calls = 0;
    const address = await start(cb => {
      calls += 1;
      cb(serviceError(status.NOT_FOUND), null);
    });
    const client = createRescueClient({ address, deadlineMs: 2_000, maxRetries: 2 });

    await expect(client.getRescue({ rescueId: 'r' }, new Metadata())).rejects.toMatchObject({
      code: status.NOT_FOUND,
    });
    expect(calls).toBe(1);
    client.close();
  });
});
