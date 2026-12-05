import { Alert, Badge, Spinner } from '@adopt-dont-shop/lib.components';
import type { Catalog } from '@ideasquared/ops';

import * as styles from './App.css';
import { CreatedList } from './components/CreatedList';
import { LATEST_EMAIL_COMMAND } from './components/LatestEmail';
import { QuickStart } from './components/QuickStart';
import { RecipeCard } from './components/RecipeCard';
import { Scenarios } from './components/Scenarios';
import { useCreatedRecords } from './hooks/useCreatedRecords';
import { useCatalog } from './hooks/useOps';
import { STAGING_INBOX_URL } from './utils/labels';
import { knownRescues } from './utils/recipe-guide';

const Recipes = ({ catalog }: { catalog: Catalog }) => {
  const created = useCreatedRecords(catalog.environment);
  // The recipes that make something; their delete commands run from the created list.
  const recipes = catalog.commands.filter(
    command => command.group === 'demo' && command.name.startsWith('create-')
  );
  const canReadEmail = catalog.commands.some(command => command.id === LATEST_EMAIL_COMMAND);
  const rescues = knownRescues(created.records);
  const latestRescue = rescues[0] ?? null;
  // Only a pet list that can be pinned to one rescue is usable for choosing a pet.
  const petList =
    catalog.commands.find(
      command =>
        command.id === 'pets.list' &&
        command.kind === 'read' &&
        command.fields.some(field => field.name === 'rescueIdFilter')
    ) ?? null;
  const defaults = latestRescue === null ? {} : { rescueId: latestRescue.rescueId };

  if (recipes.length === 0) {
    return (
      <p className={styles.muted}>
        The ops service offers no demo recipes on {catalog.environment}. They exist only in dev and
        staging.
      </p>
    );
  }

  return (
    <div className={styles.layout}>
      <div className={styles.main}>
        {created.records.length > 0 && (
          <a href='#created' className={styles.jumpLink}>
            Jump to what you created ({created.records.length})
          </a>
        )}
        <QuickStart
          commands={recipes}
          latestRescue={latestRescue}
          onCreated={created.add}
          canReadEmail={canReadEmail}
        />
        <Scenarios commands={recipes} onCreated={created.add} canReadEmail={canReadEmail} />
        <section aria-labelledby='recipes-title' className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2 id='recipes-title' className={styles.sectionTitle}>
              Recipes
            </h2>
            <p className={styles.muted}>
              Choose settings, preview what will be created, then create it.
            </p>
          </div>
          <ul className={styles.list}>
            {recipes.map(command => (
              <li key={command.id}>
                <RecipeCard
                  command={command}
                  defaults={defaults}
                  rescues={rescues}
                  petList={petList}
                  onCreated={created.add}
                  canReadEmail={canReadEmail}
                />
              </li>
            ))}
          </ul>
        </section>
      </div>
      <aside id='created' className={styles.aside}>
        <CreatedList
          environment={catalog.environment}
          records={created.records}
          onRemoved={created.remove}
          canReadEmail={canReadEmail}
        />
      </aside>
    </div>
  );
};

export const App = () => {
  const catalog = useCatalog();

  return (
    <main className={styles.page}>
      <header className={styles.pageHeader}>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>Test data</h1>
          {catalog.data !== undefined && <Badge variant='info'>{catalog.data.environment}</Badge>}
        </div>
        <p className={styles.lead}>
          Creates demo accounts with the ops service&apos;s recipes and signs you in as them.
          Signing in replaces the session in every app open on this machine.
        </p>
        {catalog.data?.environment === 'staging' && (
          <p className={styles.muted}>
            Staging sends no real email: verification and invitation links are in the{' '}
            <a href={STAGING_INBOX_URL} target='_blank' rel='noreferrer'>
              staging inbox
            </a>
            .
          </p>
        )}
      </header>

      {catalog.isPending && <Spinner label='Loading recipes' />}
      {catalog.isError && (
        <Alert variant='error' title='Cannot reach the ops service'>
          {catalog.error.message}. Locally it runs with <code>pnpm docker:dev</code>; for staging,
          start this app with <code>pnpm dev:web:staging dev</code>.
        </Alert>
      )}
      {catalog.data !== undefined && <Recipes catalog={catalog.data} />}
    </main>
  );
};
