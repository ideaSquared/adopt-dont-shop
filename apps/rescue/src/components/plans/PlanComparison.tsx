import React from 'react';
import {
  PLAN_CATALOGUE,
  type PlanCatalogueEntry,
  type RescuePlan,
} from '@adopt-dont-shop/lib.types';
import { useFeatureGate } from '@adopt-dont-shop/lib.feature-flags';
import { useIsPhone } from '@adopt-dont-shop/lib.components/theme';
import {
  planComparisonRows,
  PLAN_NAMES,
  visiblePlans,
  type PlanComparisonRow,
} from './plan-catalogue';
import * as styles from './PlanComparison.css';

type PlanComparisonProps = {
  /** Highlights this plan's column as the rescue's current plan. */
  currentPlan?: RescuePlan;
  /** Lifecycle and prices of each plan. Defaults to PLAN_CATALOGUE; tests pass their own. */
  catalogue?: ReadonlyArray<PlanCatalogueEntry>;
};

// What the table and the cards both draw: which plans, and the rows to fill in.
type Shown = {
  plans: RescuePlan[];
  rows: ReadonlyArray<PlanComparisonRow>;
  currentPlan?: RescuePlan;
};

const cellClass = (base: string, plan: RescuePlan, currentPlan?: RescuePlan): string =>
  plan === currentPlan ? `${base} ${styles.currentColumn}` : base;

/** Side-by-side table of what each plan includes. */
const PlanTable: React.FC<Shown> = ({ plans, rows, currentPlan }) => (
  <table className={styles.table} aria-label="What each plan includes">
    <thead>
      <tr>
        <th scope="col" className={styles.rowHeading}>
          What you get
        </th>
        {plans.map(plan => (
          <th key={plan} scope="col" className={cellClass(styles.planHeading, plan, currentPlan)}>
            {PLAN_NAMES[plan]}
            {plan === currentPlan && <span className={styles.currentLabel}>Your plan</span>}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {rows.map(row => (
        <tr key={row.label}>
          <th scope="row" className={styles.rowHeading}>
            {row.label}
          </th>
          {plans.map(plan => (
            <td key={plan} className={cellClass(styles.cell, plan, currentPlan)}>
              {row.values[plan]}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
);

/** One card per plan, listing what it includes, for screens too narrow for the table. */
const PlanCards: React.FC<Shown> = ({ plans, rows, currentPlan }) => (
  <ul className={styles.cardList} aria-label="What each plan includes">
    {plans.map(plan => (
      <li
        key={plan}
        className={
          plan === currentPlan ? `${styles.planCard} ${styles.currentCard}` : styles.planCard
        }
      >
        <h3 className={styles.planCardTitle}>
          {PLAN_NAMES[plan]}
          {plan === currentPlan && <span className={styles.currentBadge}>Your plan</span>}
        </h3>
        <dl className={styles.planCardRows}>
          {rows.map(row => (
            <div key={row.label} className={styles.planCardRow}>
              <dt className={styles.planCardLabel}>{row.label}</dt>
              <dd className={styles.planCardValue}>{row.values[plan]}</dd>
            </div>
          ))}
        </dl>
      </li>
    ))}
  </ul>
);

/** What each plan includes: a table on wide screens, one card per plan on a phone. */
const PlanComparison: React.FC<PlanComparisonProps> = ({
  currentPlan,
  catalogue = PLAN_CATALOGUE,
}) => {
  const isPhone = useIsPhone();
  const { value: showDrafts } = useFeatureGate('rescue_plans_draft_preview');
  const shown: Shown = {
    plans: visiblePlans(catalogue, showDrafts),
    rows: planComparisonRows(catalogue),
    currentPlan,
  };
  if (isPhone) {
    return <PlanCards {...shown} />;
  }
  return (
    <div className={styles.scroller}>
      <PlanTable {...shown} />
    </div>
  );
};

export default PlanComparison;
