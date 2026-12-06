import React from 'react';
import { useSearchParams } from 'react-router';
import { Alert, ErrorState, PageHeader, Spinner } from '@adopt-dont-shop/lib.components';
import { useHasPermission } from '@adopt-dont-shop/lib.auth';
import { useFeatureGate } from '@adopt-dont-shop/lib.feature-flags';
import { RESCUE_BILLING_MANAGE, RESCUE_BILLING_VIEW } from '@adopt-dont-shop/lib.permissions';
import { PLAN_LIMITS, type RescuePlan } from '@adopt-dont-shop/lib.types';
import { formatDate } from '@adopt-dont-shop/lib.utils';
import PageSection from '../components/shared/PageSection';
import { pageHeaderCard, pageStack } from '../components/shared/page.css';
import PlanComparison from '../components/plans/PlanComparison';
import GracePeriodBanner from '../components/plans/GracePeriodBanner';
import UpgradePanel from '../components/plans/UpgradePanel';
import { AdminOnlyNotice } from '../components/staff';
import { nextPlanUp, PLAN_NAMES } from '../components/plans/plan-catalogue';
import { useBillingStatus } from '../hooks/useBilling';
import { getSupportEmail, supportMailtoHref } from '../utils/support-contact';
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

// Plans are changed by the team for now: say how to ask, or that nobody here can change one.
const PlanChange: React.FC<{ plan: RescuePlan }> = ({ plan }) => {
  if (!nextPlanUp(plan)) {
    return <p className={styles.planChangeText}>You are on our top plan.</p>;
  }
  const supportEmail = getSupportEmail();
  if (!supportEmail) {
    return (
      <p className={styles.planChangeText}>Plans are managed by the Adopt Don&apos;t Shop team.</p>
    );
  }
  return (
    <div className={styles.upgradeActions}>
      <p className={styles.planChangeText}>To change your plan, contact us.</p>
      <a
        className={styles.contactLink}
        href={supportMailtoHref(supportEmail, "Change my rescue's plan")}
      >
        Contact us
      </a>
    </div>
  );
};

const PAGE_TITLE = 'Plan';

// How the person's last checkout went, from the address the payment page sent them back to.
const CheckoutResult: React.FC<{ result: string | null }> = ({ result }) => {
  if (result === 'success') {
    return (
      <Alert variant="success">
        Checkout started. Your plan changes once the payment is confirmed, which can take a minute.
        Refresh this page to check.
      </Alert>
    );
  }
  if (result === 'cancelled') {
    return <Alert variant="info">Checkout cancelled. Nothing was charged.</Alert>;
  }
  return null;
};

const PlanPage: React.FC = () => {
  const { state, isLoading, refetch } = useRescuePlan();
  // The upgrade flow is double-gated: this Statsig gate and BILLING_ENABLED on the backend. Off,
  // the page is what it was before billing: nothing below asks for or shows anything new.
  const { value: billingOn } = useFeatureGate('rescue_billing_enabled');
  const { allowed: canManageBilling } = useHasPermission(RESCUE_BILLING_MANAGE);
  const { allowed: canViewBilling } = useHasPermission(RESCUE_BILLING_VIEW);
  const [searchParams] = useSearchParams();
  const billing = useBillingStatus(state?.rescueId, billingOn && canViewBilling);
  const planEndsAt = billing.data?.planEndsAt ?? null;
  const inGracePeriod =
    billing.data?.status === 'past_due' && planEndsAt !== null && new Date(planEndsAt) > new Date();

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

      {billingOn && <CheckoutResult result={searchParams.get('checkout')} />}
      {billingOn && inGracePeriod && planEndsAt && <GracePeriodBanner planEndsAt={planEndsAt} />}

      <PageSection title="Your plan" description="What your rescue is using right now.">
        <div className={styles.planSummary}>
          <span className={styles.planName}>{PLAN_NAMES[state.plan]}</span>
          {state.expiresAt && (
            <span className={styles.planExpiry}>Ends on {formatDate(state.expiresAt)}</span>
          )}
        </div>
        <ul className={styles.usageList}>
          <UsageRow
            label="Pets you can list at once"
            used={state.activePets}
            limit={limits.maxActivePets}
          />
          <UsageRow label="Team members" used={state.staffSeats} limit={limits.maxStaffSeats} />
        </ul>
      </PageSection>

      <PageSection title="Compare plans" description="What each plan includes.">
        <PlanComparison currentPlan={state.plan} />
        {billingOn &&
          (canManageBilling ? (
            <UpgradePanel rescueId={state.rescueId} currentPlan={state.plan} />
          ) : (
            <AdminOnlyNotice action="change your plan" />
          ))}
        <PlanChange plan={state.plan} />
      </PageSection>
    </div>
  );
};

export default PlanPage;
