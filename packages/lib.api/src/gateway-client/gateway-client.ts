// Typed gateway client: a thin layer over ApiService whose paths, params,
// query, body and response types come from the gateway's OpenAPI document.
//
//   const res = await gatewayClient.get('/api/v1/pets/{id}', { path: { id } });
//   //    ^? the 200 body the gateway publishes for GET /api/v1/pets/{id}
//
// An unknown path, a missing path param or a wrong body field is a type
// error. Every request still goes through ApiService, so cookies, the CSRF
// token, auth headers and ApiError behave exactly as with a direct call.
//
// The types are generated (src/generated/gateway-api.ts) from
// openapi/gateway.json, which `pnpm openapi:generate` writes from the gateway's
// route schemas; `pnpm check:openapi-fresh` fails CI when either goes stale.
// Like ApiService's own `get<T>`, the response type is the published contract,
// not a runtime parse.

import type { paths } from '../generated/gateway-api';
import type { ApiService } from '../services/api-service';

export type GatewayPaths = paths;
export type GatewayPath = keyof paths;
export type GatewayMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

// Paths that have an operation for `Method`.
export type GatewayPathFor<Method extends GatewayMethod> = {
  [Path in GatewayPath]: paths[Path][Method] extends undefined ? never : Path;
}[GatewayPath];

type Operation<Path extends GatewayPath, Method extends GatewayMethod> = NonNullable<
  paths[Path][Method]
>;

type Parameters<Op> = Op extends { parameters: infer Params } ? Params : never;

type PathParams<Op> =
  Parameters<Op> extends { path: infer P extends Record<string, string | number> } ? P : never;

type QueryParams<Op> = Parameters<Op> extends { query?: infer Q } ? NonNullable<Q> : never;

type JsonBody<Op> = Op extends { requestBody?: infer Body }
  ? NonNullable<Body> extends { content: { 'application/json': infer Json } }
    ? Json
    : never
  : never;

// Query values travel as strings, so a param the spec types as a plain string
// also takes a number or boolean (ApiService stringifies it). Literal unions
// stay as published.
type QueryInput<Query> = {
  [Key in keyof Query]: string extends NonNullable<Query[Key]>
    ? Query[Key] | number | boolean
    : Query[Key];
};

type PathPart<Op> = [PathParams<Op>] extends [never] ? object : { path: PathParams<Op> };

type QueryPart<Op> = [QueryParams<Op>] extends [never]
  ? object
  : object extends QueryParams<Op>
    ? { query?: QueryInput<QueryParams<Op>> }
    : { query: QueryInput<QueryParams<Op>> };

type BodyPart<Op> = [JsonBody<Op>] extends [never]
  ? object
  : Op extends { requestBody: object }
    ? { body: JsonBody<Op> }
    : { body?: JsonBody<Op> };

// What a call to `Method Path` takes: path params, query and JSON body, each
// present only when the operation declares it.
export type GatewayRequest<Path extends GatewayPath, Method extends GatewayMethod> = PathPart<
  Operation<Path, Method>
> &
  QueryPart<Operation<Path, Method>> &
  BodyPart<Operation<Path, Method>>;

type SuccessStatus = 200 | 201 | 202 | 203 | 204 | 205 | 206;

type Responses<Op> = Op extends { responses: infer R } ? R : never;

// The JSON body of the operation's 2xx response(s). A route with no response
// schema publishes a content-less default response, which reads as `unknown`.
export type GatewayResponse<Path extends GatewayPath, Method extends GatewayMethod> = {
  [Status in keyof Responses<Operation<Path, Method>>]: Status extends SuccessStatus
    ? Responses<Operation<Path, Method>>[Status] extends {
        content: { 'application/json': infer Json };
      }
      ? Json
      : unknown
    : never;
}[keyof Responses<Operation<Path, Method>>];

// The request argument is optional when nothing in it is required.
type InitArgs<Request> = object extends Request ? [init?: Request] : [init: Request];

export type GatewayClient = {
  get<Path extends GatewayPathFor<'get'>>(
    path: Path,
    ...init: InitArgs<GatewayRequest<Path, 'get'>>
  ): Promise<GatewayResponse<Path, 'get'>>;
  post<Path extends GatewayPathFor<'post'>>(
    path: Path,
    ...init: InitArgs<GatewayRequest<Path, 'post'>>
  ): Promise<GatewayResponse<Path, 'post'>>;
  put<Path extends GatewayPathFor<'put'>>(
    path: Path,
    ...init: InitArgs<GatewayRequest<Path, 'put'>>
  ): Promise<GatewayResponse<Path, 'put'>>;
  patch<Path extends GatewayPathFor<'patch'>>(
    path: Path,
    ...init: InitArgs<GatewayRequest<Path, 'patch'>>
  ): Promise<GatewayResponse<Path, 'patch'>>;
  delete<Path extends GatewayPathFor<'delete'>>(
    path: Path,
    ...init: InitArgs<GatewayRequest<Path, 'delete'>>
  ): Promise<GatewayResponse<Path, 'delete'>>;
};

// The runtime view of a request: the typed signatures above are what callers
// see; this is what the implementation reads.
type RawRequest = {
  path?: Record<string, string | number>;
  query?: Record<string, unknown>;
  body?: unknown;
};

// `/api/v1/pets/{id}` + { id: 'p 1' } → `/api/v1/pets/p%201`.
export const fillPath = (template: string, params: RawRequest['path'] = {}): string =>
  template.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(String(params[name])));

// Query string for the non-GET verbs (ApiService.get builds its own). Same
// encoding as a hand-written `?key=${encodeURIComponent(value)}`; absent
// values are skipped.
const toQueryString = (query: Record<string, unknown>): string => {
  const pairs = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return pairs.length === 0 ? '' : `?${pairs.join('&')}`;
};

type ApiTransport = Pick<ApiService, 'get' | 'post' | 'put' | 'patch' | 'delete'>;

const send = <T>(
  api: ApiTransport,
  method: GatewayMethod,
  template: string,
  request: RawRequest = {}
): Promise<T> => {
  const url = fillPath(template, request.path);
  if (method === 'get') {
    // Only pass the query when there is one: ApiService.get appends `?` for
    // any params object, so the URL matches a direct call exactly.
    return request.query === undefined ? api.get<T>(url) : api.get<T>(url, request.query);
  }
  const target = request.query === undefined ? url : `${url}${toQueryString(request.query)}`;
  // Same rule for the body: a bodiless call passes one argument.
  return 'body' in request ? api[method]<T>(target, request.body) : api[method]<T>(target);
};

/**
 * Builds a typed client over an ApiService instance (a library service's own
 * injected instance, or the shared `apiService`).
 */
export const createGatewayClient = (api: ApiTransport): GatewayClient => ({
  get: (path, ...init) => send(api, 'get', path, init[0]),
  post: (path, ...init) => send(api, 'post', path, init[0]),
  put: (path, ...init) => send(api, 'put', path, init[0]),
  patch: (path, ...init) => send(api, 'patch', path, init[0]),
  delete: (path, ...init) => send(api, 'delete', path, init[0]),
});
