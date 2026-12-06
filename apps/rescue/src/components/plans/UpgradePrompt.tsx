import React from 'react';
import { Link } from 'react-router';
import { Alert } from '@adopt-dont-shop/lib.components';
import * as styles from './UpgradePrompt.css';

type UpgradePromptProps = {
  title: string;
  children: React.ReactNode;
};

/** A notice that a plan limit is in the way, with the route to the plan page. */
const UpgradePrompt: React.FC<UpgradePromptProps> = ({ title, children }) => (
  <Alert variant="warning" title={title}>
    {children}{' '}
    <Link to="/plan" className={styles.viewPlansLink}>
      View plans
    </Link>
  </Alert>
);

export default UpgradePrompt;
