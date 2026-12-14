// gRPC server boot — registers RescueServiceService on a grpc.Server
// and delegates bind/shutdown to @adopt-dont-shop/service-bootstrap.

import { Server } from '@grpc/grpc-js';

import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import type { BaseLogger } from '@adopt-dont-shop/observability';

import {
  startGrpcServer as startGrpcServerShared,
  type RunningGrpcServer,
} from '@adopt-dont-shop/service-bootstrap';

import { RescueV1 } from '@adopt-dont-shop/proto';

import type { RescueConfig } from '../config.js';
import { createPostcodesIoGeocoder, type Geocoder } from '../geocode.js';

import { adapt, adaptUnauth } from './adapter.js';
import { applyBillingEvent } from './billing-handlers.js';
import { getBillingStatus } from './billing-status-handlers.js';
import { createCheckoutSession } from './checkout-handlers.js';
import {
  countRescues,
  createRescue,
  registerRescue,
  deleteRescue,
  getRescue,
  getRescueNames,
  getRescueLocations,
  getRescueStatistics,
  inviteStaff,
  listRescues,
  sendRescueEmail,
  updateRescue,
  updateRescuePlan,
  clearRescuePlanOverride,
  verifyRescue,
} from './handlers.js';
import {
  acceptInvitation,
  cancelRescueInvitation,
  createStaffMember,
  endFosterPlacement,
  getFosterPlacement,
  getInvitationByToken,
  getMyStaffMembership,
  countFosterPlacements,
  listFosterPlacements,
  listRescueInvitations,
  listStaffMembers,
  makeCreateFosterPlacement,
  removeStaffMember,
  setStaffAdmin,
  updateStaffMember,
} from './staff-foster-handlers.js';
import { getDonationClickCounts, recordDonationClick } from './donation-click-handlers.js';
import {
  createApplicationQuestion,
  deleteApplicationQuestion,
  listApplicationQuestions,
  reorderApplicationQuestions,
  updateApplicationQuestion,
} from './application-question-handlers.js';
import {
  closeFosterRequest,
  getFosterRequest,
  listFosterRequests,
  makeCreateFosterRequest,
  respondToFosterRequest,
} from './foster-request-handlers.js';
import {
  getMyFosterProfile,
  listFosterProfiles,
  updateMyFosterProfile,
} from './foster-profile-handlers.js';
import {
  decideRecruitmentApplication,
  listMyRecruitmentApplications,
  listRecruitmentApplications,
  setRecruitmentAcceptance,
  submitRecruitmentApplication,
} from './recruitment-handlers.js';
import {
  getEmbedSettings,
  getPublicEmbedConfig,
  updateEmbedSettings,
} from './embed-settings-handlers.js';
import { checkSelfErasure } from './self-erasure-handlers.js';
import { createPetsClient, type PetsClient } from './pets-client.js';

export type CreateGrpcServerOptions = {
  config: RescueConfig;
  pool: Pool;
  nats: NatsConnection;
  logger: BaseLogger;
  // Injectable for tests; defaults to a real client at config.petsGrpcUrl.
  petsClient?: PetsClient;
  // Injectable for tests; defaults to postcodes.io. Geocodes rescue
  // postcodes on create/update for the swipe card's distance badge.
  geocoder?: Geocoder;
};

export type { RunningGrpcServer };

export const createGrpcServer = (opts: CreateGrpcServerOptions): Server => {
  const { config, pool, nats, logger } = opts;
  const deps = {
    pool,
    nats,
    geocode: opts.geocoder ?? createPostcodesIoGeocoder(),
    billingEnabled: config.billing.enabled,
  };
  const petsClient = opts.petsClient ?? createPetsClient({ address: config.petsGrpcUrl });
  const server = new Server();

  server.addService(RescueV1.RescueServiceService, {
    create: adapt(createRescue, { deps, logger }),
    // Public sign-up: pending rescue + owner membership. Only reachable via the
    // gateway's rate-limited POST /api/v1/rescues/register.
    registerRescue: adaptUnauth(registerRescue, { deps, logger }),
    // Public reads — anonymous (logged-out) visitors may see verified rescues
    // (basic, field-masked details) so they can browse before registering.
    get: adaptUnauth(getRescue, { deps, logger }),
    list: adaptUnauth(listRescues, { deps, logger }),
    getRescueLocations: adapt(getRescueLocations, { deps, logger }),
    update: adapt(updateRescue, { deps, logger }),
    verify: adapt(verifyRescue, { deps, logger }),
    delete: adapt(deleteRescue, { deps, logger }),
    inviteStaff: adapt(inviteStaff, { deps, logger }),
    getMyStaffMembership: adapt(getMyStaffMembership, { deps, logger }),
    // Self-service erasure pre-check - blocks erasing a rescue's last staff member.
    checkSelfErasure: adapt(checkSelfErasure, { deps, logger }),
    listStaffMembers: adapt(listStaffMembers, { deps, logger }),
    createStaffMember: adapt(createStaffMember, { deps, logger }),
    updateStaffMember: adapt(updateStaffMember, { deps, logger }),
    removeStaffMember: adapt(removeStaffMember, { deps, logger }),
    setStaffAdmin: adapt(setStaffAdmin, { deps, logger }),
    createFosterPlacement: adapt(makeCreateFosterPlacement(petsClient), { deps, logger }),
    listFosterPlacements: adapt(listFosterPlacements, { deps, logger }),
    countFosterPlacements: adapt(countFosterPlacements, { deps, logger }),
    getFosterPlacement: adapt(getFosterPlacement, { deps, logger }),
    endFosterPlacement: adapt(endFosterPlacement, { deps, logger }),
    // Public — the invitation token is the credential.
    getInvitationByToken: adaptUnauth(getInvitationByToken, { deps, logger }),
    acceptInvitation: adaptUnauth(acceptInvitation, { deps, logger }),
    listApplicationQuestions: adapt(listApplicationQuestions, { deps, logger }),
    createApplicationQuestion: adapt(createApplicationQuestion, { deps, logger }),
    updateApplicationQuestion: adapt(updateApplicationQuestion, { deps, logger }),
    deleteApplicationQuestion: adapt(deleteApplicationQuestion, { deps, logger }),
    reorderApplicationQuestions: adapt(reorderApplicationQuestions, { deps, logger }),
    updateRescuePlan: adapt(updateRescuePlan, { deps, logger }),
    clearRescuePlanOverride: adapt(clearRescuePlanOverride, { deps, logger }),
    applyBillingEvent: adapt(applyBillingEvent, { deps, logger }),
    createCheckoutSession: adapt(createCheckoutSession, { deps, logger }),
    getBillingStatus: adapt(getBillingStatus, { deps, logger }),
    getRescueStatistics: adapt(getRescueStatistics, { deps, logger }),
    countRescues: adapt(countRescues, { deps, logger }),
    // Public like `get` — visibility is decided in the handler.
    getRescueNames: adaptUnauth(getRescueNames, { deps, logger }),
    sendRescueEmail: adapt(sendRescueEmail, { deps, logger }),
    listRescueInvitations: adapt(listRescueInvitations, { deps, logger }),
    cancelRescueInvitation: adapt(cancelRescueInvitation, { deps, logger }),
    submitRecruitmentApplication: adapt(submitRecruitmentApplication, { deps, logger }),
    listRecruitmentApplications: adapt(listRecruitmentApplications, { deps, logger }),
    listMyRecruitmentApplications: adapt(listMyRecruitmentApplications, { deps, logger }),
    decideRecruitmentApplication: adapt(decideRecruitmentApplication, { deps, logger }),
    setRecruitmentAcceptance: adapt(setRecruitmentAcceptance, { deps, logger }),
    getMyFosterProfile: adapt(getMyFosterProfile, { deps, logger }),
    updateMyFosterProfile: adapt(updateMyFosterProfile, { deps, logger }),
    listFosterProfiles: adapt(listFosterProfiles, { deps, logger }),
    createFosterRequest: adapt(makeCreateFosterRequest(petsClient), { deps, logger }),
    respondToFosterRequest: adapt(respondToFosterRequest, { deps, logger }),
    getFosterRequest: adapt(getFosterRequest, { deps, logger }),
    listFosterRequests: adapt(listFosterRequests, { deps, logger }),
    closeFosterRequest: adapt(closeFosterRequest, { deps, logger }),
    // Public and anonymous: a visitor clicked a rescue's donate link.
    recordDonationClick: adaptUnauth(recordDonationClick, { deps, logger }),
    getDonationClickCounts: adapt(getDonationClickCounts, { deps, logger }),
    getEmbedSettings: adapt(getEmbedSettings, { deps, logger }),
    updateEmbedSettings: adapt(updateEmbedSettings, { deps, logger }),
    // Public and anonymous: the widget feed reads the theme of an opted-in rescue.
    getPublicEmbedConfig: adaptUnauth(getPublicEmbedConfig, { deps, logger }),
  });

  logger.info('gRPC RescueService registered', { count: 50, grpcPort: config.grpcPort });

  return server;
};

export const startGrpcServer = async (
  opts: CreateGrpcServerOptions
): Promise<RunningGrpcServer> => {
  const { config, logger } = opts;
  // Build + own the pets client here so it's closed on shutdown.
  const petsClient = opts.petsClient ?? createPetsClient({ address: config.petsGrpcUrl });
  const server = createGrpcServer({ ...opts, petsClient });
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
          resolve();
        });
      }),
  };
};
