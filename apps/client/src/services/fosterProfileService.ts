import { apiService, NotFoundError } from '@adopt-dont-shop/lib.api';
import type { PetSize, PetType } from '@adopt-dont-shop/lib.types';

export type FosterProfileStatus = 'available' | 'paused';

/**
 * An approved foster's availability at one rescue (#1923), as the gateway's
 * /api/v1/foster/profile returns it. Dates are calendar days, YYYY-MM-DD.
 */
export type FosterProfile = {
  rescueId: string;
  status: FosterProfileStatus;
  capacity: number;
  species: PetType[];
  sizes: PetSize[];
  availableFrom?: string;
  availableUntil?: string;
  notes?: string;
  contactable: boolean;
  updatedAt: string;
};

export type FosterAvailability = {
  status: FosterProfileStatus;
  capacity: number;
  species: PetType[];
  sizes: PetSize[];
  availableFrom?: string;
  availableUntil?: string;
  notes?: string;
  contactable: boolean;
};

/**
 * The signed-in person's own foster profile at a rescue, or null when they
 * have none there (only an approved foster application creates one).
 */
export const getMyFosterProfile = async (rescueId: string): Promise<FosterProfile | null> => {
  try {
    const { data } = await apiService.get<{ data: FosterProfile }>('/api/v1/foster/profile', {
      rescueId,
    });
    return data;
  } catch (err) {
    if (err instanceof NotFoundError) {
      return null;
    }
    throw err;
  }
};

/** Sets or pauses the signed-in foster's availability at a rescue. */
export const updateMyFosterProfile = async (
  rescueId: string,
  availability: FosterAvailability
): Promise<FosterProfile> => {
  const { data } = await apiService.put<{ data: FosterProfile }>('/api/v1/foster/profile', {
    rescueId,
    ...availability,
  });
  return data;
};
