import React from 'react';
import * as styles from './ApplicationProgress.css';

type Step = {
  id: number;
  title: string;
  description: string;
};

type ApplicationProgressProps = {
  steps: Step[];
  currentStep: number;
};

/**
 * One compact line ("Step 3 of 7 — Your lifestyle") and a progress bar, instead of the full step
 * list: the list pushed the first question about 700px down a phone. The line is a polite live
 * region so a screen reader hears each new step; the bar carries the same information as a
 * progressbar. Going back is the form's Back button.
 */
export const ApplicationProgress: React.FC<ApplicationProgressProps> = ({ steps, currentStep }) => {
  const total = steps.length;
  const title = steps[currentStep - 1]?.title;
  const label = `Step ${currentStep} of ${total}`;
  const percent = total > 0 ? Math.min(100, Math.round((currentStep / total) * 100)) : 0;

  return (
    <div className={styles.container}>
      <p className={styles.stepLabel} role='status' aria-live='polite' aria-atomic='true'>
        {title ? `${label} — ${title}` : label}
      </p>
      <div
        className={styles.track}
        role='progressbar'
        aria-label='Application progress'
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={currentStep}
        aria-valuetext={title ? `${label}: ${title}` : label}
        data-testid='application-progress-bar'
      >
        <div className={styles.fill} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
};
