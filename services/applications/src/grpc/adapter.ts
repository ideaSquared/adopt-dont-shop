// Thin adapter shim — delegates to @adopt-dont-shop/service-bootstrap
// with the service name bound.

import {
  adapt as adaptShared,
  adaptUnauth as adaptUnauthShared,
  HandlerError,
} from '@adopt-dont-shop/service-bootstrap';

import type { WithTransactionDeps } from '@adopt-dont-shop/events';
import type { Principal } from '@adopt-dont-shop/authz';
import type { ServerUnaryCall, sendUnaryData } from '@grpc/grpc-js';
import { type ServiceLogger } from '../logger.js';

const SERVICE_NAME = 'service.applications';

export type HandlerDeps = WithTransactionDeps;

export { HandlerError };

export function adapt<Req, Res>(
  handler: (deps: HandlerDeps, principal: Principal, req: Req) => Promise<Res>,
  opts: { deps: HandlerDeps; logger: ServiceLogger }
): (call: ServerUnaryCall<Req, Res>, callback: sendUnaryData<Res>) => void {
  return adaptShared<HandlerDeps, Req, Res>(SERVICE_NAME, handler, opts);
}

// Public reads: the principal is passed through when present, null when absent.
export function adaptUnauth<Req, Res>(
  handler: (deps: HandlerDeps, principal: Principal | null, req: Req) => Promise<Res>,
  opts: { deps: HandlerDeps; logger: ServiceLogger }
): (call: ServerUnaryCall<Req, Res>, callback: sendUnaryData<Res>) => void {
  return adaptUnauthShared<HandlerDeps, Req, Res>(SERVICE_NAME, handler, opts);
}
