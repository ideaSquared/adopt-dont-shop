import { api } from '@/services';

export type DonationClickSource = 'rescue_profile' | 'pet_page';

/**
 * Count one click on a rescue's donate link. Fire-and-forget: the donate link
 * opens in a new tab, so the visitor never waits on this, and a failed count
 * (network, rate limit, outage) is dropped silently rather than shown to them.
 * Sends only the rescue id and where the link was clicked; the server stores
 * an aggregate daily count and nothing about the visitor.
 */
export const recordDonationClick = (rescueId: string, source: DonationClickSource): void => {
  void Promise.resolve()
    .then(() =>
      api.post(`/api/v1/rescues/${encodeURIComponent(rescueId)}/donation-clicks`, { source })
    )
    .catch(() => undefined);
};
