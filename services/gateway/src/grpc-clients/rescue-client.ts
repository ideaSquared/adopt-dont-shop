// Promise-wrapped client for service.rescue.
//
// Phase 4.5 surface — full RescueService.{Create, Get, List, Update,
// Verify, InviteStaff}. The Phase 2.5 authenticate middleware already
// populates the x-user-* metadata for every authenticated request, so
// the routes that consume this client thread the same gRPC Metadata
// pattern as services/gateway/src/grpc-clients/pets-client.ts.
//
// The interface is exported so tests can substitute a mock; the
// routes depend on the shape, not the @grpc/grpc-js client.

import { credentials, Metadata, type CallOptions } from '@grpc/grpc-js';

import {
  RescueV1,
  type AcceptInvitationRequest,
  type ApplyBillingEventRequest,
  type ClearRescuePlanOverrideRequest,
  type ClearRescuePlanOverrideResponse,
  type ApplyBillingEventResponse,
  type CreateCheckoutSessionRequest,
  type CreateCheckoutSessionResponse,
  type GetBillingStatusRequest,
  type GetBillingStatusResponse,
  type AcceptInvitationResponse,
  type RegisterRescueRequest,
  type RegisterRescueResponse,
  type CancelRescueInvitationRequest,
  type CancelRescueInvitationResponse,
  type CountRescuesRequest,
  type CountRescuesResponse,
  type GetDonationClickCountsRequest,
  type GetDonationClickCountsResponse,
  type RecordDonationClickRequest,
  type RecordDonationClickResponse,
  type GetRescueNamesRequest,
  type GetRescueNamesResponse,
  type GetRescueLocationsRequest,
  type GetRescueLocationsResponse,
  type CreateApplicationQuestionRequest,
  type CreateApplicationQuestionResponse,
  type CountFosterPlacementsRequest,
  type CountFosterPlacementsResponse,
  type CreateFosterPlacementRequest,
  type CreateFosterPlacementResponse,
  type DeleteApplicationQuestionRequest,
  type DeleteApplicationQuestionResponse,
  type DecideRecruitmentApplicationRequest,
  type DecideRecruitmentApplicationResponse,
  type DeleteRescueRequest,
  type DeleteRescueResponse,
  type CreateRescueRequest,
  type CreateRescueResponse,
  type EndFosterPlacementRequest,
  type EndFosterPlacementResponse,
  type GetFosterPlacementRequest,
  type GetFosterPlacementResponse,
  type GetInvitationByTokenRequest,
  type GetInvitationByTokenResponse,
  type CreateStaffMemberRequest,
  type CreateStaffMemberResponse,
  type GetMyStaffMembershipRequest,
  type GetMyStaffMembershipResponse,
  type RescueCheckSelfErasureRequest,
  type RescueCheckSelfErasureResponse,
  type GetRescueRequest,
  type GetRescueResponse,
  type InviteStaffRequest,
  type InviteStaffResponse,
  type ListApplicationQuestionsRequest,
  type ListApplicationQuestionsResponse,
  type ReorderApplicationQuestionsRequest,
  type ReorderApplicationQuestionsResponse,
  type UpdateApplicationQuestionRequest,
  type UpdateApplicationQuestionResponse,
  type ListFosterPlacementsRequest,
  type ListFosterPlacementsResponse,
  type ListMyRecruitmentApplicationsRequest,
  type ListMyRecruitmentApplicationsResponse,
  type ListRecruitmentApplicationsRequest,
  type ListRecruitmentApplicationsResponse,
  type ListRescueInvitationsRequest,
  type ListRescueInvitationsResponse,
  type ListRescuesRequest,
  type ListRescuesResponse,
  type ListStaffMembersRequest,
  type ListStaffMembersResponse,
  type RemoveStaffMemberRequest,
  type RemoveStaffMemberResponse,
  type SetStaffAdminRequest,
  type SetStaffAdminResponse,
  type UpdateStaffMemberRequest,
  type UpdateStaffMemberResponse,
  type UpdateRescueRequest,
  type UpdateRescueResponse,
  type GetEmbedSettingsRequest,
  type GetEmbedSettingsResponse,
  type GetPublicEmbedConfigRequest,
  type GetPublicEmbedConfigResponse,
  type UpdateEmbedSettingsRequest,
  type UpdateEmbedSettingsResponse,
  type UpdateRescuePlanRequest,
  type UpdateRescuePlanResponse,
  type GetRescueStatisticsRequest,
  type GetRescueStatisticsResponse,
  type CloseFosterRequestRequest,
  type CloseFosterRequestResponse,
  type CreateFosterRequestRequest,
  type CreateFosterRequestResponse,
  type GetFosterRequestRequest,
  type GetFosterRequestResponse,
  type ListFosterRequestsRequest,
  type ListFosterRequestsResponse,
  type RespondToFosterRequestRequest,
  type RespondToFosterRequestResponse,
  type GetMyFosterProfileRequest,
  type GetMyFosterProfileResponse,
  type ListFosterProfilesRequest,
  type ListFosterProfilesResponse,
  type UpdateMyFosterProfileRequest,
  type UpdateMyFosterProfileResponse,
  type SetRecruitmentAcceptanceRequest,
  type SetRecruitmentAcceptanceResponse,
  type SubmitRecruitmentApplicationRequest,
  type SubmitRecruitmentApplicationResponse,
  type SendRescueEmailRequest,
  type SendRescueEmailResponse,
  type VerifyRescueRequest,
  type VerifyRescueResponse,
} from '@adopt-dont-shop/proto';

import { startGrpcTimer } from '@adopt-dont-shop/observability';

import { callWithResilience, getOrCreateCircuitBreaker } from './resilience.js';

export type CallBudget = { deadlineMs: number; maxRetries?: number };

export type RescueClient = {
  create(req: CreateRescueRequest, metadata: Metadata): Promise<CreateRescueResponse>;
  registerRescue(req: RegisterRescueRequest, metadata: Metadata): Promise<RegisterRescueResponse>;
  get(req: GetRescueRequest, metadata: Metadata): Promise<GetRescueResponse>;
  list(req: ListRescuesRequest, metadata: Metadata): Promise<ListRescuesResponse>;
  update(req: UpdateRescueRequest, metadata: Metadata): Promise<UpdateRescueResponse>;
  updateRescuePlan(
    req: UpdateRescuePlanRequest,
    metadata: Metadata
  ): Promise<UpdateRescuePlanResponse>;
  clearRescuePlanOverride(
    req: ClearRescuePlanOverrideRequest,
    metadata: Metadata
  ): Promise<ClearRescuePlanOverrideResponse>;
  applyBillingEvent(
    req: ApplyBillingEventRequest,
    metadata: Metadata
  ): Promise<ApplyBillingEventResponse>;
  createCheckoutSession(
    req: CreateCheckoutSessionRequest,
    metadata: Metadata
  ): Promise<CreateCheckoutSessionResponse>;
  getBillingStatus(
    req: GetBillingStatusRequest,
    metadata: Metadata
  ): Promise<GetBillingStatusResponse>;
  getRescueStatistics(
    req: GetRescueStatisticsRequest,
    metadata: Metadata
  ): Promise<GetRescueStatisticsResponse>;
  countRescues(req: CountRescuesRequest, metadata: Metadata): Promise<CountRescuesResponse>;
  recordDonationClick(
    req: RecordDonationClickRequest,
    metadata: Metadata
  ): Promise<RecordDonationClickResponse>;
  getDonationClickCounts(
    req: GetDonationClickCountsRequest,
    metadata: Metadata
  ): Promise<GetDonationClickCountsResponse>;
  /**
   * Batch id -> name lookup. Takes an optional per-call budget: the gRPC
   * deadline is enforced on the wire (the call is cancelled when it expires)
   * and `maxRetries: 0` turns the default retries off, for callers that treat
   * the result as optional decoration.
   */
  getRescueNames(
    req: GetRescueNamesRequest,
    metadata: Metadata,
    budget?: CallBudget
  ): Promise<GetRescueNamesResponse>;
  getRescueLocations(
    req: GetRescueLocationsRequest,
    metadata: Metadata,
    budget?: CallBudget
  ): Promise<GetRescueLocationsResponse>;
  sendRescueEmail(
    req: SendRescueEmailRequest,
    metadata: Metadata
  ): Promise<SendRescueEmailResponse>;
  verify(req: VerifyRescueRequest, metadata: Metadata): Promise<VerifyRescueResponse>;
  delete(req: DeleteRescueRequest, metadata: Metadata): Promise<DeleteRescueResponse>;
  inviteStaff(req: InviteStaffRequest, metadata: Metadata): Promise<InviteStaffResponse>;
  getMyStaffMembership(
    req: GetMyStaffMembershipRequest,
    metadata: Metadata
  ): Promise<GetMyStaffMembershipResponse>;
  checkSelfErasure(
    req: RescueCheckSelfErasureRequest,
    metadata: Metadata
  ): Promise<RescueCheckSelfErasureResponse>;
  listStaffMembers(
    req: ListStaffMembersRequest,
    metadata: Metadata
  ): Promise<ListStaffMembersResponse>;
  createStaffMember(
    req: CreateStaffMemberRequest,
    metadata: Metadata
  ): Promise<CreateStaffMemberResponse>;
  updateStaffMember(
    req: UpdateStaffMemberRequest,
    metadata: Metadata
  ): Promise<UpdateStaffMemberResponse>;
  removeStaffMember(
    req: RemoveStaffMemberRequest,
    metadata: Metadata
  ): Promise<RemoveStaffMemberResponse>;
  setStaffAdmin(req: SetStaffAdminRequest, metadata: Metadata): Promise<SetStaffAdminResponse>;
  listRescueInvitations(
    req: ListRescueInvitationsRequest,
    metadata: Metadata
  ): Promise<ListRescueInvitationsResponse>;
  cancelRescueInvitation(
    req: CancelRescueInvitationRequest,
    metadata: Metadata
  ): Promise<CancelRescueInvitationResponse>;
  getEmbedSettings(
    req: GetEmbedSettingsRequest,
    metadata: Metadata
  ): Promise<GetEmbedSettingsResponse>;
  updateEmbedSettings(
    req: UpdateEmbedSettingsRequest,
    metadata: Metadata
  ): Promise<UpdateEmbedSettingsResponse>;
  getPublicEmbedConfig(
    req: GetPublicEmbedConfigRequest,
    metadata: Metadata
  ): Promise<GetPublicEmbedConfigResponse>;
  createFosterPlacement(
    req: CreateFosterPlacementRequest,
    metadata: Metadata
  ): Promise<CreateFosterPlacementResponse>;
  listFosterPlacements(
    req: ListFosterPlacementsRequest,
    metadata: Metadata
  ): Promise<ListFosterPlacementsResponse>;
  countFosterPlacements(
    req: CountFosterPlacementsRequest,
    metadata: Metadata
  ): Promise<CountFosterPlacementsResponse>;
  getFosterPlacement(
    req: GetFosterPlacementRequest,
    metadata: Metadata
  ): Promise<GetFosterPlacementResponse>;
  endFosterPlacement(
    req: EndFosterPlacementRequest,
    metadata: Metadata
  ): Promise<EndFosterPlacementResponse>;
  getInvitationByToken(
    req: GetInvitationByTokenRequest,
    metadata: Metadata
  ): Promise<GetInvitationByTokenResponse>;
  acceptInvitation(
    req: AcceptInvitationRequest,
    metadata: Metadata
  ): Promise<AcceptInvitationResponse>;
  listApplicationQuestions(
    req: ListApplicationQuestionsRequest,
    metadata: Metadata
  ): Promise<ListApplicationQuestionsResponse>;
  createApplicationQuestion(
    req: CreateApplicationQuestionRequest,
    metadata: Metadata
  ): Promise<CreateApplicationQuestionResponse>;
  updateApplicationQuestion(
    req: UpdateApplicationQuestionRequest,
    metadata: Metadata
  ): Promise<UpdateApplicationQuestionResponse>;
  reorderApplicationQuestions(
    req: ReorderApplicationQuestionsRequest,
    metadata: Metadata
  ): Promise<ReorderApplicationQuestionsResponse>;
  deleteApplicationQuestion(
    req: DeleteApplicationQuestionRequest,
    metadata: Metadata
  ): Promise<DeleteApplicationQuestionResponse>;
  submitRecruitmentApplication(
    req: SubmitRecruitmentApplicationRequest,
    metadata: Metadata
  ): Promise<SubmitRecruitmentApplicationResponse>;
  listRecruitmentApplications(
    req: ListRecruitmentApplicationsRequest,
    metadata: Metadata
  ): Promise<ListRecruitmentApplicationsResponse>;
  listMyRecruitmentApplications(
    req: ListMyRecruitmentApplicationsRequest,
    metadata: Metadata
  ): Promise<ListMyRecruitmentApplicationsResponse>;
  decideRecruitmentApplication(
    req: DecideRecruitmentApplicationRequest,
    metadata: Metadata
  ): Promise<DecideRecruitmentApplicationResponse>;
  setRecruitmentAcceptance(
    req: SetRecruitmentAcceptanceRequest,
    metadata: Metadata
  ): Promise<SetRecruitmentAcceptanceResponse>;
  getMyFosterProfile(
    req: GetMyFosterProfileRequest,
    metadata: Metadata
  ): Promise<GetMyFosterProfileResponse>;
  updateMyFosterProfile(
    req: UpdateMyFosterProfileRequest,
    metadata: Metadata
  ): Promise<UpdateMyFosterProfileResponse>;
  listFosterProfiles(
    req: ListFosterProfilesRequest,
    metadata: Metadata
  ): Promise<ListFosterProfilesResponse>;
  createFosterRequest(
    req: CreateFosterRequestRequest,
    metadata: Metadata
  ): Promise<CreateFosterRequestResponse>;
  respondToFosterRequest(
    req: RespondToFosterRequestRequest,
    metadata: Metadata
  ): Promise<RespondToFosterRequestResponse>;
  getFosterRequest(
    req: GetFosterRequestRequest,
    metadata: Metadata
  ): Promise<GetFosterRequestResponse>;
  listFosterRequests(
    req: ListFosterRequestsRequest,
    metadata: Metadata
  ): Promise<ListFosterRequestsResponse>;
  closeFosterRequest(
    req: CloseFosterRequestRequest,
    metadata: Metadata
  ): Promise<CloseFosterRequestResponse>;
  close(): void;
};

export type CreateRescueClientOptions = {
  address: string;
};

// Default per-call deadline. Without one, a hung downstream service
// would hang the gateway request forever; 5s caps the blast radius
// and lets the caller fail fast with DEADLINE_EXCEEDED.
const DEFAULT_DEADLINE_MS = 5_000;

const SERVICE_NAME = 'service.rescue';

export const createRescueClient = (opts: CreateRescueClientOptions): RescueClient => {
  const stub = new RescueV1.RescueServiceClient(opts.address, credentials.createInsecure());
  const breaker = getOrCreateCircuitBreaker(SERVICE_NAME);

  const callUnary = <Req, Res>(
    fn: (
      req: Req,
      metadata: Metadata,
      options: Partial<CallOptions>,
      cb: (err: unknown, res: Res) => void
    ) => unknown,
    req: Req,
    metadata: Metadata,
    idempotent: boolean,
    budget?: CallBudget
  ): Promise<Res> =>
    callWithResilience<Res>(
      deadline =>
        new Promise<Res>((resolve, reject) => {
          const options: Partial<CallOptions> = { deadline };
          const method = fn.name || 'unknown';
          const stop = startGrpcTimer(SERVICE_NAME, method, 'out');
          fn.call(stub, req, metadata, options, (err: unknown, res: Res) => {
            const code =
              err &&
              typeof err === 'object' &&
              'code' in err &&
              typeof (err as { code?: unknown }).code === 'number'
                ? (err as { code: number }).code
                : err
                  ? 2 // UNKNOWN
                  : 0;
            stop(code);
            if (err) {
              reject(err);
              return;
            }
            resolve(res);
          });
        }),
      {
        service: SERVICE_NAME,
        deadlineMs: budget?.deadlineMs ?? DEFAULT_DEADLINE_MS,
        ...(budget?.maxRetries !== undefined && { maxRetries: budget.maxRetries }),
        idempotent,
        circuitBreaker: breaker,
      }
    );

  return {
    // ── Non-idempotent (writes / mutations) ──────────────────────────
    create: (req, metadata) => callUnary(stub.create, req, metadata, false),
    registerRescue: (req, metadata) => callUnary(stub.registerRescue, req, metadata, false),
    update: (req, metadata) => callUnary(stub.update, req, metadata, false),
    updateRescuePlan: (req, metadata) => callUnary(stub.updateRescuePlan, req, metadata, false),
    // Clearing an override that is already clear is a no-op, so a retry is safe.
    clearRescuePlanOverride: (req, metadata) =>
      callUnary(stub.clearRescuePlanOverride, req, metadata, true),
    // Safe to retry: the rescue service stores the event id, so a replay is a no-op.
    applyBillingEvent: (req, metadata) => callUnary(stub.applyBillingEvent, req, metadata, true),
    // A read: safe to retry.
    getBillingStatus: (req, metadata) => callUnary(stub.getBillingStatus, req, metadata, true),
    // Not retried: each call mints a new session.
    createCheckoutSession: (req, metadata) =>
      callUnary(stub.createCheckoutSession, req, metadata, false),
    sendRescueEmail: (req, metadata) => callUnary(stub.sendRescueEmail, req, metadata, false),
    verify: (req, metadata) => callUnary(stub.verify, req, metadata, false),
    delete: (req, metadata) => callUnary(stub.delete, req, metadata, false),
    inviteStaff: (req, metadata) => callUnary(stub.inviteStaff, req, metadata, false),
    createStaffMember: (req, metadata) => callUnary(stub.createStaffMember, req, metadata, false),
    updateStaffMember: (req, metadata) => callUnary(stub.updateStaffMember, req, metadata, false),
    removeStaffMember: (req, metadata) => callUnary(stub.removeStaffMember, req, metadata, false),
    // Setting the value a member already has is a no-op, so a retry is safe.
    setStaffAdmin: (req, metadata) => callUnary(stub.setStaffAdmin, req, metadata, true),
    cancelRescueInvitation: (req, metadata) =>
      callUnary(stub.cancelRescueInvitation, req, metadata, false),
    getEmbedSettings: (req, metadata) => callUnary(stub.getEmbedSettings, req, metadata, false),
    updateEmbedSettings: (req, metadata) =>
      callUnary(stub.updateEmbedSettings, req, metadata, false),
    getPublicEmbedConfig: (req, metadata) =>
      callUnary(stub.getPublicEmbedConfig, req, metadata, true),
    createFosterPlacement: (req, metadata) =>
      callUnary(stub.createFosterPlacement, req, metadata, false),
    endFosterPlacement: (req, metadata) => callUnary(stub.endFosterPlacement, req, metadata, false),
    createApplicationQuestion: (req, metadata) =>
      callUnary(stub.createApplicationQuestion, req, metadata, false),
    updateApplicationQuestion: (req, metadata) =>
      callUnary(stub.updateApplicationQuestion, req, metadata, false),
    reorderApplicationQuestions: (req, metadata) =>
      callUnary(stub.reorderApplicationQuestions, req, metadata, false),
    deleteApplicationQuestion: (req, metadata) =>
      callUnary(stub.deleteApplicationQuestion, req, metadata, false),
    acceptInvitation: (req, metadata) => callUnary(stub.acceptInvitation, req, metadata, false),
    submitRecruitmentApplication: (req, metadata) =>
      callUnary(stub.submitRecruitmentApplication, req, metadata, false),
    decideRecruitmentApplication: (req, metadata) =>
      callUnary(stub.decideRecruitmentApplication, req, metadata, false),
    setRecruitmentAcceptance: (req, metadata) =>
      callUnary(stub.setRecruitmentAcceptance, req, metadata, false),
    updateMyFosterProfile: (req, metadata) =>
      callUnary(stub.updateMyFosterProfile, req, metadata, false),
    // Not idempotent: a retry would send the broadcast twice.
    createFosterRequest: (req, metadata) =>
      callUnary(stub.createFosterRequest, req, metadata, false),
    respondToFosterRequest: (req, metadata) =>
      callUnary(stub.respondToFosterRequest, req, metadata, false),
    closeFosterRequest: (req, metadata) => callUnary(stub.closeFosterRequest, req, metadata, false),
    // Not idempotent: a retry would count the same click twice.
    recordDonationClick: (req, metadata) =>
      callUnary(stub.recordDonationClick, req, metadata, false),
    // ── Idempotent (reads) ───────────────────────────────────────────
    get: (req, metadata) => callUnary(stub.get, req, metadata, true),
    list: (req, metadata) => callUnary(stub.list, req, metadata, true),
    getRescueStatistics: (req, metadata) =>
      callUnary(stub.getRescueStatistics, req, metadata, true),
    countRescues: (req, metadata) => callUnary(stub.countRescues, req, metadata, true),
    getDonationClickCounts: (req, metadata) =>
      callUnary(stub.getDonationClickCounts, req, metadata, true),
    getRescueLocations: (req, metadata, budget) =>
      callUnary(stub.getRescueLocations, req, metadata, true, budget),
    getRescueNames: (req, metadata, budget) =>
      callUnary(stub.getRescueNames, req, metadata, true, budget),
    getMyStaffMembership: (req, metadata) =>
      callUnary(stub.getMyStaffMembership, req, metadata, true),
    checkSelfErasure: (req, metadata) => callUnary(stub.checkSelfErasure, req, metadata, true),
    listStaffMembers: (req, metadata) => callUnary(stub.listStaffMembers, req, metadata, true),
    listRescueInvitations: (req, metadata) =>
      callUnary(stub.listRescueInvitations, req, metadata, true),
    listFosterPlacements: (req, metadata) =>
      callUnary(stub.listFosterPlacements, req, metadata, true),
    countFosterPlacements: (req, metadata) =>
      callUnary(stub.countFosterPlacements, req, metadata, true),
    getFosterPlacement: (req, metadata) => callUnary(stub.getFosterPlacement, req, metadata, true),
    getInvitationByToken: (req, metadata) =>
      callUnary(stub.getInvitationByToken, req, metadata, true),
    listApplicationQuestions: (req, metadata) =>
      callUnary(stub.listApplicationQuestions, req, metadata, true),
    listRecruitmentApplications: (req, metadata) =>
      callUnary(stub.listRecruitmentApplications, req, metadata, true),
    listMyRecruitmentApplications: (req, metadata) =>
      callUnary(stub.listMyRecruitmentApplications, req, metadata, true),
    getMyFosterProfile: (req, metadata) => callUnary(stub.getMyFosterProfile, req, metadata, true),
    listFosterProfiles: (req, metadata) => callUnary(stub.listFosterProfiles, req, metadata, true),
    getFosterRequest: (req, metadata) => callUnary(stub.getFosterRequest, req, metadata, true),
    listFosterRequests: (req, metadata) => callUnary(stub.listFosterRequests, req, metadata, true),
    close: () => stub.close(),
  };
};
