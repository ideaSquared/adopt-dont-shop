import { Alert, Button, toast } from '@adopt-dont-shop/lib.components';
import type { Command } from '@ideasquared/ops';
import { useId, useState } from 'react';

import * as styles from '../App.css';
import { useInvoke } from '../hooks/useOps';
import { parseArgs, type FormValue, type FormValues } from '../utils/args';
import { recordFor, type CreatedRecord } from '../utils/created-store';
import { guideFor, type KnownRescue } from '../utils/recipe-guide';
import { previewWarnings } from '../utils/results';
import { RecipeField } from './RecipeField';
import { PetPicker, RescuePicker } from './RecipePickers';
import { RecipeResult } from './RecipeResult';

type RecipeCardProps = {
  command: Command;
  // Values a field starts with until it is edited, such as the latest rescue's id.
  defaults: FormValues;
  // The rescues this browser made, offered as a choice for a rescueId field.
  rescues: readonly KnownRescue[];
  // The ops catalog's pet-list command, or null when it offers none.
  petList: Command | null;
  onCreated: (record: CreatedRecord) => void;
  canReadEmail: boolean;
};

type Planned = { args: Record<string, unknown>; warnings: string[] };

// One demo recipe: what it makes and why, its fields, a preview, then create.
export const RecipeCard = ({
  command,
  defaults,
  rescues,
  petList,
  onCreated,
  canReadEmail,
}: RecipeCardProps) => {
  const idPrefix = useId();
  const guide = guideFor(command);
  const [edited, setEdited] = useState<FormValues>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [planned, setPlanned] = useState<Planned | null>(null);
  const [result, setResult] = useState<unknown>(null);
  const preview = useInvoke();
  const run = useInvoke();

  const valueOf = (name: string): FormValue | undefined => edited[name] ?? defaults[name];
  const values: FormValues = Object.fromEntries(
    command.fields.map(field => [field.name, valueOf(field.name)])
  );

  const setValue = (name: string) => (value: FormValue) => {
    // A pet belongs to one rescue, so changing the rescue clears the pet.
    setEdited(current => ({
      ...current,
      [name]: value,
      ...(name === 'rescueId' ? { petId: '' } : {}),
    }));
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
          onCreated(recordFor(command.id, guide.title, plan.args, response.result));
          toast.success(`${guide.title}: done`);
        },
      }
    );
  };

  const failure = preview.error ?? run.error;
  const required = command.fields.filter(field => field.required);
  const optional = command.fields.filter(field => !field.required);
  const renderField = (field: Command['fields'][number]) => {
    const props = {
      field,
      id: `${idPrefix}-${field.name}`,
      value: values[field.name],
      error: errors[field.name],
      onChange: setValue(field.name),
    };
    if (field.name === 'rescueId' && rescues.length > 0) {
      return <RescuePicker key={field.name} rescues={rescues} {...props} />;
    }
    if (field.name === 'petId' && petList !== null) {
      return <PetPicker key={field.name} petList={petList} rescueId={values.rescueId} {...props} />;
    }
    return <RecipeField key={field.name} {...props} />;
  };

  return (
    <article className={styles.card} aria-labelledby={`${idPrefix}-title`}>
      <header className={styles.cardHeader}>
        <h3 id={`${idPrefix}-title`} className={styles.cardTitle}>
          {guide.title}
        </h3>
        <code className={styles.commandId}>{command.id}</code>
      </header>
      <p className={styles.why}>{guide.why}</p>

      {(guide.creates.length > 0 || guide.needs !== null) && (
        <dl className={styles.facts}>
          {guide.creates.length > 0 && (
            <div className={styles.fact}>
              <dt className={styles.factName}>Creates</dt>
              <dd className={styles.factValue}>
                <ul className={styles.bullets}>
                  {guide.creates.map(item => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
          {guide.needs !== null && (
            <div className={styles.fact}>
              <dt className={styles.factName}>Needs</dt>
              <dd className={styles.factValue}>{guide.needs}</dd>
            </div>
          )}
        </dl>
      )}

      <form className={styles.form} onSubmit={handlePreview} noValidate>
        {required.map(renderField)}
        {optional.length > 0 && (
          <details className={styles.options}>
            <summary className={styles.optionsSummary}>
              Settings ({optional.length} optional)
            </summary>
            <div className={styles.form}>{optional.map(renderField)}</div>
          </details>
        )}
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
        <section aria-label='Preview' className={styles.stack}>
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
        <RecipeResult label='Result' result={result} canReadEmail={canReadEmail} />
      )}
    </article>
  );
};
