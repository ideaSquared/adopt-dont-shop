import React from 'react';
import { PLAN_HIERARCHY, type RescuePlan } from '@adopt-dont-shop/lib.types';
import { PLAN_COMPARISON_ROWS, PLAN_NAMES } from './plan-catalogue';
import * as styles from './PlanComparison.css';

type PlanComparisonProps = {
  /** Highlights this plan's column as the rescue's current plan. */
  currentPlan?: RescuePlan;
};

const cellClass = (base: string, plan: RescuePlan, currentPlan?: RescuePlan): string =>
  plan === currentPlan ? `${base} ${styles.currentColumn}` : base;

/** Side-by-side table of what each plan includes. */
const PlanComparison: React.FC<PlanComparisonProps> = ({ currentPlan }) => (
  <div className={styles.scroller}>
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
  </div>
);

export default PlanComparison;
