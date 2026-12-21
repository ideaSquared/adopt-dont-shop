import { apiService } from './libraryServices';

export type VisitType = 'home_check' | 'meet_and_greet';
export type VisitMode = 'in_person' | 'video';

export type VisitSlot = {
  slotId: string;
  rescueId: string;
  startsAt: string;
  durationMinutes: number;
  visitType: VisitType;
  mode: VisitMode;
  booked: boolean;
  videoLink?: string;
  checkerUserId?: string;
};

export type NewVisitSlot = {
  /** ISO-8601 instant, in the future. */
  startsAt: string;
  /** 15 to 240. */
  durationMinutes: number;
  visitType: VisitType;
  mode: VisitMode;
  /** Video slots only. */
  videoLink?: string;
  /** A staff member of this rescue, volunteers included. */
  checkerUserId?: string;
};

const slotsUrl = (rescueId: string): string =>
  `/api/v1/rescues/${encodeURIComponent(rescueId)}/visit-slots`;

/**
 * The rescue's visit availability (#1930 backend, #1931 staff UI). Adopters book these slots
 * from their application; a booked slot is confirmed immediately and cannot be removed.
 */
export const visitSlotService = {
  /** Upcoming slots, booked or not, soonest first. */
  async list(rescueId: string): Promise<VisitSlot[]> {
    const response = await apiService.get<{ data: VisitSlot[] }>(slotsUrl(rescueId));
    return response.data;
  },

  async create(rescueId: string, slot: NewVisitSlot): Promise<VisitSlot> {
    const response = await apiService.post<{ data: VisitSlot }>(slotsUrl(rescueId), slot);
    return response.data;
  },

  async remove(rescueId: string, slotId: string): Promise<void> {
    await apiService.delete<void>(`${slotsUrl(rescueId)}/${encodeURIComponent(slotId)}`);
  },
};
