// Zod → Fastify JSON Schema bridge for route `schema` blocks.
//
// Routes define their request and response shapes as Zod schemas, then hand
// Fastify the JSON Schema that Zod 4's built-in z.toJSONSchema emits. Fastify
// keeps its own engines: ajv still validates requests and fast-json-stringify
// still serialises responses, so moving a route onto Zod does not change how
// it validates or what it sends. @fastify/swagger reads the same JSON Schema
// into /openapi.json, which the frontend's typed client is generated from.
//
// The output is draft-07 (the dialect Fastify's ajv speaks) with three
// rewrites so it matches the hand-written schemas it replaces:
//   - `$schema` is dropped (Fastify rejects a per-route dialect switch).
//   - z.int()'s implicit ±MAX_SAFE_INTEGER bounds are dropped.
//   - an `anyOf` whose members are plain single-type schemas with only that
//     type's own keywords is folded into `type: [...]`. Zod emits
//     `z.int().min(1).nullable()` as anyOf; ajv with type coercion on treats
//     anyOf differently from a type list (each branch coerces in turn), and the
//     folded form is what the routes have always used.

import { z } from 'zod';

export type JsonSchema = { [key: string]: unknown };

// Keywords that only constrain values of one JSON type, so they can sit
// beside a type list without changing what the schema accepts.
const TYPE_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  string: ['minLength', 'maxLength', 'pattern', 'format'],
  number: ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'],
  integer: ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'],
  boolean: [],
  null: [],
  array: ['items', 'minItems', 'maxItems', 'uniqueItems'],
  object: ['properties', 'required', 'additionalProperties'],
};

const isJsonSchema = (value: unknown): value is JsonSchema =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// A member is foldable when it names one type and carries only that type's keywords.
const isFoldableMember = (member: JsonSchema): boolean => {
  const { type, ...keywords } = member;
  const allowed = typeof type === 'string' ? TYPE_KEYWORDS[type] : undefined;
  return allowed !== undefined && Object.keys(keywords).every(k => allowed.includes(k));
};

// Folding is lossless only when no member's keyword would also constrain
// another member's type (e.g. `minimum` on an integer member would leak onto a
// number member).
const keywordsStayWithTheirType = (members: readonly JsonSchema[]): boolean =>
  members.every((member, i) =>
    Object.keys(member)
      .filter(k => k !== 'type')
      .every(keyword =>
        members.every(
          (other, j) => i === j || !(TYPE_KEYWORDS[String(other.type)] ?? []).includes(keyword)
        )
      )
  );

const foldAnyOf = (members: readonly JsonSchema[]): JsonSchema | undefined => {
  if (!members.every(isFoldableMember)) {
    return undefined;
  }
  const types = members.map(m => m.type);
  if (new Set(types).size !== types.length || !keywordsStayWithTheirType(members)) {
    return undefined;
  }
  return Object.assign({}, ...members, { type: types });
};

const dropSafeIntegerBounds = (schema: JsonSchema): JsonSchema => {
  if (schema.type !== 'integer') {
    return schema;
  }
  const { minimum, maximum, ...rest } = schema;
  return {
    ...rest,
    ...(minimum === Number.MIN_SAFE_INTEGER ? {} : minimum === undefined ? {} : { minimum }),
    ...(maximum === Number.MAX_SAFE_INTEGER ? {} : maximum === undefined ? {} : { maximum }),
  };
};

const simplify = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(simplify);
  }
  if (!isJsonSchema(value)) {
    return value;
  }
  const entries = Object.entries(value)
    .filter(([key]) => key !== '$schema')
    .map(([key, child]) => [key, simplify(child)] as const);
  const node = dropSafeIntegerBounds(Object.fromEntries(entries));
  const { anyOf, ...siblings } = node;
  if (!Array.isArray(anyOf) || !anyOf.every(isJsonSchema)) {
    return node;
  }
  const folded = foldAnyOf(anyOf);
  return folded === undefined ? node : { ...siblings, ...folded };
};

const toJsonSchema = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema => {
  const out = simplify(z.toJSONSchema(schema, { target: 'draft-7', io }));
  if (!isJsonSchema(out)) {
    throw new Error('z.toJSONSchema returned a non-object schema');
  }
  return out;
};

// Request side (params, querystring, body): what a caller may send.
export const requestSchema = (schema: z.ZodType): JsonSchema => toJsonSchema(schema, 'input');

// Response side: what the route sends. z.object() emits
// `additionalProperties: false`, which matches what fast-json-stringify already
// does with an undeclared property (drops it).
export const responseSchema = (schema: z.ZodType): JsonSchema => toJsonSchema(schema, 'output');
