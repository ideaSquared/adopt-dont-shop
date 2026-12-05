import React, { useState } from 'react';
import { Alert, Button, ErrorState, PageHeader, Spinner } from '@adopt-dont-shop/lib.components';
import { PLAN_LIMITS, type RescuePlan } from '@adopt-dont-shop/lib.types';
import { formatDate } from '@adopt-dont-shop/lib.utils';
import PageSection from '../components/shared/PageSection';
import { pageHeaderCard, pageStack } from '../components/shared/page.css';
import PlanComparison from '../components/plans/PlanComparison';
import { nextPlanUp, PLAN_NAMES } from '../components/plans/plan-catalogue';
import { useRescuePlan } from '../hooks/useRescuePlan';
import * as styles from './PlanPage.css';

type UsageRowProps = {
  label: string;
  used: number;
  /** null = unlimited. */
  limit: number | null;
};

const UsageRow: React.FC<UsageRowProps> = ({ label, used, limit }) => (
  <li className={styles.usageRow}>
    <span className={styles.usageLabel}>
      {label}
      <span className={styles.usageCount}>
        {limit === null ? `${used} used, no limit` : `${used} of ${limit} used`}
      </span>
    </span>
    {limit !== null && (
      <progress
        className={styles.meter}
        value={Math.min(used, limit)}
        max={limit}
        aria-label={`${label} used`}
      />
    )}
  </li>
);

// The general-enquiries address the client app's Contact page gives; the rescue
// app has no contact page of its own.
const CONTACT_EMAIL = 'privacy@adoptdontshop.app';

const UpgradeAction: React.FC<{ plan: RescuePlan }> = ({ plan }) => {
  const [asked, setAsked] = useState(false);
  const upgradeTo = nextPlanUp(plan);
  if (!upgradeTo) {
    return null;
  }
  return (
    <div className={styles.upgradeActions}>
      <Button variant="primary" onClick={() => setAsked(true)}>
        Upgrade to {PLAN_NAMES[upgradeTo]}
      </Button>
      <div role="status">
        {asked && (
          <Alert variant="info" title="Online upgrades are coming soon">
            You cannot change your plan here yet. We are working on it.{' '}
            <a
              href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Interested in the ${PLAN_NAMES[upgradeTo]} plan`)}`}
            >
              Interested? Contact us
            </a>
          </Alert>
        )}
      </div>
    </div>
  );
};

const PAGE_TITLE = 'Plan';

const PlanPage: React.FC = () => {
  const { state, isLoading, refetch } = useRescuePlan();

  if (isLoading) {
    return (
      <div className={pageStack}>
        <PageHeader className={pageHeaderCard} title={PAGE_TITLE} />
        <Spinner size="lg" label="Loading your plan" />
      </div>
    );
  }

  if (!state) {
    return (
      <div className={pageStack}>
        <PageHeader className={pageHeaderCard} title={PAGE_TITLE} />
        <ErrorState
          title="Unable to load your plan"
          message="We could not load your rescue's plan."
          onRetry={() => refetch()}
        />
      </div>
    );
  }

  const limits = PLAN_LIMITS[state.plan];

  return (
    <div className={pageStack}>
      <PageHeader
        className={pageHeaderCard}
        title={PAGE_TITLE}
        description="Your rescue's plan, how much of it you are using, and what the other plans include."
      />

      <PageSection title="Your plan" description="What your rescue is using right now.">
        <div className={styles.planSummary}>
          <span className={styles.planName}>{PLAN_NAMES[state.plan]}</span>
          {state.expiresAt && (
            <span className={styles.planExpiry}>Ends on {formatDate(state.expiresAt)}</span>
          )}
        </div>
        <ul className={styles.usageList}>
          <UsageRow
            label="Active pet listings"
            used={state.activePets}
            limit={limits.maxActivePets}
          />
          <UsageRow label="Staff seats" used={state.staffSeats} limit={limits.maxStaffSeats} />
        </ul>
      </PageSection>

      <PageSection title="Compare plans" description="What each plan includes.">
        <PlanComparison currentPlan={state.plan} />
        <UpgradeAction plan={state.plan} />
      </PageSection>
    </div>
  );
};

export default PlanPage;
