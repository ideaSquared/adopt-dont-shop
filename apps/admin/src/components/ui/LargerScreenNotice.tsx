import React from 'react';
import * as styles from './LargerScreenNotice.css';

/**
 * Shown at the top of admin pages that are designed for a larger screen
 * (dense tables, charts, configuration). Phone-width only; it never blocks
 * the page.
 */
export const LargerScreenNotice: React.FC = () => (
  <p role='note' className={styles.notice}>
    This page works best on a larger screen. You can still use it here, but some parts may be harder
    to read or tap.
  </p>
);
