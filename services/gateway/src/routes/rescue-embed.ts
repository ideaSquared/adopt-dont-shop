// REST → gRPC translation for a rescue's website-embed settings:
//
//   GET   /api/v1/rescues/:rescueId/embed-settings → RescueService.GetEmbedSettings
//   PATCH /api/v1/rescues/:rescueId/embed-settings → RescueService.UpdateEmbedSettings
//
// Embedding is off by default and only a verified rescue can turn it on (the
// service answers FAILED_PRECONDITION otherwise). Colours are strict 6-digit
// hex (#RRGGBB): the gateway rejects anything else up front, and the service
// re-validates. Both responses also carry `widgetScriptUrl`, the public address of the widget
// script, so the rescue app can build the embed snippet without knowing the client app's origin;
// it is null when FRONTEND_URL is unset. Authz is enforced in the service handlers (rescues.read /
// rescues.update scoped to the rescue); the gateway re-rate-limits and threads
// x-user-* metadata.

import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';

import type { EmbedSettings, UpdateEmbedSettingsRequest } from '@adopt-dont-shop/proto';

import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildMetadata } from '../middleware/metadata.js';

export type RescueEmbedRoutesOptions = {
  client: RescueClient;
  // Origin of the client app, which serves the widget script. Unset: `widgetScriptUrl` is null.
  clientBaseUrl?: string;
};

// Published by apps/client/vite.config.ts from packages/lib.embed-widget.
const WIDGET_SCRIPT_PATH = '/embed/v1/widget.js';

const RL_READ = { max: 120, timeWindow: '1 minute' } as const;
const RL_WRITE = { max: 30, timeWindow: '1 minute' } as const;

const HEX_COLOUR = { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' } as const;

const THEME_SCHEMA = {
  type: 'object',
  properties: { primary: HEX_COLOUR, background: HEX_COLOUR, text: HEX_COLOUR },
  required: ['primary', 'background', 'text'],
  additionalProperties: false,
} as const;

const PARAMS_SCHEMA = {
  type: 'object',
  properties: { rescueId: { type: 'string', maxLength: 100 } },
  required: ['rescueId'],
} as const;

const ERROR_SCHEMA = {
  type: 'object',
  properties: { success: { type: 'boolean' }, error: { type: 'string' } },
} as const;

const SETTINGS_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      properties: {
        embedEnabled: { type: 'boolean' },
        embedTheme: { ...THEME_SCHEMA, nullable: true },
        widgetScriptUrl: { type: 'string', nullable: true },
      },
    },
  },
} as const;

const toView = (settings: EmbedSettings | undefined, clientBaseUrl: string | undefined) => ({
  embedEnabled: settings?.embedEnabled ?? false,
  embedTheme: settings?.embedTheme ?? null,
  widgetScriptUrl: clientBaseUrl
    ? `${clientBaseUrl.replace(/\/+$/, '')}${WIDGET_SCRIPT_PATH}`
    : null,
});

export const registerRescueEmbedRoutes = async (
  app: FastifyInstance,
  opts: RescueEmbedRoutesOptions
): Promise<void> => {
  const { client, clientBaseUrl } = opts;

  await app.register(rateLimit, { global: false });

  app.get<{ Params: { rescueId: string } }>(
    '/api/v1/rescues/:rescueId/embed-settings',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['rescues'],
        summary: "Get a rescue's website-embed settings",
        params: PARAMS_SCHEMA,
        response: { 200: SETTINGS_RESPONSE_SCHEMA, 500: ERROR_SCHEMA },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.getEmbedSettings(
          { rescueId: req.params.rescueId },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: toView(res.settings, clientBaseUrl) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.patch<{
    Params: { rescueId: string };
    Body: {
      embedEnabled?: boolean;
      embedTheme?: { primary: string; background: string; text: string };
    };
  }>(
    '/api/v1/rescues/:rescueId/embed-settings',
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['rescues'],
        summary: "Update a rescue's website-embed settings",
        params: PARAMS_SCHEMA,
        body: {
          type: 'object',
          properties: { embedEnabled: { type: 'boolean' }, embedTheme: THEME_SCHEMA },
          minProperties: 1,
          additionalProperties: false,
        },
        response: { 200: SETTINGS_RESPONSE_SCHEMA, 400: ERROR_SCHEMA, 500: ERROR_SCHEMA },
      },
    },
    async (req, reply) => {
      const grpcReq: UpdateEmbedSettingsRequest = {
        rescueId: req.params.rescueId,
        embedEnabled: req.body.embedEnabled,
        embedTheme: req.body.embedTheme,
      };
      try {
        const res = await client.updateEmbedSettings(grpcReq, buildMetadata(req));
        return reply.send({ success: true, data: toView(res.settings, clientBaseUrl) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
};
