import React from 'react';
import { HandHeart } from 'lucide-react';
import { safeHref } from '@adopt-dont-shop/lib.utils';
import { recordDonationClick, type DonationClickSource } from '@/services/donationClickService';
import * as styles from './DonateLink.css';

type DonateLinkProps = {
  donationUrl?: string | null;
  rescueName: string;
  rescueId: string;
  // Where the link is shown, so clicks can be counted per placement.
  source: DonationClickSource;
};

// The server only stores https links without credentials; re-check here so a
// legacy or tampered value can never become a clickable non-https link.
const isDonatable = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
};

/**
 * "Donate to this rescue" link-button to the rescue's own external donation
 * page. Renders nothing when the rescue has not set a (valid) link. A click is
 * counted without delaying or preventing the navigation.
 */
export const DonateLink: React.FC<DonateLinkProps> = ({
  donationUrl,
  rescueName,
  rescueId,
  source,
}) => {
  if (!donationUrl || !isDonatable(donationUrl)) {
    return null;
  }

  return (
    <a
      className={styles.donateLink}
      href={safeHref(donationUrl)}
      target='_blank'
      rel='noopener noreferrer'
      onClick={() => recordDonationClick(rescueId, source)}
      aria-label={`Donate to this rescue: ${rescueName} (opens an external site in a new tab)`}
    >
      <HandHeart size='1em' aria-hidden='true' />
      Donate to this rescue
    </a>
  );
};
