import {
  ApiError,
  apiService,
  NetworkError,
  NotFoundError,
  TimeoutError,
} from '@adopt-dont-shop/lib.api';
import type { ReferenceResponse } from '@adopt-dont-shop/lib.validation';

/** Why a referee's link can no longer be answered. */
export type ReferenceLinkProblem = 'invalid' | 'expired' | 'used';

const referenceUrl = (token: string): string =>
  `/api/v1/reference-responses/${encodeURIComponent(token)}`;

/** Checks that a referee's link still works. Rejects when it does not. */
export const getReferenceRequest = async (token: string): Promise<{ expiresAt: string }> => {
  const { data } = await apiService.get<{ data: { expiresAt: string } }>(referenceUrl(token));
  return data;
};

/** Sends a referee's answers. A request takes one answer. */
export const submitReferenceResponse = async (
  token: string,
  answers: ReferenceResponse
): Promise<void> => {
  await apiService.post<unknown>(referenceUrl(token), answers);
};

/** What a failed call says about the link itself, or null when the link may still be good. */
export const referenceLinkProblem = (error: unknown): ReferenceLinkProblem | null => {
  if (error instanceof NotFoundError && error.message.includes('reference_request_invalid')) {
    return 'invalid';
  }
  if (error instanceof ApiError && error.message === 'reference_request_expired') {
    return 'expired';
  }
  if (error instanceof ApiError && error.message === 'reference_request_already_used') {
    return 'used';
  }
  return null;
};

/** Whether a call failed before an answer came back, so trying again may be all it takes. */
export const isConnectionFailure = (error: unknown): boolean =>
  // Browsers other than Chrome word a failed fetch in ways lib.api does not turn into NetworkError.
  error instanceof NetworkError || error instanceof TimeoutError || error instanceof TypeError;
