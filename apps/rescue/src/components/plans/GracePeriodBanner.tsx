import React from 'react';
import { Alert } from '@adopt-dont-shop/lib.components';
import { formatDate } from '@adopt-dont-shop/lib.utils';

type GracePeriodBannerProps = {
  /** When the paid plan stops applying: the end of the 7-day grace period. */
  planEndsAt: string;
};

/** Shown while a failed payment has the plan on borrowed time. Nothing is lost when it ends. */
const GracePeriodBanner: React.FC<GracePeriodBannerProps> = ({ planEndsAt }) => (
  <Alert variant="warning">
    We could not take your last payment. Your plan stays active until {formatDate(planEndsAt)}.
    After that your rescue moves to the Free plan. Nothing is deleted or hidden: you keep what you
    have and can only add more within the Free plan&apos;s limits.
  </Alert>
);

export default GracePeriodBanner;
