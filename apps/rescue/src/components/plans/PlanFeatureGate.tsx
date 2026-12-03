import React from 'react';
import { PageHeader, Spinner } from '@adopt-dont-shop/lib.components';
import { planHasFeature, type PlanFeature } from '@adopt-dont-shop/lib.types';
import { useRescuePlan } from '../../hooks/useRescuePlan';
import { pageHeaderCard, pageStack } from '../shared/page.css';
import { PLAN_NAMES } from './plan-catalogue';
import UpgradePrompt from './UpgradePrompt';

type PlanFeatureGateProps = {
  feature: PlanFeature;
  /** Page title shown above the upgrade prompt, e.g. "Analytics". */
  title: string;
  children: React.ReactNode;
};

/**
 * Shows the page only when the rescue's plan includes the feature; otherwise
 * an upgrade prompt. If the plan cannot be read the page is shown, so a
 * failed lookup never locks anyone out.
 */
const PlanFeatureGate: React.FC<PlanFeatureGateProps> = ({ feature, title, children }) => {
  const { state, isLoading } = useRescuePlan();

  if (isLoading) {
    return <Spinner size="lg" label="Loading page" />;
  }
  if (!state || planHasFeature(state.plan, feature)) {
    return <>{children}</>;
  }
  return (
    <div className={pageStack}>
      <PageHeader className={pageHeaderCard} title={title} />
      <UpgradePrompt title={`${title} is not included in the ${PLAN_NAMES[state.plan]} plan`}>
        Upgrade your plan to use {title.toLowerCase()}.
      </UpgradePrompt>
    </div>
  );
};

export default PlanFeatureGate;
