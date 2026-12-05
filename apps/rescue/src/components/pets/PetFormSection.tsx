import React from 'react';
import { ChevronDown } from 'lucide-react';
import * as styles from './PetFormSection.css';

type PetFormSectionProps = {
  id: string;
  title: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
};

/**
 * One group of pet form fields. On a phone it is a collapsible section with a
 * tappable heading; from the `md` breakpoint up the heading is hidden and the
 * fields are laid out exactly as before. A collapsed section is only hidden,
 * never unmounted, so its values still submit.
 */
const PetFormSection: React.FC<PetFormSectionProps> = ({ id, title, open, onToggle, children }) => (
  <section className={styles.section}>
    <h3 className={styles.heading}>
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        aria-controls={`${id}-fields`}
        onClick={onToggle}
      >
        {title}
        <ChevronDown size="1em" aria-hidden="true" className={styles.chevron({ open })} />
      </button>
    </h3>
    <div id={`${id}-fields`} className={styles.body} data-collapsed={open ? 'false' : 'true'}>
      {children}
    </div>
  </section>
);

export default PetFormSection;
