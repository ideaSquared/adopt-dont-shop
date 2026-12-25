// REST → gRPC translation for passkeys (WebAuthn).
//
//   POST   /api/v1/auth/passkeys/login/options     BeginPasskeyLogin (public)
//   POST   /api/v1/auth/passkeys/login/verify      FinishPasskeyLogin (public)
//   POST   /api/v1/auth/passkeys/register/options  BeginPasskeyRegistration
//   POST   /api/v1/auth/passkeys/register/verify   FinishPasskeyRegistration
//   GET    /api/v1/auth/passkeys                   ListPasskeys
//   DELETE /api/v1/auth/passkeys/:passkeyId        DeletePasskey
//
// `options` and `credential` are the W3C WebAuthn JSON objects. They pass
// through untouched (a string on the gRPC side): the browser and
// service.auth's WebAuthn library own their shape.

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import type { AuthClient } from '../grpc-clients/auth-client.js';
import { setAuthCookies } from '../middleware/auth-cookies.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildMetadata } from '../middleware/metadata.js';

import { AUTH_RATE_LIMITS } from './auth.js';
import { userToApiJson } from './auth-user-json.js';
import { requestSchema, responseSchema } from './route-schema.js';

export type PasskeyRoutesOptions = {
  client: AuthClient;
  // See AuthRoutesOptions.environment.
  environment?: string;
};

const WebAuthnJsonSchema = z.record(z.string(), z.unknown());
const LoginBodySchema = z.object({ credential: WebAuthnJsonSchema });
const RegisterOptionsBodySchema = z.object({
  password: z.string().min(1).max(128),
  twoFactorToken: z.string().max(32).optional(),
});
const RegisterBodySchema = z.object({
  name: z.string().max(64).optional(),
  credential: WebAuthnJsonSchema,
});
const PasskeyParamsSchema = z.object({ passkeyId: z.string() });

const OptionsResponseSchema = z.object({ options: WebAuthnJsonSchema });
const PasskeySchema = z.object({
  passkeyId: z.string(),
  name: z.string(),
  backedUp: z.boolean(),
  createdAt: z.string(),
  lastUsedAt: z.string().optional(),
});
const LoginResponseSchema = z.object({
  user: z.object({
    userId: z.string(),
    email: z.string(),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    userType: z.string(),
    status: z.string(),
    twoFactorEnabled: z.boolean(),
  }),
  permissions: z.array(z.string()),
});

export const registerPasskeyRoutes = async (
  app: FastifyInstance,
  opts: PasskeyRoutesOptions
): Promise<void> => {
  const { client, environment } = opts;

  app.post(
    '/api/v1/auth/passkeys/login/options',
    {
      config: { public: true, rateLimit: AUTH_RATE_LIMITS.passkeyLoginOptions },
      schema: {
        tags: ['auth'],
        summary: 'Start a passkey login: options for navigator.credentials.get()',
        security: [],
        response: { 200: responseSchema(OptionsResponseSchema) },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.beginPasskeyLogin({}, buildMetadata(req));
        return reply.send({ options: JSON.parse(res.optionsJson) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Body: z.infer<typeof LoginBodySchema> }>(
    '/api/v1/auth/passkeys/login/verify',
    {
      config: { public: true, rateLimit: AUTH_RATE_LIMITS.passkeyLogin },
      schema: {
        tags: ['auth'],
        summary: 'Finish a passkey login and set the session cookies',
        security: [],
        body: requestSchema(LoginBodySchema),
        response: { 200: responseSchema(LoginResponseSchema) },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.finishPasskeyLogin(
          {
            credentialJson: JSON.stringify(req.body.credential),
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
          },
          buildMetadata(req)
        );
        if (!res.user || !res.tokens) {
          return reply.code(500).send({ error: 'internal_error' });
        }
        // As with password login, the tokens travel only as httpOnly cookies.
        setAuthCookies(req, reply, res.tokens, environment);
        return reply.send({
          // toJSON drops false booleans, and the response schema requires this one.
          user: { ...userToApiJson(res.user), twoFactorEnabled: res.user.twoFactorEnabled },
          permissions: res.permissions,
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Body: z.infer<typeof RegisterOptionsBodySchema> }>(
    '/api/v1/auth/passkeys/register/options',
    {
      config: { rateLimit: AUTH_RATE_LIMITS.passkeyRegister },
      schema: {
        tags: ['auth'],
        summary: 'Start adding a passkey: options for navigator.credentials.create()',
        body: requestSchema(RegisterOptionsBodySchema),
        response: { 200: responseSchema(OptionsResponseSchema) },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.beginPasskeyRegistration(
          { password: req.body.password, twoFactorToken: req.body.twoFactorToken },
          buildMetadata(req)
        );
        // The same step-up answers as the email-change route.
        if (res.twoFactorRequired) {
          return reply.code(401).send({ success: false, error: 'two_factor_required' });
        }
        if (!res.verified) {
          return reply.code(401).send({ success: false, error: 'credential_verification_failed' });
        }
        return reply.send({ options: JSON.parse(res.optionsJson) });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<{ Body: z.infer<typeof RegisterBodySchema> }>(
    '/api/v1/auth/passkeys/register/verify',
    {
      config: { rateLimit: AUTH_RATE_LIMITS.passkeyRegister },
      schema: {
        tags: ['auth'],
        summary: 'Finish adding a passkey to the authenticated account',
        body: requestSchema(RegisterBodySchema),
        response: { 201: responseSchema(z.object({ passkey: PasskeySchema })) },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.finishPasskeyRegistration(
          { credentialJson: JSON.stringify(req.body.credential), name: req.body.name ?? '' },
          buildMetadata(req)
        );
        return reply.code(201).send({ passkey: res.passkey });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get(
    '/api/v1/auth/passkeys',
    {
      config: { rateLimit: AUTH_RATE_LIMITS.passkeyManage },
      schema: {
        tags: ['auth'],
        summary: "List the authenticated user's passkeys",
        response: { 200: responseSchema(z.object({ passkeys: z.array(PasskeySchema) })) },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.listPasskeys({}, buildMetadata(req));
        return reply.send({ passkeys: res.passkeys });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.delete<{ Params: z.infer<typeof PasskeyParamsSchema> }>(
    '/api/v1/auth/passkeys/:passkeyId',
    {
      config: { rateLimit: AUTH_RATE_LIMITS.passkeyManage },
      schema: {
        tags: ['auth'],
        summary: "Remove one of the authenticated user's passkeys",
        params: requestSchema(PasskeyParamsSchema),
        response: { 204: { type: 'null' } },
      },
    },
    async (req, reply) => {
      try {
        await client.deletePasskey({ passkeyId: req.params.passkeyId }, buildMetadata(req));
        return reply.code(204).send();
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
};
