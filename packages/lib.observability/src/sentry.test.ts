import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addRequestIdToBreadcrumb,
  captureException,
  captureMessage,
  initSentry,
  redactSentryContext,
  redactSentryUser,
  sentryTunnelUrl,
  tagRequestId,
} from './sentry';

const { sentryInitSpy, sentryCaptureExceptionSpy, sentryCaptureMessageSpy } = vi.hoisted(() => ({
  sentryInitSpy: vi.fn(),
  sentryCaptureExceptionSpy: vi.fn(),
  sentryCaptureMessageSpy: vi.fn(),
}));
vi.mock('@sentry/react', () => ({
  init: sentryInitSpy,
  captureException: sentryCaptureExceptionSpy,
  captureMessage: sentryCaptureMessageSpy,
}));

describe('redactSentryUser', () => {
  it('strips email, username and ip_address from event.user', () => {
    const event = {
      user: {
        id: '00000000-0000-0000-0000-000000000001',
        email: 'alice@example.com',
        username: 'alice',
        ip_address: '203.0.113.42',
      },
    };

    const result = redactSentryUser(event);

    expect(result.user).toEqual({ id: '00000000-0000-0000-0000-000000000001' });
  });

  it('is a no-op when event.user is absent', () => {
    const event: { user?: Record<string, unknown> | null; message?: string } = {
      message: 'something broke',
    };
    const result = redactSentryUser(event);
    expect(result).toEqual({ message: 'something broke' });
  });

  it('leaves event.user.id intact when no PII fields are present', () => {
    const event = { user: { id: 'uuid-abc' } };
    const result = redactSentryUser(event);
    expect(result.user).toEqual({ id: 'uuid-abc' });
  });
});

describe('redactSentryContext', () => {
  it('redacts secret-shaped and masks PII-shaped keys in extra, nested and in arrays', () => {
    const event = {
      extra: {
        accessToken: 'abc',
        email: 'alice@example.com',
        form: { postcode: 'SW1A 1AA', otp: '123456', petId: 'pet-1' },
        rows: [{ phone: '07700900123' }],
      },
    };

    const result = redactSentryContext(event);

    expect(result.extra).toEqual({
      accessToken: '[REDACTED]',
      email: 'a***@example.com',
      form: { postcode: 'S***', otp: '[REDACTED]', petId: 'pet-1' },
      rows: [{ phone: '0***' }],
    });
  });

  it('keeps null and blank PII values, and drops non-string PII values wholesale', () => {
    const event = {
      extra: {
        email: null,
        phone: '   ',
        address: { line1: '1 High Street' },
        postcode: undefined,
      },
    };

    const result = redactSentryContext(event);

    expect(result.extra).toEqual({
      email: null,
      phone: '   ',
      address: '[REDACTED]',
      postcode: undefined,
    });
  });

  it('keeps breadcrumbs without data as they are', () => {
    const event = { breadcrumbs: [{ category: 'navigation', data: undefined }] };

    expect(redactSentryContext(event).breadcrumbs).toEqual([
      { category: 'navigation', data: undefined },
    ]);
  });

  it('applies the same scrub to breadcrumb data', () => {
    const event = {
      breadcrumbs: [{ category: 'xhr', data: { password: 'pw', email: 'x@y.com', url: '/pets' } }],
    };

    const result = redactSentryContext(event);

    expect(result.breadcrumbs![0].data).toEqual({
      password: '[REDACTED]',
      email: 'x***@y.com',
      url: '/pets',
    });
  });

  it('is a no-op when extra and breadcrumbs are absent', () => {
    const event: { extra?: Record<string, unknown>; message: string } = { message: 'boom' };
    expect(redactSentryContext(event)).toEqual({ message: 'boom' });
  });
});

describe('initSentry beforeSend wiring', () => {
  it('registers a beforeSend hook that strips identifiable fields from event.user', () => {
    sentryInitSpy.mockClear();

    initSentry({
      dsn: 'https://example@o0.ingest.sentry.io/0',
      appName: 'admin',
      environment: 'production',
    });

    expect(sentryInitSpy).toHaveBeenCalledTimes(1);
    const initOptions = sentryInitSpy.mock.calls[0][0] as {
      beforeSend: (event: { user?: Record<string, unknown> }) => { user?: Record<string, unknown> };
    };
    expect(typeof initOptions.beforeSend).toBe('function');

    const scrubbed = initOptions.beforeSend({
      user: {
        id: 'uuid-1',
        email: 'leak@example.com',
        username: 'leak',
        ip_address: '1.2.3.4',
      },
    });

    expect(scrubbed.user).toEqual({ id: 'uuid-1' });
  });

  it('forwards the caller-supplied sample rates and app tag to Sentry.init', () => {
    sentryInitSpy.mockClear();

    initSentry({
      dsn: 'https://example@o0.ingest.sentry.io/0',
      appName: 'rescue',
      environment: 'staging',
      release: 'v1.2.3',
      tracesSampleRate: 0.5,
      replaysSessionSampleRate: 0.25,
      replaysOnErrorSampleRate: 1,
    });

    expect(sentryInitSpy).toHaveBeenCalledTimes(1);
    expect(sentryInitSpy.mock.calls[0][0]).toMatchObject({
      dsn: 'https://example@o0.ingest.sentry.io/0',
      environment: 'staging',
      release: 'v1.2.3',
      tracesSampleRate: 0.5,
      replaysSessionSampleRate: 0.25,
      replaysOnErrorSampleRate: 1,
      initialScope: { tags: { app: 'rescue' } },
    });
  });

  it('opts out of the personal data Sentry 11 collects by default', () => {
    sentryInitSpy.mockClear();

    initSentry({
      dsn: 'https://example@o0.ingest.sentry.io/0',
      appName: 'rescue',
      environment: 'staging',
    });

    expect(sentryInitSpy.mock.calls[0][0]).toMatchObject({
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        urlQueryParams: false,
        httpBodies: [],
      },
    });
  });

  it('defaults replay sample rates to zero so session content stays off until opt-in', () => {
    sentryInitSpy.mockClear();

    initSentry({
      dsn: 'https://example@o0.ingest.sentry.io/0',
      appName: 'client',
      environment: 'production',
    });

    expect(sentryInitSpy.mock.calls[0][0]).toMatchObject({
      tracesSampleRate: 0.1,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0,
    });
  });
});

describe('private links in error reports', () => {
  const TOKEN = 'q8Zs_3xT-example-token';
  const PAGE_URL = `https://adoptdontshop.app/reference-response/${TOKEN}`;
  const API_URL = `https://api.adoptdontshop.app/api/v1/reference-responses/${TOKEN}`;

  const beforeSend = () => {
    sentryInitSpy.mockClear();
    initSentry({
      dsn: 'https://example@o0.ingest.sentry.io/0',
      appName: 'client',
      environment: 'production',
    });
    return (
      sentryInitSpy.mock.calls[0][0] as {
        beforeSend: (event: Record<string, unknown>) => Record<string, unknown>;
      }
    ).beforeSend;
  };

  it('never sends the token in a referee link', () => {
    const sent = beforeSend()({
      message: `failed at ${PAGE_URL}`,
      transaction: `/reference-response/${TOKEN}`,
      request: { url: `${PAGE_URL}?from=email`, headers: { Referer: PAGE_URL } },
      breadcrumbs: [
        { category: 'navigation', data: { from: '/', to: `/reference-response/${TOKEN}` } },
        { category: 'fetch', data: { method: 'POST', url: API_URL, status_code: 500 } },
        { category: 'console', message: `GET ${API_URL} 500` },
      ],
      exception: {
        values: [
          {
            value: `Failed: ${API_URL}`,
            stacktrace: { frames: [{ filename: PAGE_URL, lineno: 3 }] },
          },
        ],
      },
      extra: { href: PAGE_URL },
    });

    expect(JSON.stringify(sent)).not.toContain(TOKEN);
    expect(sent.request).toEqual({
      url: 'https://adoptdontshop.app/reference-response/:token?from=email',
      headers: { Referer: 'https://adoptdontshop.app/reference-response/:token' },
    });
  });

  it('leaves every other link as it is', () => {
    const event = {
      request: { url: 'https://adoptdontshop.app/pets/pet-1' },
      tags: { app: 'client' },
      breadcrumbs: [{ category: 'fetch', data: { url: '/api/v1/pets/pet-1', status_code: 200 } }],
    };

    expect(beforeSend()(structuredClone(event))).toEqual(event);
  });
});

describe('initSentry when no DSN is configured', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('skips initialisation and warns once outside the test environment', () => {
    sentryInitSpy.mockClear();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    initSentry({ dsn: undefined, appName: 'admin', environment: 'development' });

    expect(sentryInitSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('app.admin');
  });

  it('stays silent in the test environment to avoid noisy output', () => {
    sentryInitSpy.mockClear();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    initSentry({ dsn: '', appName: 'client', environment: 'test' });

    expect(sentryInitSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });
});

describe('captureException', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('forwards the error with extra context when context is supplied', () => {
    sentryCaptureExceptionSpy.mockClear();
    const error = new Error('boom');

    captureException(error, { requestId: 'req-1' });

    expect(sentryCaptureExceptionSpy).toHaveBeenCalledWith(error, {
      extra: { requestId: 'req-1' },
    });
  });

  it('forwards the error without an options object when no context is supplied', () => {
    sentryCaptureExceptionSpy.mockClear();
    const error = new Error('boom');

    captureException(error);

    expect(sentryCaptureExceptionSpy).toHaveBeenCalledWith(error, undefined);
  });
});

describe('captureMessage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defaults the severity level to info', () => {
    sentryCaptureMessageSpy.mockClear();

    captureMessage('heads up');

    expect(sentryCaptureMessageSpy).toHaveBeenCalledWith('heads up', 'info');
  });

  it('forwards an explicit severity level', () => {
    sentryCaptureMessageSpy.mockClear();

    captureMessage('something failed', 'error');

    expect(sentryCaptureMessageSpy).toHaveBeenCalledWith('something failed', 'error');
  });
});

describe('sentryTunnelUrl', () => {
  it("points at the gateway's tunnel route on the API host", () => {
    expect(sentryTunnelUrl('https://api.adoptdontshop.app')).toBe(
      'https://api.adoptdontshop.app/api/v1/monitoring/errors'
    );
  });

  it('drops a trailing slash on the base URL', () => {
    expect(sentryTunnelUrl('https://api.adoptdontshop.app/')).toBe(
      'https://api.adoptdontshop.app/api/v1/monitoring/errors'
    );
  });

  it('drops any number of trailing slashes', () => {
    expect(sentryTunnelUrl(`https://api.example${'/'.repeat(50_000)}`)).toBe(
      'https://api.example/api/v1/monitoring/errors'
    );
  });

  it('gives a same-origin path when no base URL is set', () => {
    expect(sentryTunnelUrl(undefined)).toBe('/api/v1/monitoring/errors');
    expect(sentryTunnelUrl('')).toBe('/api/v1/monitoring/errors');
  });
});

describe('initSentry tunnel', () => {
  it('passes the tunnel to Sentry.init so envelopes go to the gateway', () => {
    sentryInitSpy.mockClear();

    initSentry({
      dsn: 'https://key@staging.adoptdontshop.app/1',
      appName: 'client',
      environment: 'staging',
      tunnel: 'https://api.adoptdontshop.app/api/v1/monitoring/errors',
    });

    expect(sentryInitSpy.mock.calls[0][0]).toMatchObject({
      tunnel: 'https://api.adoptdontshop.app/api/v1/monitoring/errors',
    });
  });
});

describe('request id on error reports', () => {
  const failedApiCall = Object.assign(new Error('HTTP 500'), {
    name: 'ApiError',
    status: 500,
    requestId: 'req-abc-123',
  });

  it('tags an error from a failed API call with its request id', () => {
    const event = tagRequestId({ tags: { app: 'admin' } }, { originalException: failedApiCall });

    expect(event.tags).toEqual({ app: 'admin', request_id: 'req-abc-123' });
  });

  it('leaves errors without a request id untagged', () => {
    const untagged: { tags?: Record<string, unknown> } = {};
    const event = tagRequestId(untagged, { originalException: new Error('plain') });

    expect(event.tags).toBeUndefined();
  });

  it.each([
    ['a thrown string', 'boom'],
    ['an empty request id', { requestId: '' }],
    ['a non-string request id', { requestId: 42 }],
    ['nothing', undefined],
  ])('leaves %s untagged', (_label, originalException) => {
    const untagged: { tags?: Record<string, unknown> } = {};

    expect(tagRequestId(untagged, { originalException }).tags).toBeUndefined();
    expect(tagRequestId(untagged, undefined).tags).toBeUndefined();
  });

  it('tags events through the beforeSend hook, keeping the PII scrub', () => {
    sentryInitSpy.mockClear();
    initSentry({
      dsn: 'https://example@o0.ingest.sentry.io/0',
      appName: 'client',
      environment: 'production',
    });
    const { beforeSend } = sentryInitSpy.mock.calls[0][0] as {
      beforeSend: (
        event: { tags?: Record<string, unknown>; user?: Record<string, unknown> },
        hint: { originalException?: unknown }
      ) => { tags?: Record<string, unknown>; user?: Record<string, unknown> };
    };

    const sent = beforeSend(
      { user: { id: 'uuid-1', email: 'leak@example.com' } },
      { originalException: failedApiCall }
    );

    expect(sent.tags).toEqual({ request_id: 'req-abc-123' });
    expect(sent.user).toEqual({ id: 'uuid-1' });
  });

  it('records the request id on fetch breadcrumbs, so a later error leads to the failed call', () => {
    sentryInitSpy.mockClear();
    initSentry({
      dsn: 'https://example@o0.ingest.sentry.io/0',
      appName: 'client',
      environment: 'production',
    });
    const { beforeBreadcrumb } = sentryInitSpy.mock.calls[0][0] as {
      beforeBreadcrumb: typeof addRequestIdToBreadcrumb;
    };
    const response = new Response(null, { status: 502, headers: { 'x-request-id': 'req-502' } });

    const crumb = beforeBreadcrumb(
      { category: 'fetch', data: { method: 'GET', status_code: 502 } },
      { response }
    );

    expect(crumb.data).toEqual({ method: 'GET', status_code: 502, request_id: 'req-502' });
  });

  it('leaves other breadcrumbs and responses without the header alone', () => {
    const ui = { category: 'ui.click', data: { target: 'button' } };
    const noHeader = { category: 'fetch', data: { status_code: 500 } };

    expect(addRequestIdToBreadcrumb(ui, { response: new Response(null) })).toEqual(ui);
    expect(addRequestIdToBreadcrumb(noHeader)).toEqual(noHeader);
    expect(
      addRequestIdToBreadcrumb(noHeader, { response: new Response(null, { status: 500 }) })
    ).toEqual(noHeader);
  });
});
