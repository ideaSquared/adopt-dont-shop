import React from 'react';
import { PLAN_HIERARCHY, type RescuePlan } from '@adopt-dont-shop/lib.types';
import { useIsPhone } from '@adopt-dont-shop/lib.components/theme';
import { PLAN_COMPARISON_ROWS, PLAN_NAMES } from './plan-catalogue';
import * as styles from './PlanComparison.css';

type PlanComparisonProps = {
  /** Highlights this plan's column as the rescue's current plan. */
  currentPlan?: RescuePlan;
};

const cellClass = (base: string, plan: RescuePlan, currentPlan?: RescuePlan): string =>
  plan === currentPlan ? `${base} ${styles.currentColumn}` : base;

/** Side-by-side table of what each plan includes. */
const PlanTable: React.FC<PlanComparisonProps> = ({ currentPlan }) => (
  <table className={styles.table} aria-label="What each plan includes">
    <thead>
      <tr>
        <th scope="col" className={styles.rowHeading}>
          What you get
        </th>
        {PLAN_HIERARCHY.map(plan => (
          <th key={plan} scope="col" className={cellClass(styles.planHeading, plan, currentPlan)}>
            {PLAN_NAMES[plan]}
            {plan === currentPlan && <span className={styles.currentLabel}>Your plan</span>}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {PLAN_COMPARISON_ROWS.map(row => (
        <tr key={row.label}>
          <th scope="row" className={styles.rowHeading}>
            {row.label}
          </th>
          {PLAN_HIERARCHY.map(plan => (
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
const PlanCards: React.FC<PlanComparisonProps> = ({ currentPlan }) => (
  <ul className={styles.cardList} aria-label="What each plan includes">
    {PLAN_HIERARCHY.map(plan => (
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
          {PLAN_COMPARISON_ROWS.map(row => (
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
const PlanComparison: React.FC<PlanComparisonProps> = ({ currentPlan }) => {
  const isPhone = useIsPhone();
  if (isPhone) {
    return <PlanCards currentPlan={currentPlan} />;
  }
  return (
    <div className={styles.scroller}>
      <PlanTable currentPlan={currentPlan} />
    </div>
  );
};

export default PlanComparison;
