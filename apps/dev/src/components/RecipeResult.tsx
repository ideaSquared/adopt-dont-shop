import * as styles from '../App.css';
import { humanise } from '../utils/labels';
import { findLogins } from '../utils/logins';
import { findIds } from '../utils/results';
import { LoginList } from './LoginList';

type RecipeResultProps = { label: string; result: unknown; canReadEmail: boolean };

// What a recipe run made: its logins (passwords shown once) and the ids for the next recipe.
export const RecipeResult = ({ label, result, canReadEmail }: RecipeResultProps) => {
  const logins = findLogins(result);
  const ids = findIds(result);

  return (
    <section aria-label={label} className={styles.result}>
      {logins.length > 0 && <LoginList logins={logins} canReadEmail={canReadEmail} />}
      {ids.length > 0 && (
        <dl className={styles.ids}>
          {ids.map(([name, value]) => (
            <div key={name} className={styles.idRow}>
              <dt className={styles.idName}>{humanise(name)}</dt>
              <dd className={styles.code}>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
};
