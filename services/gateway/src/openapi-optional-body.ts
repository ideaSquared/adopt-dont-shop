// @fastify/swagger publishes every route body as required, because Fastify
// demands a body whenever `schema.body` is set. A route whose body schema is
// keyed by content type is the exception: a request with no Content-Type skips
// body validation, so the body really is optional. Such a route sets
// `[OPTIONAL_BODY]: true` in its schema (@fastify/swagger copies `x-` keys onto
// the operation), and publishOptionalBodies marks its requestBody optional and
// drops the flag, so the typed client lets callers leave the body out.

export const OPTIONAL_BODY = 'x-optional-body';

declare module 'fastify' {
  interface FastifySchema {
    [OPTIONAL_BODY]?: boolean;
  }
}

type Operation = { [key: string]: unknown; requestBody?: object };
type Paths = Record<string, Record<string, Operation>>;

const publishOperation = (operation: Operation): Operation => {
  if (operation[OPTIONAL_BODY] !== true) {
    return operation;
  }
  const { [OPTIONAL_BODY]: _flag, ...rest } = operation;
  return rest.requestBody === undefined
    ? rest
    : { ...rest, requestBody: { ...rest.requestBody, required: false } };
};

const isPaths = (value: unknown): value is Paths => typeof value === 'object' && value !== null;

export const publishOptionalBodies = <Doc extends { paths?: unknown }>(doc: Doc): Doc => {
  if (!isPaths(doc.paths)) {
    return doc;
  }
  const paths = Object.fromEntries(
    Object.entries(doc.paths).map(([path, operations]) => [
      path,
      Object.fromEntries(
        Object.entries(operations).map(([method, operation]) => [
          method,
          publishOperation(operation),
        ])
      ),
    ])
  );
  return { ...doc, paths };
};
