import { Alert, Button, toast } from '@adopt-dont-shop/lib.components';
import type { Command } from '@ideasquared/ops';
import { useState } from 'react';

import * as styles from '../App.css';
import { useInvoke } from '../hooks/useOps';
import { recordFor, type CreatedRecord } from '../utils/created-store';
import {
  availableScenarios,
  runScenario,
  type Scenario,
  type ScenarioFailure,
  type StepDone,
} from '../utils/scenarios';
import { RecipeResult } from './RecipeResult';

type ScenariosProps = {
  commands: readonly Command[];
  onCreated: (record: CreatedRecord) => void;
  canReadEmail: boolean;
};

type Progress = { scenario: Scenario; stepNumber: number; command: string };

type Finished = { scenario: Scenario; steps: readonly StepDone[]; failure: ScenarioFailure | null };

// Presets that run several recipes in turn, each fed by the ones before it.
export const Scenarios = ({ commands, onCreated, canReadEmail }: ScenariosProps) => {
  const invoke = useInvoke();
  const [progress, setProgress] = useState<Progress | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  const scenarios = availableScenarios({ commands });

  if (scenarios.length === 0) {
    return null;
  }

  const handleRun = async (scenario: Scenario) => {
    setFinished(null);
    const outcome = await runScenario(scenario, invoke.mutateAsync, {
      onStart: (index, step) =>
        setProgress({ scenario, stepNumber: index + 1, command: step.command }),
      onStepDone: done =>
        onCreated(
          recordFor(done.command, `${scenario.title}: ${done.title}`, done.args, done.result)
        ),
    });
    setProgress(null);
    setFinished({ scenario, steps: outcome.completed, failure: outcome.failure });
    if (outcome.failure === null) {
      toast.success(`${scenario.title}: done`);
    }
  };

  return (
    <section aria-labelledby='scenarios-title' className={styles.section}>
      <div className={styles.sectionHeader}>
        <h2 id='scenarios-title' className={styles.sectionTitle}>
          Scenarios
        </h2>
        <p className={styles.muted}>
          Several recipes in a row, each using the rescue the first one made. It stops at the first
          failure; whatever was made stays in the created list.
        </p>
      </div>
      <ul className={styles.tiles}>
        {scenarios.map(scenario => (
          <li key={scenario.id} className={styles.tile}>
            <p className={styles.mutedSmall}>
              {scenario.description} {scenario.steps.length} steps.
            </p>
            <Button
              size='sm'
              className={styles.touchButton}
              variant='secondary'
              disabled={progress !== null && progress.scenario.id !== scenario.id}
              isLoading={progress?.scenario.id === scenario.id}
              onClick={() => void handleRun(scenario)}
            >
              {scenario.title}
            </Button>
          </li>
        ))}
      </ul>
      {progress !== null && (
        <p role='status' className={styles.muted}>
          {progress.scenario.title}: step {progress.stepNumber} of {progress.scenario.steps.length},{' '}
          {progress.command}
        </p>
      )}
      {finished !== null && finished.failure !== null && (
        <Alert
          variant='error'
          title={`${finished.scenario.title} stopped at step ${finished.failure.stepNumber} of ${finished.scenario.steps.length} (${finished.failure.command})`}
        >
          {finished.failure.message}
        </Alert>
      )}
      {finished !== null && finished.steps.length > 0 && (
        <section aria-label={`${finished.scenario.title} logins`} className={styles.stack}>
          {finished.steps.map((step, index) => (
            <RecipeResult
              key={step.title}
              label={`Step ${index + 1}: ${step.title}`}
              result={step.result}
              canReadEmail={canReadEmail}
            />
          ))}
        </section>
      )}
    </section>
  );
};
