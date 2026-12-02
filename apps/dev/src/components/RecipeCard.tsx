import { Alert, Button, toast } from '@adopt-dont-shop/lib.components';
import type { Command } from '@ideasquared/ops';
import { useId, useState } from 'react';

import * as styles from '../App.css';
import { useInvoke } from '../hooks/useOps';
import { parseArgs, type FormValue, type FormValues } from '../utils/args';
import { cleanupFor } from '../utils/cleanup';
import type { CreatedRecord } from '../utils/created-store';
import { humanise } from '../utils/labels';
import { findLogins } from '../utils/logins';
import { findIds, previewWarnings } from '../utils/results';
import { LoginList } from './LoginList';
import { RecipeField } from './RecipeField';

type RecipeCardProps = {
  command: Command;
  onCreated: (record: CreatedRecord) => void;
};

type Planned = { args: Record<string, unknown>; warnings: string[] };

// One demo recipe: fill in its fields, preview what it will do, then create.
export const RecipeCard = ({ command, onCreated }: RecipeCardProps) => {
  const idPrefix = useId();
  const [values, setValues] = useState<FormValues>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [planned, setPlanned] = useState<Planned | null>(null);
  const [result, setResult] = useState<unknown>(null);
  const preview = useInvoke();
  const run = useInvoke();

  const setValue = (name: string) => (value: FormValue) => {
    setValues(current => ({ ...current, [name]: value }));
    setPlanned(null);
    setErrors(({ [name]: _cleared, ...rest }) => rest);
  };

  const handlePreview = (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = parseArgs(command.fields, values);
    if (!parsed.success) {
      setErrors(parsed.errors);
      return;
    }
    setErrors({});
    setResult(null);
    preview.mutate(
      { command: command.id, args: parsed.args, mode: 'preview' },
      {
        onSuccess: response =>
          setPlanned({ args: parsed.args, warnings: previewWarnings(response.result) }),
      }
    );
  };

  const handleCreate = (plan: Planned) => {
    run.mutate(
      { command: command.id, args: plan.args, mode: 'run' },
      {
        onSuccess: response => {
          setPlanned(null);
          setResult(response.result);
          onCreated({
            id: crypto.randomUUID(),
            label: humanise(command.name),
            createdAt: new Date().toISOString(),
            emails: findLogins(response.result).map(login => login.email),
            cleanup: cleanupFor(command.id, plan.args, response.result),
          });
          toast.success(`${humanise(command.name)}: done`);
        },
      }
    );
  };

  const failure = preview.error ?? run.error;
  const logins = findLogins(result);
  const ids = findIds(result);

  return (
    <article className={styles.card} aria-labelledby={`${idPrefix}-title`}>
      <h3 id={`${idPrefix}-title`} className={styles.cardTitle}>
        {humanise(command.name)}
      </h3>
      <p className={styles.muted}>{command.summary}</p>

      <form className={styles.form} onSubmit={handlePreview} noValidate>
        {command.fields.map(field => (
          <RecipeField
            key={field.name}
            field={field}
            id={`${idPrefix}-${field.name}`}
            value={values[field.name]}
            error={errors[field.name]}
            onChange={setValue(field.name)}
          />
        ))}
        <div className={styles.actions}>
          <Button type='submit' variant='secondary' isLoading={preview.isPending}>
            Preview
          </Button>
        </div>
      </form>

      {failure !== null && (
        <Alert variant='error' title='The ops service refused this'>
          {failure.message}
        </Alert>
      )}

      {planned !== null && (
        <section aria-label='Preview' className={styles.header}>
          {planned.warnings.length > 0 && (
            <Alert variant='warning' title='Before you create'>
              <ul>
                {planned.warnings.map(warning => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </Alert>
          )}
          <div className={styles.actions}>
            <Button isLoading={run.isPending} onClick={() => handleCreate(planned)}>
              Create
            </Button>
            <Button variant='ghost' onClick={() => setPlanned(null)}>
              Cancel
            </Button>
          </div>
        </section>
      )}

      {result !== null && (
        <section aria-label='Result' className={styles.header}>
          {logins.length > 0 && <LoginList logins={logins} />}
          {ids.length > 0 && (
            <dl className={styles.ids}>
              {ids.map(([name, value]) => (
                <div key={name} className={styles.idRow}>
                  <dt>{humanise(name)}</dt>
                  <dd className={styles.code}>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}
    </article>
  );
};
