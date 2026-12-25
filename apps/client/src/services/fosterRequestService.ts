import { apiService, NotFoundError } from '@adopt-dont-shop/lib.api';

export type FosterRequestStatus = 'open' | 'filled' | 'cancelled';
export type FosterRequestAnswer = 'can_take' | 'cannot';

/** A foster's answer to a placement request. */
export type FosterRequestReply = {
  requestId: string;
  userId: string;
  answer: FosterRequestAnswer;
  note?: string;
  respondedAt: string;
};

/**
 * "Who can take this animal?" (#1925), as the gateway's
 * /api/v1/foster/requests/:requestId returns it. `species` and `size` are the
 * pet's tokens when the request was sent; `neededBy` is a day, YYYY-MM-DD.
 */
export type FosterRequest = {
  requestId: string;
  rescueId: string;
  petId: string;
  message: string;
  species: string;
  size: string;
  neededBy: string;
  status: FosterRequestStatus;
  responses: FosterRequestReply[];
};

export type FosterRequestReplyInput = { answer: FosterRequestAnswer; note: string };

const requestUrl = (requestId: string): string =>
  `/api/v1/foster/requests/${encodeURIComponent(requestId)}`;

/** One placement request, or null when it was not sent to the signed-in person. */
export const getFosterRequest = async (requestId: string): Promise<FosterRequest | null> => {
  try {
    const { data } = await apiService.get<{ data: FosterRequest }>(requestUrl(requestId));
    return data;
  } catch (err) {
    if (err instanceof NotFoundError) {
      return null;
    }
    throw err;
  }
};

/** Answers an open placement request; answering again replaces the earlier reply. */
export const respondToFosterRequest = async (
  requestId: string,
  { answer, note }: FosterRequestReplyInput
): Promise<FosterRequestReply> => {
  const trimmedNote = note.trim();
  const { data } = await apiService.post<{ data: FosterRequestReply }>(
    `${requestUrl(requestId)}/respond`,
    { answer, ...(trimmedNote && { note: trimmedNote }) }
  );
  return data;
};
