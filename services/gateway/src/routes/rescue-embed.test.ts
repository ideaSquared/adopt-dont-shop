import { status as grpcStatus } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { stubClient } from '../../test/helpers/stub-client.js';

import { registerRescueEmbedRoutes } from './rescue-embed.js';

const HEADERS = {
  'x-user-id': 'usr-staff',
  'x-user-roles': 'rescue_staff',
  'x-user-permissions': 'rescues.read,rescues.update',
};

const THEME = { primary: '#1A2B3C', background: '#ffffff', text: '#000000' };
const EMBED_URL = '/api/v1/rescues/rsc-1/embed-settings';

describe('rescue embed settings routes', () => {
  let app: FastifyInstance;
  let getEmbedSettings: Mock<RescueClient['getEmbedSettings']>;
  let updateEmbedSettings: Mock<RescueClient['updateEmbedSettings']>;

  beforeEach(async () => {
    getEmbedSettings = vi.fn<RescueClient['getEmbedSettings']>();
    updateEmbedSettings = vi.fn<RescueClient['updateEmbedSettings']>();
    const client = stubClient<RescueClient>({ getEmbedSettings, updateEmbedSettings });
    app = Fastify({ logger: false });
    await registerRescueEmbedRoutes(app, { client });
  });
  afterEach(async () => {
    await app.close();
  });

  describe('GET', () => {
    it('returns embedding off and no theme for a rescue that never set it', async () => {
      getEmbedSettings.mockResolvedValue({ settings: { embedEnabled: false } });
      const res = await app.inject({ method: 'GET', url: EMBED_URL, headers: HEADERS });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        success: true,
        data: { embedEnabled: false, embedTheme: null, widgetScriptUrl: null },
      });
      expect(getEmbedSettings.mock.calls[0][0]).toEqual({ rescueId: 'rsc-1' });
    });

    it('returns the stored settings', async () => {
      getEmbedSettings.mockResolvedValue({ settings: { embedEnabled: true, embedTheme: THEME } });
      const res = await app.inject({ method: 'GET', url: EMBED_URL, headers: HEADERS });
      expect(res.json()).toEqual({
        success: true,
        data: { embedEnabled: true, embedTheme: THEME, widgetScriptUrl: null },
      });
    });

    it.each(['https://adoptdontshop.test', 'https://adoptdontshop.test/'])(
      'returns where the widget script is served when the client app is at %s',
      async clientBaseUrl => {
        const withOrigin = Fastify({ logger: false });
        await registerRescueEmbedRoutes(withOrigin, {
          client: stubClient<RescueClient>({ getEmbedSettings, updateEmbedSettings }),
          clientBaseUrl,
        });
        const settings = { embedEnabled: true, embedTheme: THEME };
        getEmbedSettings.mockResolvedValue({ settings });
        updateEmbedSettings.mockResolvedValue({ settings });

        const read = await withOrigin.inject({ method: 'GET', url: EMBED_URL, headers: HEADERS });
        const saved = await withOrigin.inject({
          method: 'PATCH',
          url: EMBED_URL,
          headers: HEADERS,
          payload: { embedEnabled: true },
        });
        await withOrigin.close();

        const expected = 'https://adoptdontshop.test/embed/v1/widget.js';
        expect(read.json().data.widgetScriptUrl).toBe(expected);
        expect(saved.json().data.widgetScriptUrl).toBe(expected);
      }
    );

    it('maps PERMISSION_DENIED to 403', async () => {
      getEmbedSettings.mockRejectedValue({ code: grpcStatus.PERMISSION_DENIED, details: 'no' });
      const res = await app.inject({ method: 'GET', url: EMBED_URL, headers: HEADERS });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('PATCH', () => {
    it('forwards enabled and theme and returns the saved settings', async () => {
      updateEmbedSettings.mockResolvedValue({
        settings: { embedEnabled: true, embedTheme: THEME },
      });
      const res = await app.inject({
        method: 'PATCH',
        url: EMBED_URL,
        headers: HEADERS,
        payload: { embedEnabled: true, embedTheme: THEME },
      });
      expect(res.statusCode).toBe(200);
      expect(updateEmbedSettings.mock.calls[0][0]).toEqual({
        rescueId: 'rsc-1',
        embedEnabled: true,
        embedTheme: THEME,
      });
      expect(res.json()).toEqual({
        success: true,
        data: { embedEnabled: true, embedTheme: THEME, widgetScriptUrl: null },
      });
    });

    it('forwards the caller identity as gRPC metadata', async () => {
      updateEmbedSettings.mockResolvedValue({ settings: { embedEnabled: false } });
      await app.inject({
        method: 'PATCH',
        url: EMBED_URL,
        headers: HEADERS,
        payload: { embedEnabled: false },
      });
      const metadata = updateEmbedSettings.mock.calls[0][1] as { get(key: string): unknown[] };
      expect(metadata.get('x-user-id')).toEqual(['usr-staff']);
    });

    it.each([
      ['named colour', { ...THEME, primary: 'red' }],
      ['3-digit hex', { ...THEME, background: '#fff' }],
      ['8-digit hex', { ...THEME, text: '#11223344' }],
      ['css injection', { ...THEME, primary: '#112233;}body{display:none' }],
      ['missing colour', { primary: '#112233', background: '#ffffff' }],
    ])('rejects a theme with a %s with 400 before calling the service', async (_label, theme) => {
      const res = await app.inject({
        method: 'PATCH',
        url: EMBED_URL,
        headers: HEADERS,
        payload: { embedTheme: theme },
      });
      expect(res.statusCode).toBe(400);
      expect(updateEmbedSettings).not.toHaveBeenCalled();
    });

    it('drops unknown theme keys instead of forwarding them to the service', async () => {
      updateEmbedSettings.mockResolvedValue({ settings: { embedEnabled: false } });
      await app.inject({
        method: 'PATCH',
        url: EMBED_URL,
        headers: HEADERS,
        payload: { embedTheme: { ...THEME, accent: 'url(x)' } },
      });
      expect(updateEmbedSettings.mock.calls[0][0].embedTheme).toEqual(THEME);
    });

    it('rejects an empty body with 400', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: EMBED_URL,
        headers: HEADERS,
        payload: {},
      });
      expect(res.statusCode).toBe(400);
      expect(updateEmbedSettings).not.toHaveBeenCalled();
    });

    it('rejects a non-boolean embedEnabled with 400', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: EMBED_URL,
        headers: HEADERS,
        payload: { embedEnabled: 'yes' },
      });
      expect(res.statusCode).toBe(400);
    });

    it('maps INVALID_ARGUMENT from the service to 400', async () => {
      updateEmbedSettings.mockRejectedValue({ code: grpcStatus.INVALID_ARGUMENT, details: 'bad' });
      const res = await app.inject({
        method: 'PATCH',
        url: EMBED_URL,
        headers: HEADERS,
        payload: { embedTheme: THEME },
      });
      expect(res.statusCode).toBe(400);
    });

    it('maps PERMISSION_DENIED to 403', async () => {
      updateEmbedSettings.mockRejectedValue({ code: grpcStatus.PERMISSION_DENIED, details: 'no' });
      const res = await app.inject({
        method: 'PATCH',
        url: EMBED_URL,
        headers: HEADERS,
        payload: { embedEnabled: true },
      });
      expect(res.statusCode).toBe(403);
    });

    it('maps FAILED_PRECONDITION (unverified rescue) to a client error, not a 5xx', async () => {
      updateEmbedSettings.mockRejectedValue({
        code: grpcStatus.FAILED_PRECONDITION,
        details: 'embedding can only be enabled for a verified rescue',
      });
      const res = await app.inject({
        method: 'PATCH',
        url: EMBED_URL,
        headers: HEADERS,
        payload: { embedEnabled: true },
      });
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(res.statusCode).toBeLessThan(500);
    });
  });
});
