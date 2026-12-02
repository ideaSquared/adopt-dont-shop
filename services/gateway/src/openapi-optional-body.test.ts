import { describe, expect, it } from 'vitest';

import { OPTIONAL_BODY, publishOptionalBodies } from './openapi-optional-body.js';

const body = { required: true, content: { 'application/json': { schema: { type: 'object' } } } };

describe('publishOptionalBodies', () => {
  it('publishes a flagged operation body as optional and drops the flag', () => {
    const doc = {
      paths: { '/things/{id}': { delete: { requestBody: body, [OPTIONAL_BODY]: true } } },
    };

    expect(publishOptionalBodies(doc).paths['/things/{id}'].delete).toEqual({
      requestBody: { ...body, required: false },
    });
  });

  it('leaves operations without the flag as they are', () => {
    const doc = { paths: { '/things': { post: { requestBody: body } } } };

    expect(publishOptionalBodies(doc)).toEqual(doc);
  });

  it('drops the flag from an operation that has no body', () => {
    const doc = { paths: { '/things': { get: { summary: 'List', [OPTIONAL_BODY]: true } } } };

    expect(publishOptionalBodies(doc).paths['/things'].get).toEqual({ summary: 'List' });
  });

  it('returns a document with no paths unchanged', () => {
    const doc = { info: { title: 'empty' }, paths: undefined };

    expect(publishOptionalBodies(doc)).toBe(doc);
  });
});
