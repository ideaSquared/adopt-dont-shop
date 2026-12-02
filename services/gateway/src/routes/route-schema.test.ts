import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { requestSchema, responseSchema } from './route-schema.js';

describe('requestSchema', () => {
  it('emits draft-07 JSON Schema Fastify can compile, without a $schema dialect', () => {
    const schema = requestSchema(z.object({ id: z.string().max(100) }));

    expect(schema).toEqual({
      type: 'object',
      properties: { id: { type: 'string', maxLength: 100 } },
      required: ['id'],
    });
  });

  it('folds a nullable bounded integer into a type list, as ajv coercion expects', () => {
    const schema = requestSchema(z.object({ cap: z.int().min(1).nullable().optional() }));

    expect(schema.properties).toEqual({ cap: { type: ['integer', 'null'], minimum: 1 } });
  });

  it('folds a string-or-number union whose keywords belong to one member', () => {
    const schema = requestSchema(z.object({ fee: z.union([z.string().max(32), z.number()]) }));

    expect(schema.properties).toEqual({ fee: { type: ['string', 'number'], maxLength: 32 } });
  });

  it('leaves a union it cannot fold losslessly as anyOf', () => {
    const schema = requestSchema(z.object({ v: z.union([z.int().min(1), z.number().max(5)]) }));

    expect(schema.properties).toEqual({
      v: {
        anyOf: [
          { type: 'integer', minimum: 1 },
          { type: 'number', maximum: 5 },
        ],
      },
    });
  });

  it('keeps an open body open, so unlisted keys still reach the handler', async () => {
    const app = Fastify({ logger: false });
    app.post(
      '/x',
      { schema: { body: requestSchema(z.looseObject({ name: z.string().optional() })) } },
      async req => req.body
    );

    const res = await app.inject({
      method: 'POST',
      url: '/x',
      payload: { name: 'Rex', good_with_children: true },
    });

    expect(res.json()).toEqual({ name: 'Rex', good_with_children: true });
  });
});

describe('responseSchema', () => {
  it('serialises declared fields and drops undeclared ones, like a hand-written schema', async () => {
    const app = Fastify({ logger: false });
    app.get(
      '/x',
      {
        schema: {
          response: {
            200: responseSchema(z.object({ a: z.string(), b: z.number().optional() })),
          },
        },
      },
      async () => ({ a: 'kept', secret: 'dropped' })
    );

    const res = await app.inject({ method: 'GET', url: '/x' });

    expect(res.json()).toEqual({ a: 'kept' });
  });

  it('passes every field of a loose object through', async () => {
    const app = Fastify({ logger: false });
    app.get(
      '/x',
      {
        schema: {
          response: { 200: responseSchema(z.looseObject({ a: z.number().optional() })) },
        },
      },
      async () => ({ a: 1, later: 2 })
    );

    const res = await app.inject({ method: 'GET', url: '/x' });

    expect(res.json()).toEqual({ a: 1, later: 2 });
  });
});
