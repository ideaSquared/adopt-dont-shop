import { Alert, Button, toast } from '@adopt-dont-shop/lib.components';
import type { Command } from '@ideasquared/ops';
import { useState } from 'react';

import * as styles from '../App.css';
import { useInvoke } from '../hooks/useOps';
import { recordFor, type CreatedRecord } from '../utils/created-store';
import { QUICK_ACTIONS, type KnownRescue, type QuickAction } from '../utils/recipe-guide';
import { RecipeResult } from './RecipeResult';

type QuickStartProps = {
  commands: readonly Command[];
  latestRescue: KnownRescue | null;
  onCreated: (record: CreatedRecord) => void;
  canReadEmail: boolean;
};

type Ran = { title: string; result: unknown };

// One-click presets: each runs a recipe at once with its default settings, skipping the preview.
export const QuickStart = ({
  commands,
  latestRescue,
  onCreated,
  canReadEmail,
}: QuickStartProps) => {
  const run = useInvoke();
  const [ran, setRan] = useState<Ran | null>(null);
  const offered = new Set(commands.map(command => command.id));
  const actions = QUICK_ACTIONS.filter(action => offered.has(action.command));

  if (actions.length === 0) {
    return null;
  }

  const handleRun = (action: QuickAction) => {
    const args =
      action.needsRescue && latestRescue !== null ? { rescueId: latestRescue.rescueId } : {};
    setRan(null);
    run.mutate(
      { command: action.command, args, mode: 'run' },
      {
        onSuccess: response => {
          setRan({ title: action.title, result: response.result });
          onCreated(recordFor(action.command, action.title, args, response.result));
          toast.success(`${action.title}: done`);
        },
      }
    );
  };

  return (
    <section aria-labelledby='quick-title' className={styles.section}>
      <div className={styles.sectionHeader}>
        <h2 id='quick-title' className={styles.sectionTitle}>
          Quick start
        </h2>
        <p className={styles.muted}>
          One click, default settings, no preview. Pick a recipe in the sidebar to change settings.
        </p>
      </div>
      <ul className={styles.tiles}>
        {actions.map(action => {
          const blocked = action.needsRescue && latestRescue === null;
          return (
            <li key={action.command} className={styles.tile}>
              <p className={styles.mutedSmall}>
                {action.description}
                {blocked && (
                  <>
                    {' '}
                    <strong>Generate a rescue first.</strong>
                  </>
                )}
              </p>
              <Button
                size='sm'
                className={styles.touchButton}
                variant='secondary'
                disabled={blocked || (run.isPending && run.variables?.command !== action.command)}
                isLoading={run.isPending && run.variables?.command === action.command}
                onClick={() => handleRun(action)}
              >
                {action.title}
              </Button>
            </li>
          );
        })}
      </ul>
      {run.error !== null && (
        <Alert variant='error' title='The ops service refused this'>
          {run.error.message}
        </Alert>
      )}
      {ran !== null && (
        <RecipeResult
          label={`${ran.title} result`}
          result={ran.result}
          canReadEmail={canReadEmail}
        />
      )}
    </section>
  );
};
