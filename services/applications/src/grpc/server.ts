// gRPC server boot — registers ApplicationServiceService on a grpc.Server
// and delegates bind/shutdown to @adopt-dont-shop/service-bootstrap.

import { Server } from '@grpc/grpc-js';

import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';

import {
  startGrpcServer as startGrpcServerShared,
  type RunningGrpcServer,
} from '@adopt-dont-shop/service-bootstrap';

import { ApplicationsV1 } from '@adopt-dont-shop/proto';

import type { ApplicationsConfig } from '../config.js';

import { adapt, adaptUnauth } from './adapter.js';
import {
  getApplicationDefaults,
  updateApplicationDefaults,
} from './application-defaults-handlers.js';
import {
  deleteApplicationDraft,
  getApplicationDraft,
  saveApplicationDraft,
} from './application-draft-handlers.js';
import {
  getApplicationPreferences,
  updateApplicationPreferences,
} from './application-preferences-handlers.js';
import {
  getAgreementSettings,
  getCurrentAgreementTemplate,
  listAgreementTemplateVersions,
  saveAgreementTemplateVersion,
  updateAgreementSettings,
} from './agreement-template-handlers.js';
import { countAdoptedAdopters } from './attribution-handlers.js';
import { getCheckInSettings, updateCheckInSettings } from './check-in-handlers.js';
import { listMyPendingCheckIns, respondToCheckIn } from './check-in-response-handlers.js';
import { makeStartDraft, makeSubmitDraft, saveDraftAnswers } from './handlers.js';
import { listHomeVisits, listMyHomeVisits, updateHomeVisit } from './home-visit-handlers.js';
import { exportUserAgreements } from './agreement-export-handlers.js';
import {
  downloadAgreement,
  getAgreement,
  makeGetAgreementStatus,
} from './agreement-read-handlers.js';
import { makeSignAgreement } from './agreement-sign-handlers.js';
import { makeGetAgreementToSign } from './agreement-to-sign-handlers.js';
import { createPetsClient, type PetsClient } from './pets-client.js';
import { createAuthClient, type AuthClient } from './auth-client.js';
import { createRescueClient, type RescueClient } from './rescue-client.js';
import { addDocument, listDocuments, removeDocument } from './document-handlers.js';
import { getLandlordConsent, updateLandlordConsent } from './landlord-consent-handlers.js';
import { createNotificationsClient, type NotificationsClient } from './notifications-client.js';
import { updateReferenceCheck } from './reference-check-handlers.js';
import { listReferenceChecks } from './reference-check-list-handlers.js';
import { makeSendReferenceRequest } from './reference-request-send-handlers.js';
import { getReferenceRequest, submitReferenceResponse } from './reference-response-handlers.js';
import { listCheckIns } from './rescue-check-in-handlers.js';
import { getApplication, listApplications } from './read-handlers.js';
import { getStats } from './stats-handlers.js';
import { makeWaitlistHandlers } from './waitlist-handlers.js';
import { addTimelineNote, listTimelineNotes } from './timeline-notes-handlers.js';
import {
  approve,
  completeHomeVisit,
  markAdopted,
  reject,
  scheduleHomeVisit,
  startReview,
  withdraw,
} from './review-handlers.js';
import {
  bookVisitSlot,
  cancelVisitBooking,
  createVisitSlot,
  deleteVisitSlot,
  listAvailableVisitSlots,
  listVisitSlots,
  rescheduleVisitBooking,
} from './visit-booking-handlers.js';
import { type ServiceLogger } from '../logger.js';

export type CreateGrpcServerOptions = {
  config: ApplicationsConfig;
  pool: Pool;
  nats: NatsConnection;
  logger: ServiceLogger;
  // Injected for StartDraft's pet → rescue lookup. Optional: when
  // omitted (createGrpcServer called directly, e.g. in tests) a lazy
  // client is built from config.petsGrpcUrl. startGrpcServer always
  // builds + owns one so it can close it on shutdown.
  petsClient?: PetsClient;
  // Injected for UpdateHomeVisit's check that an assigned checker is staff of the rescue, and for
  // SignAgreement's rescue name lookup. Same optional-with-lazy-default shape as petsClient.
  rescueClient?: RescueClient;
  // Injected for SendReferenceRequest's email. Same optional-with-lazy-default shape.
  notificationsClient?: NotificationsClient;
  // The rescue lookup SendReferenceRequest makes. Defaults to rescueClient; startGrpcServer gives
  // it a short single-attempt deadline (see SEND_REFERENCE_DEADLINES).
  referenceRescueClient?: RescueClient;
  // Injected for SendReferenceRequest's applicant first name. Same optional-with-lazy-default shape.
  authClient?: AuthClient;
};

// SendReferenceRequest holds a row lock while it calls other services, and the gateway gives the
// whole RPC 5 s. One attempt each, 1.5 s for the rescue and applicant lookups (made together) then
// 2.5 s for the email, so a slow dependency fails the send inside that budget instead of timing the
// caller out while the email still goes out and a retry sends another.
const LOOKUP_DEADLINE_MS = 1_500;
const SEND_EMAIL_DEADLINE_MS = 2_500;

export type { RunningGrpcServer };

export const createGrpcServer = (opts: CreateGrpcServerOptions): Server => {
  const { config, pool, nats, logger } = opts;
  const deps = { pool, nats };
  const petsClient = opts.petsClient ?? createPetsClient({ address: config.petsGrpcUrl });
  const rescueClient = opts.rescueClient ?? createRescueClient({ address: config.rescueGrpcUrl });
  const notificationsClient =
    opts.notificationsClient ??
    createNotificationsClient({
      address: config.notificationsGrpcUrl,
      deadlineMs: SEND_EMAIL_DEADLINE_MS,
      maxRetries: 0,
    });
  const authClient =
    opts.authClient ??
    createAuthClient({ address: config.authGrpcUrl, deadlineMs: LOOKUP_DEADLINE_MS });
  const waitlist = makeWaitlistHandlers(petsClient, logger);
  const slotFreed = { petsClient, logger };
  const server = new Server();

  server.addService(ApplicationsV1.ApplicationServiceService, {
    // Draft lifecycle (handlers.ts).
    startDraft: adapt(makeStartDraft(petsClient), { deps, logger }),
    saveDraftAnswers: adapt(saveDraftAnswers, { deps, logger }),
    submitDraft: adapt(makeSubmitDraft(petsClient), { deps, logger }),
    // Review / visit / decision (review-handlers.ts)
    startReview: adapt(startReview, { deps, logger }),
    scheduleHomeVisit: adapt((d, p, r) => scheduleHomeVisit(d, p, r, rescueClient), {
      deps,
      logger,
    }),
    completeHomeVisit: adapt(completeHomeVisit, { deps, logger }),
    // approve / reject / withdraw free a slot, so they invite the next waitlisted adopter.
    approve: adapt((d, p, r) => approve(d, p, r, slotFreed), { deps, logger }),
    reject: adapt((d, p, r) => reject(d, p, r, slotFreed), { deps, logger }),
    withdraw: adapt((d, p, r) => withdraw(d, p, r, slotFreed), { deps, logger }),
    markAdopted: adapt(markAdopted, { deps, logger }),
    // Query side (read-handlers.ts)
    get: adapt(getApplication, { deps, logger }),
    list: adapt(listApplications, { deps, logger }),
    // Stats (stats-handlers.ts)
    getStats: adapt(getStats, { deps, logger }),
    // Cross-service attribution (attribution-handlers.ts)
    countAdoptedAdopters: adapt(countAdoptedAdopters, { deps, logger }),
    // Document metadata (document-handlers.ts)
    addDocument: adapt(addDocument, { deps, logger }),
    listDocuments: adapt(listDocuments, { deps, logger }),
    removeDocument: adapt(removeDocument, { deps, logger }),
    // Application defaults (application-defaults-handlers.ts)
    getApplicationDefaults: adapt(getApplicationDefaults, { deps, logger }),
    updateApplicationDefaults: adapt(updateApplicationDefaults, { deps, logger }),
    // Application drafts — autosave scratchpad (application-draft-handlers.ts)
    getApplicationDraft: adapt(getApplicationDraft, { deps, logger }),
    saveApplicationDraft: adapt(saveApplicationDraft, { deps, logger }),
    deleteApplicationDraft: adapt(deleteApplicationDraft, { deps, logger }),
    // Home visit scheduling detail (home-visit-handlers.ts)
    listHomeVisits: adapt(listHomeVisits, { deps, logger }),
    updateHomeVisit: adapt((d, p, r) => updateHomeVisit(d, p, r, rescueClient), { deps, logger }),
    listMyHomeVisits: adapt(listMyHomeVisits, { deps, logger }),
    // Visit slots and adopter booking (visit-booking-handlers.ts)
    createVisitSlot: adapt((d, p, r) => createVisitSlot(d, p, r, rescueClient), { deps, logger }),
    listVisitSlots: adapt(listVisitSlots, { deps, logger }),
    deleteVisitSlot: adapt(deleteVisitSlot, { deps, logger }),
    listAvailableVisitSlots: adapt(listAvailableVisitSlots, { deps, logger }),
    bookVisitSlot: adapt(bookVisitSlot, { deps, logger }),
    rescheduleVisitBooking: adapt(rescheduleVisitBooking, { deps, logger }),
    cancelVisitBooking: adapt(cancelVisitBooking, { deps, logger }),
    // Applicant application preferences (application-preferences-handlers.ts)
    getApplicationPreferences: adapt(getApplicationPreferences, { deps, logger }),
    updateApplicationPreferences: adapt(updateApplicationPreferences, { deps, logger }),
    // Reference checks (reference-check-handlers.ts, reference-check-list-handlers.ts)
    updateReferenceCheck: adapt(updateReferenceCheck, { deps, logger }),
    listReferenceChecks: adapt(listReferenceChecks, { deps, logger }),
    sendReferenceRequest: adapt(
      makeSendReferenceRequest({
        rescueClient: opts.referenceRescueClient ?? rescueClient,
        authClient,
        notificationsClient,
        frontendUrl: config.frontendUrl,
        logger,
      }),
      { deps, logger }
    ),
    // Timeline notes (timeline-notes-handlers.ts)
    addTimelineNote: adapt(addTimelineNote, { deps, logger }),
    listTimelineNotes: adapt(listTimelineNotes, { deps, logger }),
    // Post-adoption check-in settings (check-in-handlers.ts)
    getCheckInSettings: adapt(getCheckInSettings, { deps, logger }),
    updateCheckInSettings: adapt(updateCheckInSettings, { deps, logger }),
    // Adopter check-in answers (check-in-response-handlers.ts)
    listMyPendingCheckIns: adapt(listMyPendingCheckIns, { deps, logger }),
    respondToCheckIn: adapt(respondToCheckIn, { deps, logger }),
    // Rescue staff view of check-ins (rescue-check-in-handlers.ts)
    listCheckIns: adapt(listCheckIns, { deps, logger }),
    // Adoption agreement templates + per-rescue enable setting (agreement-template-handlers.ts)
    saveAgreementTemplateVersion: adapt(saveAgreementTemplateVersion, { deps, logger }),
    getCurrentAgreementTemplate: adapt(getCurrentAgreementTemplate, { deps, logger }),
    listAgreementTemplateVersions: adapt(listAgreementTemplateVersions, { deps, logger }),
    getAgreementSettings: adapt(getAgreementSettings, { deps, logger }),
    updateAgreementSettings: adapt(updateAgreementSettings, { deps, logger }),
    signAgreement: adapt(makeSignAgreement({ petsClient, rescueClient }), { deps, logger }),
    getAgreementToSign: adapt(makeGetAgreementToSign({ petsClient, rescueClient }), {
      deps,
      logger,
    }),
    getAgreement: adapt(getAgreement, { deps, logger }),
    downloadAgreement: adapt(downloadAgreement, { deps, logger }),
    getAgreementStatus: adapt(makeGetAgreementStatus({ petsClient, rescueClient }), {
      deps,
      logger,
    }),
    exportUserAgreements: adapt(exportUserAgreements, { deps, logger }),
    // Landlord consent (landlord-consent-handlers.ts)
    getLandlordConsent: adapt(getLandlordConsent, { deps, logger }),
    updateLandlordConsent: adapt(updateLandlordConsent, { deps, logger }),
    // Application cap waitlist (waitlist-handlers.ts)
    joinWaitlist: adapt(waitlist.joinWaitlist, { deps, logger }),
    leaveWaitlist: adapt(waitlist.leaveWaitlist, { deps, logger }),
    getMyWaitlistPosition: adapt(waitlist.getMyWaitlistPosition, { deps, logger }),
    listWaitlist: adapt(waitlist.listWaitlist, { deps, logger }),
    getPetApplicationCapacity: adaptUnauth(waitlist.getPetApplicationCapacity, { deps, logger }),
    // Referee answers through an emailed token link, no account (reference-response-handlers.ts)
    getReferenceRequest: adaptUnauth(getReferenceRequest, { deps, logger }),
    submitReferenceResponse: adaptUnauth(submitReferenceResponse, { deps, logger }),
  });

  logger.info('gRPC ApplicationService registered', { count: 47, grpcPort: config.grpcPort });

  return server;
};

export const startGrpcServer = async (
  opts: CreateGrpcServerOptions
): Promise<RunningGrpcServer> => {
  const { config, logger } = opts;
  // Build + own the pets client here so it's closed on shutdown.
  const petsClient = opts.petsClient ?? createPetsClient({ address: config.petsGrpcUrl });
  const rescueClient = opts.rescueClient ?? createRescueClient({ address: config.rescueGrpcUrl });
  const notificationsClient =
    opts.notificationsClient ??
    createNotificationsClient({
      address: config.notificationsGrpcUrl,
      deadlineMs: SEND_EMAIL_DEADLINE_MS,
      maxRetries: 0,
    });
  const referenceRescueClient =
    opts.referenceRescueClient ??
    createRescueClient({
      address: config.rescueGrpcUrl,
      deadlineMs: LOOKUP_DEADLINE_MS,
      maxRetries: 0,
    });
  const authClient =
    opts.authClient ??
    createAuthClient({ address: config.authGrpcUrl, deadlineMs: LOOKUP_DEADLINE_MS });
  const server = createGrpcServer({
    ...opts,
    petsClient,
    rescueClient,
    notificationsClient,
    referenceRescueClient,
    authClient,
  });
  const running = await startGrpcServerShared(server, config, logger);

  return {
    ...running,
    shutdown: () =>
      new Promise<void>(resolve => {
        server.tryShutdown(err => {
          if (err) {
            logger.error('gRPC server shutdown error', {}, err);
          }
          try {
            petsClient.close();
          } catch (closeErr) {
            logger.error('pets client close error', {}, closeErr);
          }
          try {
            rescueClient.close();
          } catch (closeErr) {
            logger.error('rescue client close error', {}, closeErr);
          }
          try {
            referenceRescueClient.close();
          } catch (closeErr) {
            logger.error('reference rescue client close error', {}, closeErr);
          }
          try {
            authClient.close();
          } catch (closeErr) {
            logger.error('auth client close error', {}, closeErr);
          }
          try {
            notificationsClient.close();
          } catch (closeErr) {
            logger.error('notifications client close error', {}, closeErr);
          }
          resolve();
        });
      }),
  };
};
