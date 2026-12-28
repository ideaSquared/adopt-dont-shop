// Promise-wrapped client for service.applications.
//
// Phase 5.3d surface — all 12 ApplicationService RPCs. Same
// Promise-wrapped shape as the other grpc-clients (moderation / audit /
// matching / rescue / pets / auth).
//
// The interface is exported so tests can substitute a mock; the routes
// depend on the shape, not the @grpc/grpc-js client.

import { credentials, Metadata, type CallOptions } from '@grpc/grpc-js';

import {
  ApplicationsV1,
  type AddDocumentRequest,
  type AddDocumentResponse,
  type AddTimelineNoteRequest,
  type DownloadAgreementRequest,
  type ExportUserAgreementsRequest,
  type ExportUserAgreementsResponse,
  type DownloadAgreementResponse,
  type GetAgreementRequest,
  type GetAgreementResponse,
  type GetAgreementStatusRequest,
  type GetAgreementStatusResponse,
  type GetAgreementSettingsRequest,
  type GetAgreementSettingsResponse,
  type GetAgreementToSignRequest,
  type GetAgreementToSignResponse,
  type GetCurrentAgreementTemplateRequest,
  type GetCurrentAgreementTemplateResponse,
  type ListAgreementTemplateVersionsRequest,
  type ListAgreementTemplateVersionsResponse,
  type SaveAgreementTemplateVersionRequest,
  type SaveAgreementTemplateVersionResponse,
  type SignAgreementRequest,
  type SignAgreementResponse,
  type UpdateAgreementSettingsRequest,
  type UpdateAgreementSettingsResponse,
  type AddTimelineNoteResponse,
  type ApproveRequest,
  type ApproveResponse,
  type CompleteHomeVisitRequest,
  type CompleteHomeVisitResponse,
  type DeleteApplicationDraftRequest,
  type DeleteApplicationDraftResponse,
  type GetApplicationDefaultsRequest,
  type GetApplicationDefaultsResponse,
  type GetApplicationDraftRequest,
  type GetApplicationDraftResponse,
  type GetApplicationPreferencesRequest,
  type GetApplicationPreferencesResponse,
  type GetApplicationRequest,
  type GetLandlordConsentRequest,
  type GetLandlordConsentResponse,
  type GetApplicationResponse,
  type GetCheckInSettingsRequest,
  type GetCheckInSettingsResponse,
  type GetStatsRequest,
  type GetStatsResponse,
  type ListApplicationsRequest,
  type ListApplicationsResponse,
  type ListDocumentsRequest,
  type ListDocumentsResponse,
  type ListHomeVisitsRequest,
  type ListHomeVisitsResponse,
  type ListMyHomeVisitsRequest,
  type ListMyHomeVisitsResponse,
  type ListTimelineNotesRequest,
  type ListTimelineNotesResponse,
  type MarkAdoptedRequest,
  type MarkAdoptedResponse,
  type RejectRequest,
  type RejectResponse,
  type RemoveDocumentRequest,
  type RemoveDocumentResponse,
  type SaveApplicationDraftRequest,
  type SaveApplicationDraftResponse,
  type SaveDraftAnswersRequest,
  type SaveDraftAnswersResponse,
  type ScheduleHomeVisitRequest,
  type ScheduleHomeVisitResponse,
  type StartDraftRequest,
  type StartDraftResponse,
  type StartReviewRequest,
  type StartReviewResponse,
  type SubmitDraftRequest,
  type SubmitDraftResponse,
  type UpdateApplicationDefaultsRequest,
  type UpdateApplicationDefaultsResponse,
  type UpdateApplicationPreferencesRequest,
  type UpdateLandlordConsentRequest,
  type UpdateLandlordConsentResponse,
  type UpdateApplicationPreferencesResponse,
  type UpdateCheckInSettingsRequest,
  type UpdateCheckInSettingsResponse,
  type UpdateHomeVisitRequest,
  type UpdateHomeVisitResponse,
  type SendReferenceRequestRequest,
  type SendReferenceRequestResponse,
  type UpdateReferenceCheckRequest,
  type UpdateReferenceCheckResponse,
  type WithdrawRequest,
  type WithdrawResponse,
} from '@adopt-dont-shop/proto';

import { startGrpcTimer } from '@adopt-dont-shop/observability';

import { callWithResilience, getOrCreateCircuitBreaker } from './resilience.js';

export type ApplicationsClient = {
  startDraft(req: StartDraftRequest, metadata: Metadata): Promise<StartDraftResponse>;
  saveDraftAnswers(
    req: SaveDraftAnswersRequest,
    metadata: Metadata
  ): Promise<SaveDraftAnswersResponse>;
  submitDraft(req: SubmitDraftRequest, metadata: Metadata): Promise<SubmitDraftResponse>;
  startReview(req: StartReviewRequest, metadata: Metadata): Promise<StartReviewResponse>;
  scheduleHomeVisit(
    req: ScheduleHomeVisitRequest,
    metadata: Metadata
  ): Promise<ScheduleHomeVisitResponse>;
  completeHomeVisit(
    req: CompleteHomeVisitRequest,
    metadata: Metadata
  ): Promise<CompleteHomeVisitResponse>;
  approve(req: ApproveRequest, metadata: Metadata): Promise<ApproveResponse>;
  reject(req: RejectRequest, metadata: Metadata): Promise<RejectResponse>;
  withdraw(req: WithdrawRequest, metadata: Metadata): Promise<WithdrawResponse>;
  markAdopted(req: MarkAdoptedRequest, metadata: Metadata): Promise<MarkAdoptedResponse>;
  get(req: GetApplicationRequest, metadata: Metadata): Promise<GetApplicationResponse>;
  list(req: ListApplicationsRequest, metadata: Metadata): Promise<ListApplicationsResponse>;
  getStats(req: GetStatsRequest, metadata: Metadata): Promise<GetStatsResponse>;
  addDocument(req: AddDocumentRequest, metadata: Metadata): Promise<AddDocumentResponse>;
  listDocuments(req: ListDocumentsRequest, metadata: Metadata): Promise<ListDocumentsResponse>;
  removeDocument(req: RemoveDocumentRequest, metadata: Metadata): Promise<RemoveDocumentResponse>;
  getApplicationDefaults(
    req: GetApplicationDefaultsRequest,
    metadata: Metadata
  ): Promise<GetApplicationDefaultsResponse>;
  updateApplicationDefaults(
    req: UpdateApplicationDefaultsRequest,
    metadata: Metadata
  ): Promise<UpdateApplicationDefaultsResponse>;
  getApplicationDraft(
    req: GetApplicationDraftRequest,
    metadata: Metadata
  ): Promise<GetApplicationDraftResponse>;
  saveApplicationDraft(
    req: SaveApplicationDraftRequest,
    metadata: Metadata
  ): Promise<SaveApplicationDraftResponse>;
  deleteApplicationDraft(
    req: DeleteApplicationDraftRequest,
    metadata: Metadata
  ): Promise<DeleteApplicationDraftResponse>;
  listHomeVisits(req: ListHomeVisitsRequest, metadata: Metadata): Promise<ListHomeVisitsResponse>;
  updateHomeVisit(
    req: UpdateHomeVisitRequest,
    metadata: Metadata
  ): Promise<UpdateHomeVisitResponse>;
  listMyHomeVisits(
    req: ListMyHomeVisitsRequest,
    metadata: Metadata
  ): Promise<ListMyHomeVisitsResponse>;
  createVisitSlot(
    req: ApplicationsV1.CreateVisitSlotRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.CreateVisitSlotResponse>;
  listVisitSlots(
    req: ApplicationsV1.ListVisitSlotsRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.ListVisitSlotsResponse>;
  deleteVisitSlot(
    req: ApplicationsV1.DeleteVisitSlotRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.DeleteVisitSlotResponse>;
  listAvailableVisitSlots(
    req: ApplicationsV1.ListAvailableVisitSlotsRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.ListAvailableVisitSlotsResponse>;
  bookVisitSlot(
    req: ApplicationsV1.BookVisitSlotRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.BookVisitSlotResponse>;
  rescheduleVisitBooking(
    req: ApplicationsV1.RescheduleVisitBookingRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.RescheduleVisitBookingResponse>;
  cancelVisitBooking(
    req: ApplicationsV1.CancelVisitBookingRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.CancelVisitBookingResponse>;
  getApplicationPreferences(
    req: GetApplicationPreferencesRequest,
    metadata: Metadata
  ): Promise<GetApplicationPreferencesResponse>;
  updateApplicationPreferences(
    req: UpdateApplicationPreferencesRequest,
    metadata: Metadata
  ): Promise<UpdateApplicationPreferencesResponse>;
  sendReferenceRequest(
    req: SendReferenceRequestRequest,
    metadata: Metadata
  ): Promise<SendReferenceRequestResponse>;
  listReferenceChecks(
    req: ApplicationsV1.ListReferenceChecksRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.ListReferenceChecksResponse>;
  updateReferenceCheck(
    req: UpdateReferenceCheckRequest,
    metadata: Metadata
  ): Promise<UpdateReferenceCheckResponse>;
  addTimelineNote(
    req: AddTimelineNoteRequest,
    metadata: Metadata
  ): Promise<AddTimelineNoteResponse>;
  listTimelineNotes(
    req: ListTimelineNotesRequest,
    metadata: Metadata
  ): Promise<ListTimelineNotesResponse>;
  getCheckInSettings(
    req: GetCheckInSettingsRequest,
    metadata: Metadata
  ): Promise<GetCheckInSettingsResponse>;
  updateCheckInSettings(
    req: UpdateCheckInSettingsRequest,
    metadata: Metadata
  ): Promise<UpdateCheckInSettingsResponse>;
  listMyPendingCheckIns(
    req: ApplicationsV1.ListMyPendingCheckInsRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.ListMyPendingCheckInsResponse>;
  respondToCheckIn(
    req: ApplicationsV1.RespondToCheckInRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.RespondToCheckInResponse>;
  listCheckIns(
    req: ApplicationsV1.ListCheckInsRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.ListCheckInsResponse>;
  saveAgreementTemplateVersion(
    req: SaveAgreementTemplateVersionRequest,
    metadata: Metadata
  ): Promise<SaveAgreementTemplateVersionResponse>;
  getCurrentAgreementTemplate(
    req: GetCurrentAgreementTemplateRequest,
    metadata: Metadata
  ): Promise<GetCurrentAgreementTemplateResponse>;
  listAgreementTemplateVersions(
    req: ListAgreementTemplateVersionsRequest,
    metadata: Metadata
  ): Promise<ListAgreementTemplateVersionsResponse>;
  getAgreementSettings(
    req: GetAgreementSettingsRequest,
    metadata: Metadata
  ): Promise<GetAgreementSettingsResponse>;
  signAgreement(req: SignAgreementRequest, metadata: Metadata): Promise<SignAgreementResponse>;
  getAgreementToSign(
    req: GetAgreementToSignRequest,
    metadata: Metadata
  ): Promise<GetAgreementToSignResponse>;
  getAgreement(req: GetAgreementRequest, metadata: Metadata): Promise<GetAgreementResponse>;
  getAgreementStatus(
    req: GetAgreementStatusRequest,
    metadata: Metadata
  ): Promise<GetAgreementStatusResponse>;
  downloadAgreement(
    req: DownloadAgreementRequest,
    metadata: Metadata
  ): Promise<DownloadAgreementResponse>;
  exportUserAgreements(
    req: ExportUserAgreementsRequest,
    metadata: Metadata
  ): Promise<ExportUserAgreementsResponse>;
  updateAgreementSettings(
    req: UpdateAgreementSettingsRequest,
    metadata: Metadata
  ): Promise<UpdateAgreementSettingsResponse>;
  getLandlordConsent(
    req: GetLandlordConsentRequest,
    metadata: Metadata
  ): Promise<GetLandlordConsentResponse>;
  updateLandlordConsent(
    req: UpdateLandlordConsentRequest,
    metadata: Metadata
  ): Promise<UpdateLandlordConsentResponse>;
  joinWaitlist(
    req: ApplicationsV1.JoinWaitlistRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.JoinWaitlistResponse>;
  leaveWaitlist(
    req: ApplicationsV1.LeaveWaitlistRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.LeaveWaitlistResponse>;
  getMyWaitlistPosition(
    req: ApplicationsV1.GetMyWaitlistPositionRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.GetMyWaitlistPositionResponse>;
  listWaitlist(
    req: ApplicationsV1.ListWaitlistRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.ListWaitlistResponse>;
  getPetApplicationCapacity(
    req: ApplicationsV1.GetPetApplicationCapacityRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.GetPetApplicationCapacityResponse>;
  getReferenceRequest(
    req: ApplicationsV1.GetReferenceRequestRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.GetReferenceRequestResponse>;
  submitReferenceResponse(
    req: ApplicationsV1.SubmitReferenceResponseRequest,
    metadata: Metadata
  ): Promise<ApplicationsV1.SubmitReferenceResponseResponse>;
  close(): void;
};

export type CreateApplicationsClientOptions = {
  address: string;
};

// Default per-call deadline. Without one, a hung downstream service
// would hang the gateway request forever; 5s caps the blast radius
// and lets the caller fail fast with DEADLINE_EXCEEDED.
const DEFAULT_DEADLINE_MS = 5_000;

const SERVICE_NAME = 'service.applications';

export const createApplicationsClient = (
  opts: CreateApplicationsClientOptions
): ApplicationsClient => {
  const stub = new ApplicationsV1.ApplicationServiceClient(
    opts.address,
    credentials.createInsecure()
  );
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
    idempotent: boolean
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
        deadlineMs: DEFAULT_DEADLINE_MS,
        idempotent,
        circuitBreaker: breaker,
      }
    );

  return {
    // ── Non-idempotent (writes / state transitions) ──────────────────
    startDraft: (req, metadata) => callUnary(stub.startDraft, req, metadata, false),
    saveDraftAnswers: (req, metadata) => callUnary(stub.saveDraftAnswers, req, metadata, false),
    submitDraft: (req, metadata) => callUnary(stub.submitDraft, req, metadata, false),
    startReview: (req, metadata) => callUnary(stub.startReview, req, metadata, false),
    scheduleHomeVisit: (req, metadata) => callUnary(stub.scheduleHomeVisit, req, metadata, false),
    completeHomeVisit: (req, metadata) => callUnary(stub.completeHomeVisit, req, metadata, false),
    approve: (req, metadata) => callUnary(stub.approve, req, metadata, false),
    reject: (req, metadata) => callUnary(stub.reject, req, metadata, false),
    withdraw: (req, metadata) => callUnary(stub.withdraw, req, metadata, false),
    markAdopted: (req, metadata) => callUnary(stub.markAdopted, req, metadata, false),
    addDocument: (req, metadata) => callUnary(stub.addDocument, req, metadata, false),
    removeDocument: (req, metadata) => callUnary(stub.removeDocument, req, metadata, false),
    updateApplicationDefaults: (req, metadata) =>
      callUnary(stub.updateApplicationDefaults, req, metadata, false),
    saveApplicationDraft: (req, metadata) =>
      callUnary(stub.saveApplicationDraft, req, metadata, false),
    updateHomeVisit: (req, metadata) => callUnary(stub.updateHomeVisit, req, metadata, false),
    updateApplicationPreferences: (req, metadata) =>
      callUnary(stub.updateApplicationPreferences, req, metadata, false),
    updateReferenceCheck: (req, metadata) =>
      callUnary(stub.updateReferenceCheck, req, metadata, false),
    // Each send emails a new one-time link and counts against the cap, so it is never retried.
    sendReferenceRequest: (req, metadata) =>
      callUnary(stub.sendReferenceRequest, req, metadata, false),
    addTimelineNote: (req, metadata) => callUnary(stub.addTimelineNote, req, metadata, false),
    updateCheckInSettings: (req, metadata) =>
      callUnary(stub.updateCheckInSettings, req, metadata, false),
    // An answer is accepted once; a retried duplicate would be refused, so it is not retried.
    respondToCheckIn: (req, metadata) => callUnary(stub.respondToCheckIn, req, metadata, false),
    // Saving inserts a new version each call, so it is not retried.
    saveAgreementTemplateVersion: (req, metadata) =>
      callUnary(stub.saveAgreementTemplateVersion, req, metadata, false),
    // Signing writes a row once; a retried duplicate would be refused, so it is not retried.
    signAgreement: (req, metadata) => callUnary(stub.signAgreement, req, metadata, false),
    getAgreementToSign: (req, metadata) => callUnary(stub.getAgreementToSign, req, metadata, true),
    getAgreement: (req, metadata) => callUnary(stub.getAgreement, req, metadata, true),
    getAgreementStatus: (req, metadata) => callUnary(stub.getAgreementStatus, req, metadata, true),
    downloadAgreement: (req, metadata) => callUnary(stub.downloadAgreement, req, metadata, true),
    exportUserAgreements: (req, metadata) =>
      callUnary(stub.exportUserAgreements, req, metadata, true),
    // Setting the flag to a value is idempotent, so it is safe to retry.
    updateAgreementSettings: (req, metadata) =>
      callUnary(stub.updateAgreementSettings, req, metadata, true),
    updateLandlordConsent: (req, metadata) =>
      callUnary(stub.updateLandlordConsent, req, metadata, false),
    // Joining is idempotent server-side but inserts a row, so it is not retried.
    joinWaitlist: (req, metadata) => callUnary(stub.joinWaitlist, req, metadata, false),
    // A token works once; a retried duplicate would be refused, so the answer is not retried.
    submitReferenceResponse: (req, metadata) =>
      callUnary(stub.submitReferenceResponse, req, metadata, false),
    // ── Idempotent (reads + idempotent deletes) ──────────────────────
    get: (req, metadata) => callUnary(stub.get, req, metadata, true),
    list: (req, metadata) => callUnary(stub.list, req, metadata, true),
    getStats: (req, metadata) => callUnary(stub.getStats, req, metadata, true),
    listDocuments: (req, metadata) => callUnary(stub.listDocuments, req, metadata, true),
    getApplicationDefaults: (req, metadata) =>
      callUnary(stub.getApplicationDefaults, req, metadata, true),
    getApplicationDraft: (req, metadata) =>
      callUnary(stub.getApplicationDraft, req, metadata, true),
    // DeleteApplicationDraft is idempotent (deleting a missing draft is a
    // no-op success), so it's safe to retry.
    deleteApplicationDraft: (req, metadata) =>
      callUnary(stub.deleteApplicationDraft, req, metadata, true),
    listHomeVisits: (req, metadata) => callUnary(stub.listHomeVisits, req, metadata, true),
    listMyHomeVisits: (req, metadata) => callUnary(stub.listMyHomeVisits, req, metadata, true),
    // Slot writes and bookings are not idempotent: a retry after a lost response could book twice
    // or fail a reschedule that already happened, so they are never retried.
    createVisitSlot: (req, metadata) => callUnary(stub.createVisitSlot, req, metadata, false),
    listVisitSlots: (req, metadata) => callUnary(stub.listVisitSlots, req, metadata, true),
    deleteVisitSlot: (req, metadata) => callUnary(stub.deleteVisitSlot, req, metadata, false),
    listAvailableVisitSlots: (req, metadata) =>
      callUnary(stub.listAvailableVisitSlots, req, metadata, true),
    bookVisitSlot: (req, metadata) => callUnary(stub.bookVisitSlot, req, metadata, false),
    rescheduleVisitBooking: (req, metadata) =>
      callUnary(stub.rescheduleVisitBooking, req, metadata, false),
    cancelVisitBooking: (req, metadata) => callUnary(stub.cancelVisitBooking, req, metadata, false),
    getApplicationPreferences: (req, metadata) =>
      callUnary(stub.getApplicationPreferences, req, metadata, true),
    listReferenceChecks: (req, metadata) =>
      callUnary(stub.listReferenceChecks, req, metadata, true),
    listTimelineNotes: (req, metadata) => callUnary(stub.listTimelineNotes, req, metadata, true),
    getCheckInSettings: (req, metadata) => callUnary(stub.getCheckInSettings, req, metadata, true),
    listMyPendingCheckIns: (req, metadata) =>
      callUnary(stub.listMyPendingCheckIns, req, metadata, true),
    listCheckIns: (req, metadata) => callUnary(stub.listCheckIns, req, metadata, true),
    getCurrentAgreementTemplate: (req, metadata) =>
      callUnary(stub.getCurrentAgreementTemplate, req, metadata, true),
    listAgreementTemplateVersions: (req, metadata) =>
      callUnary(stub.listAgreementTemplateVersions, req, metadata, true),
    getAgreementSettings: (req, metadata) =>
      callUnary(stub.getAgreementSettings, req, metadata, true),
    getLandlordConsent: (req, metadata) => callUnary(stub.getLandlordConsent, req, metadata, true),
    // Leaving is idempotent (a missing entry is a no-op success), so it is safe to retry.
    leaveWaitlist: (req, metadata) => callUnary(stub.leaveWaitlist, req, metadata, true),
    getMyWaitlistPosition: (req, metadata) =>
      callUnary(stub.getMyWaitlistPosition, req, metadata, true),
    listWaitlist: (req, metadata) => callUnary(stub.listWaitlist, req, metadata, true),
    getPetApplicationCapacity: (req, metadata) =>
      callUnary(stub.getPetApplicationCapacity, req, metadata, true),
    getReferenceRequest: (req, metadata) =>
      callUnary(stub.getReferenceRequest, req, metadata, true),
    close: () => stub.close(),
  };
};
