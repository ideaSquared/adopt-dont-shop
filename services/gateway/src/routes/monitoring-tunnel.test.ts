import Fastify, { type FastifyInstance } from 'fastify';
import { getMetricsRegistry } from '@adopt-dont-shop/observability';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeTestLogger } from '../../test/helpers/test-logger.js';
import {
  MAX_ENVELOPE_BYTES,
  MONITORING_TUNNEL_PATH,
  envelopeItemTypes,
  envelopeMatchesDsn,
  parseSentryDsn,
  registerMonitoringTunnelRoutes,
  type SentryDsn,
} from './monitoring-tunnel.js';

const SERVER_DSN = 'http://abc123@glitchtip-web:8080/1';
// The browser's DSN names the same key and project; its host does not matter
// because the SDK sends to the tunnel, not to the DSN host.
const BROWSER_DSN = 'https://abc123@staging.adoptdontshop.app/1';

const envelope = (dsn: string): string =>
  [
    JSON.stringify({ dsn, sent_at: '2026-11-29T00:00:00.000Z' }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify({ message: 'boom' }),
  ].join('\n');

// An envelope with the given items, each a [item header, payload] pair.
const envelopeWith = (dsn: string, items: ReadonlyArray<[object, string]>): string =>
  [
    JSON.stringify({ dsn, sent_at: '2026-11-29T00:00:00.000Z' }),
    ...items.flatMap(([header, payload]) => [JSON.stringify(header), payload]),
  ].join('\n');

const parsed = (dsn: string): SentryDsn => {
  const result = parseSentryDsn(dsn);
  if (!result) {
    throw new Error('test DSN did not parse');
  }
  return result;
};

describe('parseSentryDsn', () => {
  it('reads the key, the project and the envelope endpoint from a DSN', () => {
    expect(parseSentryDsn(SERVER_DSN)).toEqual({
      publicKey: 'abc123',
      projectId: '1',
      envelopeUrl: 'http://glitchtip-web:8080/api/1/envelope/',
    });
  });

  it('keeps a path prefix in front of the API path', () => {
    expect(parseSentryDsn('https://k@errors.example.com/glitchtip/7')?.envelopeUrl).toBe(
      'https://errors.example.com/glitchtip/api/7/envelope/'
    );
  });

  it('rejects strings that are not DSNs', () => {
    expect(parseSentryDsn('not a url')).toBeUndefined();
    expect(parseSentryDsn('http://glitchtip-web:8080/1')).toBeUndefined();
    expect(parseSentryDsn('http://k@glitchtip-web:8080/')).toBeUndefined();
    expect(parseSentryDsn('http://k@glitchtip-web:8080/abc')).toBeUndefined();
    expect(parseSentryDsn('ftp://k@glitchtip-web/1')).toBeUndefined();
  });
});

describe('envelopeMatchesDsn', () => {
  const expected = parsed(SERVER_DSN);

  it('accepts an envelope for the configured key and project, whatever the DSN host', () => {
    expect(envelopeMatchesDsn(envelope(BROWSER_DSN), expected)).toBe(true);
  });

  it('rejects an envelope for another project or key', () => {
    expect(envelopeMatchesDsn(envelope('https://abc123@x.example/2'), expected)).toBe(false);
    expect(envelopeMatchesDsn(envelope('https://other@x.example/1'), expected)).toBe(false);
  });

  it('rejects an envelope whose header has no DSN or is not JSON', () => {
    expect(envelopeMatchesDsn('{"sent_at":"now"}\n{}', expected)).toBe(false);
    expect(envelopeMatchesDsn('{"dsn":42}', expected)).toBe(false);
    expect(envelopeMatchesDsn('garbage', expected)).toBe(false);
    expect(envelopeMatchesDsn('', expected)).toBe(false);
  });
});

// The counter lives on the shared registry, so it carries over between tests:
// assertions compare against the value read before the request.
const reportCount = async (outcome: string): Promise<number | undefined> => {
  const metrics = await getMetricsRegistry().getMetricsAsJSON();
  const metric = metrics.find(m => m.name === 'gateway_frontend_error_reports_total');
  return metric?.values.find(v => v.labels.outcome === outcome)?.value;
};
describe('envelopeItemTypes', () => {
  it('lists the type of every item', () => {
    const body = envelopeWith(BROWSER_DSN, [
      [{ type: 'session' }, '{"sid":"s-1"}'],
      [{ type: 'event' }, '{"message":"boom"}'],
    ]);
    expect(envelopeItemTypes(Buffer.from(`${body}\n`))).toEqual(['session', 'event']);
  });

  it('skips a payload by its declared length, even when it contains newlines', () => {
    const payload = 'line one\n{"type":"event"}\nline three';
    const body = envelopeWith(BROWSER_DSN, [
      [{ type: 'attachment', length: Buffer.byteLength(payload) }, payload],
      [{ type: 'client_report' }, '{}'],
    ]);
    expect(envelopeItemTypes(Buffer.from(body))).toEqual(['attachment', 'client_report']);
  });

  it('rejects malformed item headers and lengths past the end', () => {
    expect(envelopeItemTypes(Buffer.from('{}\nnot json\n{}'))).toBeUndefined();
    expect(envelopeItemTypes(Buffer.from('{}\n{"length":2}\n{}'))).toBeUndefined();
    expect(envelopeItemTypes(Buffer.from('{}\n{"type":"event","length":99}\n{}'))).toBeUndefined();
    expect(envelopeItemTypes(Buffer.from('{}\n{"type":"event","length":-1}\n{}'))).toBeUndefined();
  });
});

describe(`POST ${MONITORING_TUNNEL_PATH}`, () => {
  let app: FastifyInstance;
  let fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>;
  let testLogger: ReturnType<typeof makeTestLogger>;

  beforeEach(async () => {
    fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
    testLogger = makeTestLogger();
    app = Fastify({ logger: false });
    await registerMonitoringTunnelRoutes(app, {
      dsn: parsed(SERVER_DSN),
      logger: testLogger.logger,
      fetchImpl,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('forwards an envelope for the configured project to GlitchTip, unchanged', async () => {
    const body = envelope(BROWSER_DSN);
    const res = await app.inject({
      method: 'POST',
      url: MONITORING_TUNNEL_PATH,
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      payload: body,
    });

    expect(res.statusCode).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('http://glitchtip-web:8080/api/1/envelope/?sentry_key=abc123');
    expect(init?.method).toBe('POST');
    expect(Buffer.from(init?.body as Uint8Array).toString('utf8')).toBe(body);
  });

  it('accepts an envelope sent with no content type', async () => {
    const res = await app.inject({
      method: 'POST',
      url: MONITORING_TUNNEL_PATH,
      payload: Buffer.from(envelope(BROWSER_DSN)),
    });

    expect(res.statusCode).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses an envelope for another project and forwards nothing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: MONITORING_TUNNEL_PATH,
      headers: { 'content-type': 'text/plain' },
      payload: envelope('https://abc123@evil.example/99'),
    });

    expect(res.statusCode).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses an envelope over the size limit', async () => {
    const res = await app.inject({
      method: 'POST',
      url: MONITORING_TUNNEL_PATH,
      headers: { 'content-type': 'text/plain' },
      payload: envelopeWith(BROWSER_DSN, [
        [{ type: 'event' }, JSON.stringify({ message: 'x'.repeat(MAX_ENVELOPE_BYTES) })],
      ]),
    });

    expect(res.statusCode).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('forwards sessions, transactions and client reports alongside events', async () => {
    const res = await app.inject({
      method: 'POST',
      url: MONITORING_TUNNEL_PATH,
      headers: { 'content-type': 'text/plain' },
      payload: envelopeWith(BROWSER_DSN, [
        [{ type: 'session' }, '{"sid":"s-1"}'],
        [{ type: 'transaction' }, '{"transaction":"/pets"}'],
        [{ type: 'client_report' }, '{"discarded_events":[]}'],
      ]),
    });

    expect(res.statusCode).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each(['replay_recording', 'replay_event', 'attachment', 'profile'])(
    'refuses an envelope carrying a %s item and forwards nothing',
    async type => {
      const payload = 'binary-ish payload';
      const res = await app.inject({
        method: 'POST',
        url: MONITORING_TUNNEL_PATH,
        headers: { 'content-type': 'text/plain' },
        payload: envelopeWith(BROWSER_DSN, [
          [{ type: 'event' }, '{"message":"boom"}'],
          [{ type, length: Buffer.byteLength(payload) }, payload],
        ]),
      });

      expect(res.statusCode).toBe(400);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  );

  it('refuses an envelope whose item headers cannot be read', async () => {
    const res = await app.inject({
      method: 'POST',
      url: MONITORING_TUNNEL_PATH,
      headers: { 'content-type': 'text/plain' },
      payload: `${JSON.stringify({ dsn: BROWSER_DSN })}\nnot an item header\n{}`,
    });

    expect(res.statusCode).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("passes GlitchTip's rate-limit answer back so the SDK backs off", async () => {
    fetchImpl.mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { 'retry-after': '60' } })
    );

    const res = await app.inject({
      method: 'POST',
      url: MONITORING_TUNNEL_PATH,
      headers: { 'content-type': 'text/plain' },
      payload: envelope(BROWSER_DSN),
    });

    expect(res.statusCode).toBe(429);
    expect(res.headers['retry-after']).toBe('60');
    expect(testLogger.events).toEqual([
      expect.objectContaining({
        message: 'error tracker rejected envelope',
        meta: expect.objectContaining({ status: 429 }),
      }),
    ]);
  });

  it('answers 502 and logs without the body when GlitchTip cannot be reached', async () => {
    fetchImpl.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

    const res = await app.inject({
      method: 'POST',
      url: MONITORING_TUNNEL_PATH,
      headers: { 'content-type': 'text/plain' },
      payload: envelope(BROWSER_DSN),
    });

    expect(res.statusCode).toBe(502);
    expect(testLogger.events).toHaveLength(1);
    expect(JSON.stringify(testLogger.events)).not.toContain('boom');
  });

  describe('gateway_frontend_error_reports_total', () => {
    const OUTCOMES = ['forwarded', 'rejected', 'upstream_error'] as const;

    const post = (payload: string) =>
      app.inject({
        method: 'POST',
        url: MONITORING_TUNNEL_PATH,
        headers: { 'content-type': 'text/plain' },
        payload,
      });

    const countsAfter = async (send: () => Promise<unknown>) => {
      const before = await Promise.all(OUTCOMES.map(reportCount));
      await send();
      const after = await Promise.all(OUTCOMES.map(reportCount));
      return after.map((value, i) => (value ?? 0) - (before[i] ?? 0));
    };

    it('exports every outcome from start-up, before the first report', async () => {
      expect(await Promise.all(OUTCOMES.map(reportCount))).toEqual([
        expect.any(Number),
        expect.any(Number),
        expect.any(Number),
      ]);
    });

    it('counts a report GlitchTip accepted as forwarded', async () => {
      expect(await countsAfter(() => post(envelope(BROWSER_DSN)))).toEqual([1, 0, 0]);
    });

    it('counts an envelope for another project as rejected', async () => {
      expect(await countsAfter(() => post(envelope('https://abc123@evil.example/99')))).toEqual([
        0, 1, 0,
      ]);
    });

    it('counts an envelope with an unsupported item as rejected', async () => {
      const payload = 'binary-ish payload';
      const withAttachment = envelopeWith(BROWSER_DSN, [
        [{ type: 'event' }, '{"message":"boom"}'],
        [{ type: 'attachment', length: Buffer.byteLength(payload) }, payload],
      ]);

      expect(await countsAfter(() => post(withAttachment))).toEqual([0, 1, 0]);
    });

    it('does not count a forwarded envelope that carries no error event', async () => {
      const sessionOnly = envelopeWith(BROWSER_DSN, [[{ type: 'session' }, '{"sid":"s-1"}']]);

      expect(await countsAfter(() => post(sessionOnly))).toEqual([0, 0, 0]);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('counts a report GlitchTip refused or could not be reached for as upstream_error', async () => {
      fetchImpl.mockResolvedValueOnce(new Response(null, { status: 500 }));
      fetchImpl.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

      expect(
        await countsAfter(async () => {
          await post(envelope(BROWSER_DSN));
          await post(envelope(BROWSER_DSN));
        })
      ).toEqual([0, 0, 2]);
    });
  });
});
