// Service-to-service gRPC client for service.auth.
//
// The reference request emails (#1937, #1938) name the adopter's first name. The application form
// does not ask for a name, so it is read from the account at send time through
// AuthService.GetUserName; nothing is copied into this schema, so there is nothing more to erase.
//
// Only the first name is handed on: the referee is a third party, so the surname stops here.
//
// No retry: staff can press send again, and the reminder job runs again within the hour.

import { credentials, status, type CallOptions, type Metadata } from '@grpc/grpc-js';

import { AuthV1, type GetUserNameResponse } from '@adopt-dont-shop/proto';

export type AuthClient = {
  // Empty when the account is gone or has no first name.
  getFirstName(userId: string, metadata: Metadata): Promise<string>;
  close(): void;
};

export type CreateAuthClientOptions = {
  address: string;
  // Per-call deadline in milliseconds, so a hung auth service fails fast with DEADLINE_EXCEEDED.
  deadlineMs?: number;
};

const DEFAULT_DEADLINE_MS = 5_000;

export const createAuthClient = (opts: CreateAuthClientOptions): AuthClient => {
  const stub = new AuthV1.AuthServiceClient(opts.address, credentials.createInsecure());
  const deadlineMs = opts.deadlineMs ?? DEFAULT_DEADLINE_MS;

  return {
    getFirstName: (userId, metadata) =>
      new Promise<string>((resolve, reject) => {
        const options: Partial<CallOptions> = { deadline: new Date(Date.now() + deadlineMs) };
        stub.getUserName({ userId }, metadata, options, (err, res: GetUserNameResponse) => {
          if (err === null) {
            resolve(res.firstName);
          } else if (err.code === status.NOT_FOUND) {
            resolve('');
          } else {
            reject(err);
          }
        });
      }),
    close: () => stub.close(),
  };
};
