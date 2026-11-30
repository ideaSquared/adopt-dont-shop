import React from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { MetricCard } from '@adopt-dont-shop/lib.components';
import { HandHeart } from 'lucide-react';

import { analyticsService } from '../../services/analyticsService';

type DonationClicksMetricProps = {
  // Inclusive YYYY-MM-DD dates: the Analytics page's selected range.
  range: { start: string; end: string };
};

/**
 * "Donate link clicks" figure for the Analytics key-metrics grid. Renders
 * nothing unless the rescue has a donation link set (the figure is meaningless
 * without one) and while loading or on error, like the page's other sections,
 * so a failed count never blanks the dashboard.
 */
export const DonationClicksMetric: React.FC<DonationClicksMetricProps> = ({ range }) => {
  const { data } = useQuery({
    queryKey: ['analytics', 'donation-clicks', range],
    queryFn: () => analyticsService.getDonationClicks(range),
    placeholderData: keepPreviousData,
    retry: false,
  });

  if (!data?.donationLinkSet) {
    return null;
  }

  return (
    <MetricCard
      label="Donate link clicks"
      value={data.total}
      icon={<HandHeart size="1em" />}
      helperText={`${data.rescueProfile} from profile, ${data.petPage} from pet pages`}
    />
  );
};
