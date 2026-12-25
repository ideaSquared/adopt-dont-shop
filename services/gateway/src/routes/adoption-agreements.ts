// REST → gRPC translation for adoption agreement templates and the per-rescue
// enable setting (issue #1951, step 1 of #1758).
//
//   GET  /api/v1/rescues/:rescueId/adoption-agreement/template           → GetCurrentAgreementTemplate
//   POST /api/v1/rescues/:rescueId/adoption-agreement/template/versions  → SaveAgreementTemplateVersion
//   GET  /api/v1/rescues/:rescueId/adoption-agreement/template/versions  → ListAgreementTemplateVersions
//   GET  /api/v1/rescues/:rescueId/adoption-agreement/settings           → GetAgreementSettings
//   PUT  /api/v1/rescues/:rescueId/adoption-agreement/settings           → UpdateAgreementSettings
//   POST /api/v1/applications/:applicationId/agreement/sign              → SignAgreement (#1952)
//   GET  /api/v1/applications/:applicationId/agreement/to-sign           → GetAgreementToSign (#1956)
//   GET  /api/v1/applications/:applicationId/agreement                   → GetAgreement (#1953)
//   GET  /api/v1/applications/:applicationId/agreement/status            → GetAgreementStatus (#1958)
//   GET  /api/v1/applications/:applicationId/agreement/download          → DownloadAgreement (#1953)
//
// No business logic and no authorisation here: validation of the template text, the
// RESCUE_SETTINGS_UPDATE gate and every signing rule (owner, status, template version, consent)
// live in the applications service handlers. The body schemas only cap size so an oversized
// payload is a 400 before it reaches gRPC.

import type { FastifyInstance } from 'fastify';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';
import { handleGrpcError } from '../middleware/grpc-error.js';
import { buildMetadata } from '../middleware/metadata.js';

import { BODY_BOUNDS } from './body-bounds.js';

export type AdoptionAgreementRoutesOptions = {
  client: ApplicationsClient;
};

const RL_WRITE = { max: 30, timeWindow: '1 minute' } as const;
const RL_READ = { max: 120, timeWindow: '1 minute' } as const;
const RL_SIGN = { max: 10, timeWindow: '1 minute' } as const;
const RL_DOWNLOAD = { max: 30, timeWindow: '1 minute' } as const;

// The service enforces 200 characters; this only stops an oversized payload early.
const TYPED_NAME_MAX = 400;

// Matches the service's 20,000 character body limit, with headroom for the title.
const TEMPLATE_BODY_MAX = 20_000;

type RescueParams = { Params: { rescueId: string } };

export function registerAdoptionAgreementRoutes(
  app: FastifyInstance,
  opts: AdoptionAgreementRoutesOptions
): void {
  const { client } = opts;
  const base = '/api/v1/rescues/:rescueId/adoption-agreement';

  app.get<RescueParams>(
    `${base}/template`,
    {
      config: { rateLimit: RL_READ },
      schema: { tags: ['adoption-agreements'], summary: 'Get the current agreement template' },
    },
    async (req, reply) => {
      try {
        const res = await client.getCurrentAgreementTemplate(
          { rescueId: req.params.rescueId },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: res.version ?? null });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<RescueParams>(
    `${base}/template/versions`,
    {
      config: { rateLimit: RL_READ },
      schema: { tags: ['adoption-agreements'], summary: 'List agreement template versions' },
    },
    async (req, reply) => {
      try {
        const res = await client.listAgreementTemplateVersions(
          { rescueId: req.params.rescueId },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: res.versions });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.post<RescueParams & { Body: { title: string; body: string } }>(
    `${base}/template/versions`,
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['adoption-agreements'],
        summary: 'Save a new agreement template version',
        body: {
          type: 'object',
          required: ['title', 'body'],
          properties: {
            title: BODY_BOUNDS.name,
            body: { type: 'string', maxLength: TEMPLATE_BODY_MAX },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.saveAgreementTemplateVersion(
          { rescueId: req.params.rescueId, title: req.body.title, body: req.body.body },
          buildMetadata(req)
        );
        return reply.code(201).send({ success: true, data: res.version });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<RescueParams>(
    `${base}/settings`,
    {
      config: { rateLimit: RL_READ },
      schema: { tags: ['adoption-agreements'], summary: 'Get the agreement setting' },
    },
    async (req, reply) => {
      try {
        const res = await client.getAgreementSettings(
          { rescueId: req.params.rescueId },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: res.settings });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.put<RescueParams & { Body: { enabled: boolean } }>(
    `${base}/settings`,
    {
      config: { rateLimit: RL_WRITE },
      schema: {
        tags: ['adoption-agreements'],
        summary: 'Turn adoption agreements on or off for a rescue',
        body: {
          type: 'object',
          required: ['enabled'],
          properties: { enabled: { type: 'boolean' } },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.updateAgreementSettings(
          { rescueId: req.params.rescueId, enabled: req.body.enabled },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: res.settings });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // Rate limited tighter than other writes: a signature is a one-off act, so a client hammering
  // this route is a bug or an attack.
  app.post<{
    Params: { applicationId: string };
    Body: {
      templateVersionId: string;
      typedName: string;
      consent: boolean;
      contentSha256?: string;
    };
  }>(
    '/api/v1/applications/:applicationId/agreement/sign',
    {
      config: { rateLimit: RL_SIGN },
      schema: {
        tags: ['adoption-agreements'],
        summary: 'Sign the rescue adoption agreement for an approved application',
        body: {
          type: 'object',
          required: ['templateVersionId', 'typedName', 'consent'],
          properties: {
            templateVersionId: BODY_BOUNDS.token,
            typedName: { type: 'string', maxLength: TYPED_NAME_MAX },
            consent: { type: 'boolean' },
            // Not required here: the service answers 409 without it, which the client shows as
            // "cannot be signed". A 400 would be shown as a problem with the typed name.
            contentSha256: BODY_BOUNDS.token,
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const res = await client.signAgreement(
          {
            applicationId: req.params.applicationId,
            templateVersionId: req.body.templateVersionId,
            typedName: req.body.typedName,
            consent: req.body.consent,
            contentSha256: req.body.contentSha256,
          },
          buildMetadata(req)
        );
        return reply.code(201).send({ success: true, data: res.agreement });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Params: { applicationId: string } }>(
    '/api/v1/applications/:applicationId/agreement/to-sign',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['adoption-agreements'],
        summary: 'Get the agreement the adopter is asked to sign, or null when there is none',
      },
    },
    async (req, reply) => {
      try {
        const res = await client.getAgreementToSign(
          { applicationId: req.params.applicationId },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: res.agreement ?? null });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Params: { applicationId: string } }>(
    '/api/v1/applications/:applicationId/agreement',
    {
      config: { rateLimit: RL_READ },
      schema: { tags: ['adoption-agreements'], summary: 'Get the signed agreement metadata' },
    },
    async (req, reply) => {
      try {
        const res = await client.getAgreement(
          { applicationId: req.params.applicationId },
          buildMetadata(req)
        );
        return reply.send({ success: true, data: res.agreement });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  app.get<{ Params: { applicationId: string } }>(
    '/api/v1/applications/:applicationId/agreement/status',
    {
      config: { rateLimit: RL_READ },
      schema: {
        tags: ['adoption-agreements'],
        summary: 'Get whether an application has a signed agreement or is waiting for one',
      },
    },
    async (req, reply) => {
      try {
        const res = await client.getAgreementStatus(
          { applicationId: req.params.applicationId },
          buildMetadata(req)
        );
        return reply.send({
          success: true,
          data: {
            enabled: res.enabled,
            awaitingSignature: res.awaitingSignature,
            petNameUnprintable: res.petNameUnprintable,
            rescueNameUnprintable: res.rescueNameUnprintable,
            agreement: res.agreement ?? null,
          },
        });
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );

  // Streams the stored bytes through the gateway: no storage URL, raw or signed, is ever issued.
  // The service has already checked access and re-verified the SHA-256 by the time we reply.
  app.get<{ Params: { applicationId: string } }>(
    '/api/v1/applications/:applicationId/agreement/download',
    {
      config: { rateLimit: RL_DOWNLOAD },
      schema: {
        tags: ['adoption-agreements'],
        summary: 'Download the signed agreement PDF',
        produces: ['application/pdf'],
      },
    },
    async (req, reply) => {
      try {
        const res = await client.downloadAgreement(
          { applicationId: req.params.applicationId },
          buildMetadata(req)
        );
        // A fixed name: nothing from the request path goes into a response header.
        return reply
          .header('Content-Type', 'application/pdf')
          .header('Content-Disposition', 'attachment; filename="adoption-agreement.pdf"')
          .header('Cache-Control', 'private, no-store')
          .header('X-Content-Type-Options', 'nosniff')
          .send(Buffer.from(res.pdf));
      } catch (err) {
        return handleGrpcError(err, reply);
      }
    }
  );
}
