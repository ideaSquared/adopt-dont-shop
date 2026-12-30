import { afterEach, describe, expect, it, vi } from 'vitest';

import { HandlerError, type HandlerDeps } from './adapter.js';
import {
  addDocument,
  listDocuments,
  MAX_DOCUMENTS_PER_APPLICATION,
  removeDocument,
} from './document-handlers.js';

function makePrincipal(
  overrides: Partial<{
    userId: string;
    roles: string[];
    permissions: string[];
    rescueId: string;
  }> = {}
) {
  return {
    userId: overrides.userId ?? 'usr-1',
    roles: overrides.roles ?? ['adopter'],
    permissions: overrides.permissions ?? ['applications.read', 'applications.update'],
    ...(overrides.rescueId !== undefined ? { rescueId: overrides.rescueId } : {}),
  } as unknown as Parameters<typeof addDocument>[1];
}

// `query` sees the handlers' own statements; the transaction, the lock and the document
// count that addDocument runs first are answered here.
function makeDeps(existingDocuments = 0): {
  deps: HandlerDeps;
  query: ReturnType<typeof vi.fn>;
} {
  const query = vi.fn();
  const client = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (/^(BEGIN|COMMIT|ROLLBACK)|pg_advisory_xact_lock/.test(sql.trim())) {
        return { rows: [] };
      }
      if (/count\(\*\)/.test(sql)) {
        return { rows: [{ total: existingDocuments }] };
      }
      return query(sql, params);
    }),
    release: vi.fn(),
  };
  const pool = { query, connect: async () => client } as unknown as HandlerDeps['pool'];
  return { deps: { pool, nats: {} } as unknown as HandlerDeps, query };
}

// The owner-row lookup every document handler runs first to scope the call
// to the application's adopter / rescue.
function ownerRow(overrides: Partial<{ user_id: string; rescue_id: string; status: string }> = {}) {
  return {
    user_id: overrides.user_id ?? 'usr-1',
    rescue_id: overrides.rescue_id ?? 'rsc-1',
    status: overrides.status ?? 'submitted',
  };
}

const documentRow = {
  document_id: 'doc-1',
  application_id: 'app-1',
  type: 'reference',
  filename: 'ref.pdf',
  url: '/uploads/documents/ref.pdf',
  size: 2048,
  mime_type: 'application/pdf',
  created_at: new Date('2026-06-06T10:00:00.000Z'),
};

describe('addDocument', () => {
  it('throws PERMISSION_DENIED without applications.update', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] });
    await expect(
      addDocument(deps, makePrincipal({ permissions: ['applications.read'] }), {
        applicationId: 'app-1',
        type: 'reference',
        filename: 'ref.pdf',
        url: '/uploads/documents/ref.pdf',
      })
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('throws INVALID_ARGUMENT when application_id is empty', async () => {
    const { deps, query } = makeDeps();
    await expect(
      addDocument(deps, makePrincipal(), {
        applicationId: '',
        type: 'reference',
        filename: 'ref.pdf',
        url: '/uploads/documents/ref.pdf',
      })
    ).rejects.toBeInstanceOf(HandlerError);
    expect(query).not.toHaveBeenCalled();
  });

  it('throws NOT_FOUND when the application does not exist', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [] });
    await expect(
      addDocument(deps, makePrincipal(), {
        applicationId: 'missing',
        type: 'reference',
        filename: 'ref.pdf',
        url: '/uploads/documents/ref.pdf',
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // Never reaches the INSERT.
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('denies an adopter who is not the application owner', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'someone-else' })] });
    await expect(
      addDocument(deps, makePrincipal({ userId: 'usr-1' }), {
        applicationId: 'app-1',
        type: 'reference',
        filename: 'ref.pdf',
        url: '/uploads/documents/ref.pdf',
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('denies rescue staff of a different rescue', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'other', rescue_id: 'rsc-9' })] });
    await expect(
      addDocument(
        deps,
        makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-1' }),
        {
          applicationId: 'app-1',
          type: 'reference',
          filename: 'ref.pdf',
          url: '/uploads/documents/ref.pdf',
        }
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('inserts the metadata row and returns the mapped Document', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-9' })] })
      .mockResolvedValueOnce({ rows: [documentRow] });

    const res = await addDocument(deps, makePrincipal({ userId: 'usr-9' }), {
      applicationId: 'app-1',
      type: 'reference',
      filename: 'ref.pdf',
      url: '/uploads/documents/ref.pdf',
      size: 2048,
      mimeType: 'application/pdf',
    });

    const params = query.mock.calls[1][1] as unknown[];
    // application_id, type, filename, url, size, mime_type, uploaded_by
    expect(params.slice(1)).toEqual([
      'app-1',
      'reference',
      'ref.pdf',
      '/uploads/documents/ref.pdf',
      2048,
      'application/pdf',
      'usr-9',
    ]);
    expect(res.document).toEqual({
      documentId: 'doc-1',
      applicationId: 'app-1',
      type: 'reference',
      filename: 'ref.pdf',
      url: '/uploads/documents/ref.pdf',
      size: 2048,
      mimeType: 'application/pdf',
      uploadedAt: '2026-06-06T10:00:00.000Z',
    });
  });

  it('refuses a document once the application has the most it can hold', async () => {
    const { deps, query } = makeDeps(MAX_DOCUMENTS_PER_APPLICATION);
    query.mockResolvedValueOnce({ rows: [ownerRow()] });
    await expect(
      addDocument(deps, makePrincipal(), {
        applicationId: 'app-1',
        type: 'reference',
        filename: 'ref.pdf',
        url: '/uploads/documents/ref.pdf',
      })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    // Never reaches the INSERT.
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('lets rescue staff of the application rescue add a document', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'other', rescue_id: 'rsc-9' })] })
      .mockResolvedValueOnce({ rows: [documentRow] });

    const res = await addDocument(
      deps,
      makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-9' }),
      {
        applicationId: 'app-1',
        type: 'reference',
        filename: 'ref.pdf',
        url: '/uploads/documents/ref.pdf',
      }
    );

    expect(res.document?.documentId).toBe('doc-1');
  });

  it('accepts the storage key the gateway saves for an upload', async () => {
    const { deps, query } = makeDeps();
    const url = 'documents/3f0c1a52-9d1b-4a55-8a0e-0b6f7c1d2e3f_1767000000000.pdf';
    query
      .mockResolvedValueOnce({ rows: [ownerRow()] })
      .mockResolvedValueOnce({ rows: [{ ...documentRow, url }] });

    const res = await addDocument(deps, makePrincipal(), {
      applicationId: 'app-1',
      type: 'reference',
      filename: 'ref.pdf',
      url,
    });

    expect(res.document?.url).toBe(url);
  });

  it.each([
    'documents/../avatars/a.png',
    'documents/a/b.pdf',
    'documents/',
    'documents/..',
    'avatars/a.png',
    'documents/a.pdf?x=1',
  ])('rejects %s, which is not a document storage key', async url => {
    const { deps, query } = makeDeps();
    await expect(
      addDocument(deps, makePrincipal(), {
        applicationId: 'app-1',
        type: 'reference',
        filename: 'ref.pdf',
        url,
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(query).not.toHaveBeenCalled();
  });

  it('persists null for omitted size / mime_type', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] })
      .mockResolvedValueOnce({ rows: [{ ...documentRow, size: null, mime_type: null }] });

    const res = await addDocument(deps, makePrincipal(), {
      applicationId: 'app-1',
      type: 'reference',
      filename: 'ref.pdf',
      url: '/uploads/documents/ref.pdf',
    });

    const params = query.mock.calls[1][1] as unknown[];
    expect(params[5]).toBeNull();
    expect(params[6]).toBeNull();
    expect(res.document?.size).toBeUndefined();
    expect(res.document?.mimeType).toBeUndefined();
  });

  // ADS-1272: a draft application is private to the owning adopter — rescue
  // staff of the pet's rescue must not add documents to it until it is submitted.
  it('denies rescue staff adding a document to a draft application', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({
      rows: [ownerRow({ user_id: 'other', rescue_id: 'rsc-9', status: 'draft' })],
    });
    await expect(
      addDocument(
        deps,
        makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-9' }),
        {
          applicationId: 'app-1',
          type: 'reference',
          filename: 'ref.pdf',
          url: '/uploads/documents/ref.pdf',
        }
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    // Never reaches the INSERT.
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('lets the owning adopter add a document to their own draft', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1', status: 'draft' })] })
      .mockResolvedValueOnce({ rows: [documentRow] });

    const res = await addDocument(deps, makePrincipal({ userId: 'usr-1' }), {
      applicationId: 'app-1',
      type: 'reference',
      filename: 'ref.pdf',
      url: '/uploads/documents/ref.pdf',
    });

    expect(res.document?.documentId).toBe('doc-1');
  });
});

describe('addDocument — url validation (ADS-930)', () => {
  afterEach(() => {
    delete process.env.CLOUDFRONT_DOMAIN;
    delete process.env.S3_BUCKET_NAME;
    delete process.env.S3_REGION;
  });

  it('rejects a javascript: url without touching the database', async () => {
    const { deps, query } = makeDeps();
    await expect(
      addDocument(deps, makePrincipal(), {
        applicationId: 'app-1',
        type: 'reference',
        filename: 'ref.pdf',
        url: 'javascript:alert(1)',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects a data: url', async () => {
    const { deps } = makeDeps();
    await expect(
      addDocument(deps, makePrincipal(), {
        applicationId: 'app-1',
        type: 'reference',
        filename: 'ref.pdf',
        url: 'data:text/html,<script>alert(1)</script>',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a plain http url (not https)', async () => {
    process.env.CLOUDFRONT_DOMAIN = 'cdn.adoptdontshop.com';
    const { deps } = makeDeps();
    await expect(
      addDocument(deps, makePrincipal(), {
        applicationId: 'app-1',
        type: 'reference',
        filename: 'ref.pdf',
        url: 'http://cdn.adoptdontshop.com/apps/aa/ref.pdf',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects an attacker-controlled https host', async () => {
    process.env.CLOUDFRONT_DOMAIN = 'cdn.adoptdontshop.com';
    const { deps } = makeDeps();
    await expect(
      addDocument(deps, makePrincipal(), {
        applicationId: 'app-1',
        type: 'reference',
        filename: 'ref.pdf',
        url: 'https://evil.example/x',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a protocol-relative url (off-origin in disguise)', async () => {
    const { deps } = makeDeps();
    await expect(
      addDocument(deps, makePrincipal(), {
        applicationId: 'app-1',
        type: 'reference',
        filename: 'ref.pdf',
        url: '//evil.example/x',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects any absolute https url when no storage host is configured', async () => {
    const { deps } = makeDeps();
    await expect(
      addDocument(deps, makePrincipal(), {
        applicationId: 'app-1',
        type: 'reference',
        filename: 'ref.pdf',
        url: 'https://storage.adoptdontshop.com/apps/aa/ref.pdf',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('accepts an https url on the configured CDN host', async () => {
    process.env.CLOUDFRONT_DOMAIN = 'storage.adoptdontshop.com';
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] }).mockResolvedValueOnce({
      rows: [{ ...documentRow, url: 'https://storage.adoptdontshop.com/apps/aa/ref.pdf' }],
    });

    const res = await addDocument(deps, makePrincipal(), {
      applicationId: 'app-1',
      type: 'reference',
      filename: 'ref.pdf',
      url: 'https://storage.adoptdontshop.com/apps/aa/ref.pdf',
    });

    expect(res.document?.url).toBe('https://storage.adoptdontshop.com/apps/aa/ref.pdf');
  });

  it('accepts an https url on the configured S3 bucket host', async () => {
    process.env.S3_BUCKET_NAME = 'adoptdontshop-uploads';
    process.env.S3_REGION = 'us-east-1';
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] }).mockResolvedValueOnce({
      rows: [
        {
          ...documentRow,
          url: 'https://adoptdontshop-uploads.s3.us-east-1.amazonaws.com/apps/aa/ref.pdf',
        },
      ],
    });

    const res = await addDocument(deps, makePrincipal(), {
      applicationId: 'app-1',
      type: 'reference',
      filename: 'ref.pdf',
      url: 'https://adoptdontshop-uploads.s3.us-east-1.amazonaws.com/apps/aa/ref.pdf',
    });

    expect(res.document?.url).toBe(
      'https://adoptdontshop-uploads.s3.us-east-1.amazonaws.com/apps/aa/ref.pdf'
    );
  });

  it('accepts a same-origin relative path (local storage default)', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] })
      .mockResolvedValueOnce({ rows: [documentRow] });

    const res = await addDocument(deps, makePrincipal(), {
      applicationId: 'app-1',
      type: 'reference',
      filename: 'ref.pdf',
      url: '/uploads/documents/ref.pdf',
    });

    expect(res.document?.url).toBe('/uploads/documents/ref.pdf');
  });
});

describe('listDocuments', () => {
  it('throws NOT_FOUND when the application does not exist', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [] });

    await expect(
      listDocuments(deps, makePrincipal(), { applicationId: 'missing' })
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('denies an adopter who is not the application owner', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'someone-else' })] });

    await expect(
      listDocuments(deps, makePrincipal({ userId: 'usr-1' }), { applicationId: 'app-1' })
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('lets the owning adopter list their documents', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] })
      .mockResolvedValueOnce({ rows: [documentRow] });

    const res = await listDocuments(deps, makePrincipal({ userId: 'usr-1' }), {
      applicationId: 'app-1',
    });

    expect(res.documents).toHaveLength(1);
    expect(res.documents[0].documentId).toBe('doc-1');
  });

  it('lets rescue staff of the application rescue list documents', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'other', rescue_id: 'rsc-9' })] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await listDocuments(
      deps,
      makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-9' }),
      { applicationId: 'app-1' }
    );

    expect(res.documents).toEqual([]);
  });

  // ADS-1261: documents on a draft application are private to the owning adopter.
  it('denies rescue staff reading documents on a draft application', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ status: 'draft' })] });
    await expect(
      listDocuments(
        deps,
        makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-1' }),
        { applicationId: 'app-1' }
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    // Never reaches the documents SELECT.
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('lets the owning adopter read documents on their own draft', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1', status: 'draft' })] })
      .mockResolvedValueOnce({ rows: [documentRow] });
    const res = await listDocuments(deps, makePrincipal({ userId: 'usr-1' }), {
      applicationId: 'app-1',
    });
    expect(res.documents).toHaveLength(1);
  });

  // ADS-1323: the query ran with no LIMIT — an application with an
  // unusually large document count could pull an unbounded result set.
  it('caps the query with a LIMIT (ADS-1323)', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] })
      .mockResolvedValueOnce({ rows: [] });
    await listDocuments(deps, makePrincipal({ userId: 'usr-1' }), { applicationId: 'app-1' });
    const [sql] = query.mock.calls[1] as [string, unknown[]];
    expect(sql).toMatch(/LIMIT\s+\d+/i);
  });
});

describe('removeDocument', () => {
  it('throws PERMISSION_DENIED without applications.update', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] });
    await expect(
      removeDocument(deps, makePrincipal({ permissions: ['applications.read'] }), {
        applicationId: 'app-1',
        documentId: 'doc-1',
      })
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('throws INVALID_ARGUMENT when application_id is empty', async () => {
    const { deps, query } = makeDeps();
    await expect(
      removeDocument(deps, makePrincipal(), { applicationId: '', documentId: 'doc-1' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(query).not.toHaveBeenCalled();
  });

  it('denies rescue staff of a different rescue', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'other', rescue_id: 'rsc-9' })] });
    await expect(
      removeDocument(
        deps,
        makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-1' }),
        { applicationId: 'app-1', documentId: 'doc-1' }
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('soft-deletes the document and returns an empty response', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] })
      .mockResolvedValueOnce({ rowCount: 1 });

    const res = await removeDocument(deps, makePrincipal(), {
      applicationId: 'app-1',
      documentId: 'doc-1',
    });

    const params = query.mock.calls[1][1] as unknown[];
    expect(params).toEqual(['doc-1', 'app-1']);
    expect(res).toEqual({});
  });

  it('throws NOT_FOUND when no live document matches', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] })
      .mockResolvedValueOnce({ rowCount: 0 });

    await expect(
      removeDocument(deps, makePrincipal(), { applicationId: 'app-1', documentId: 'gone' })
    ).rejects.toBeInstanceOf(HandlerError);
  });

  // ADS-1272: rescue staff must not soft-delete documents on a private draft.
  it('denies rescue staff removing a document from a draft application', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({
      rows: [ownerRow({ user_id: 'other', rescue_id: 'rsc-9', status: 'draft' })],
    });
    await expect(
      removeDocument(
        deps,
        makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-9' }),
        { applicationId: 'app-1', documentId: 'doc-1' }
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    // Never reaches the UPDATE.
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('lets the owning adopter remove a document from their own draft', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1', status: 'draft' })] })
      .mockResolvedValueOnce({ rowCount: 1 });

    const res = await removeDocument(deps, makePrincipal({ userId: 'usr-1' }), {
      applicationId: 'app-1',
      documentId: 'doc-1',
    });

    expect(res).toEqual({});
  });

  // Regression guard: once the application has left draft, rescue staff of the
  // owning rescue can still remove its documents (the pre-ADS-1272 behaviour).
  it('lets rescue staff of the application rescue remove a document once submitted', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'other', rescue_id: 'rsc-9' })] })
      .mockResolvedValueOnce({ rowCount: 1 });

    const res = await removeDocument(
      deps,
      makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-9' }),
      { applicationId: 'app-1', documentId: 'doc-1' }
    );

    expect(res).toEqual({});
  });
});

describe('addDocument url policy rejects off-origin and malformed URLs', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const addWith = (url: string) => {
    vi.stubEnv('CLOUDFRONT_DOMAIN', 'cdn.adoptdontshop.com');
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow()] })
      .mockResolvedValueOnce({ rows: [{ ...documentRow, url }] });
    const result = addDocument(deps, makePrincipal(), {
      applicationId: 'app-1',
      type: 'reference',
      filename: 'ref.pdf',
      url,
    });
    return { query, result };
  };

  const REJECTED: Array<[string, string]> = [
    ['backslash after the leading slash', '/\\evil.example/ref.pdf'],
    ['tab after the leading slash', '/\t/evil.example'],
    ['line feed after the leading slash', '/\n/evil.example'],
    ['carriage return after the leading slash', '/\r/evil.example'],
    ['NUL character', '/uploads/ref\u0000.pdf'],
    ['DEL character', '/uploads/ref\u007f.pdf'],
    ['protocol-relative host', '//evil.example/ref.pdf'],
    ['triple slash host', '///evil.example/ref.pdf'],
    ['placeholder host', '//placeholder.invalid/ref.pdf'],
    ['userinfo smuggling', 'https://good@evil.example/'],
    ['userinfo on the allowed host name', 'https://cdn.adoptdontshop.com@evil.example/ref.pdf'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['data scheme', 'data:text/html,<script>alert(1)</script>'],
    ['plain http on an allowed host', 'http://cdn.adoptdontshop.com/ref.pdf'],
  ];

  it.each(REJECTED)('rejects %s before touching the database', async (_label, url) => {
    const { query, result } = addWith(url);
    await expect(result).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(query).not.toHaveBeenCalled();
  });

  const ACCEPTED: Array<[string, string]> = [
    ['an upload path', '/uploads/documents/ref.pdf'],
    ['an https URL on the allowed host', 'https://cdn.adoptdontshop.com/apps/aa/ref.pdf'],
  ];

  it.each(ACCEPTED)('accepts %s', async (_label, url) => {
    const { result } = addWith(url);
    await expect(result).resolves.toMatchObject({ document: { url } });
  });
});
