import React from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@adopt-dont-shop/lib.components';
import PlanComparison from '../components/plans/PlanComparison';
import * as styles from './PricingPage.css';

/** Public page: what each plan includes, for rescues deciding whether to join. */
const PricingPage: React.FC = () => {
  const navigate = useNavigate();

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <h1 className={styles.title}>Plans for rescues</h1>
        <p className={styles.lead}>
          Every rescue starts on the Free plan. Move to a larger plan when you need room for more
          pets or more people.
        </p>
        <PlanComparison />
        <div className={styles.actions}>
          <Button variant="primary" onClick={() => navigate('/register-rescue')}>
            Register your rescue
          </Button>
          <Button variant="outline" onClick={() => navigate('/login')}>
            Sign in
          </Button>
        </div>
      </div>
    </main>
  );
};

export default PricingPage;
