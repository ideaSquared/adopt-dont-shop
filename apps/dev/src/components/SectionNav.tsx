import * as styles from '../App.css';

export type NavItem = { id: string; label: string };

export type NavGroup = { title: string | null; items: readonly NavItem[] };

type SectionNavProps = {
  groups: readonly NavGroup[];
  current: string;
  onSelect: (id: string) => void;
};

// The sidebar: picks the one section the main column shows, so nothing needs a long scroll.
export const SectionNav = ({ groups, current, onSelect }: SectionNavProps) => (
  <nav aria-label='Sections' className={styles.nav}>
    {groups.map((group, index) => (
      <div key={group.title ?? 'top'} className={styles.navGroup}>
        {group.title !== null && (
          <p id={`nav-group-${index}`} className={styles.navGroupTitle}>
            {group.title}
          </p>
        )}
        <ul
          className={styles.navList}
          aria-labelledby={group.title !== null ? `nav-group-${index}` : undefined}
        >
          {group.items.map(item => (
            <li key={item.id}>
              <button
                type='button'
                className={styles.navItem}
                aria-current={item.id === current ? 'true' : undefined}
                onClick={() => onSelect(item.id)}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
    ))}
  </nav>
);
