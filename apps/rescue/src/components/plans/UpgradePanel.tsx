import React, { useState } from 'react';
import { Alert, Button, FormField, Input } from '@adopt-dont-shop/lib.components';
import {
  PLAN_CATALOGUE,
  type PlanCatalogueEntry,
  type RescuePlan,
} from '@adopt-dont-shop/lib.types';
import { useStartCheckout } from '../../hooks/useBilling';
import { redirectTo } from '../../utils/navigation';
import { PLAN_NAMES, planPriceLabel, purchasablePlansAbove } from './plan-catalogue';
import * as styles from './UpgradePanel.css';

// Matches what the service accepts, so a typo is caught before a round trip.
const PROMOTION_CODE = /^[A-Za-z0-9_-]{1,64}$/;
const PROMOTION_CODE_HELP =
  'Promotion codes use letters, numbers, - and _ only, up to 64 characters.';

type UpgradePanelProps = {
  rescueId: string;
  currentPlan: RescuePlan;
  /** Lifecycle and prices of each plan. Defaults to PLAN_CATALOGUE; tests pass their own. */
  catalogue?: ReadonlyArray<PlanCatalogueEntry>;
};

// Where the payment page sends the person back to: this page, saying how it went.
const returnUrl = (result: 'success' | 'cancelled'): string => {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('checkout', result);
  return url.toString();
};

const CHECKOUT_FAILED =
  'We could not start the checkout. Please try again, or contact us if it keeps happening.';

/**
 * Upgrade to a bigger plan. Only a plan that is published and has a price is offered, so nothing
 * can be chosen until prices exist. Downgrading and cancelling are not done here; the page says
 * when they take effect.
 */
const UpgradePanel: React.FC<UpgradePanelProps> = ({
  rescueId,
  currentPlan,
  catalogue = PLAN_CATALOGUE,
}) => {
  const [promotionCode, setPromotionCode] = useState('');
  const [promotionCodeError, setPromotionCodeError] = useState<string | null>(null);
  const checkout = useStartCheckout(rescueId);
  const choices = purchasablePlansAbove(currentPlan, catalogue);

  const upgradeTo = (plan: RescuePlan) => {
    const code = promotionCode.trim();
    if (code !== '') {
      if (!PROMOTION_CODE.test(code)) {
        setPromotionCodeError(PROMOTION_CODE_HELP);
        return;
      }
    }
    setPromotionCodeError(null);
    checkout.mutate(
      {
        plan,
        ...(code !== '' && { promotionCode: code }),
        successUrl: returnUrl('success'),
        cancelUrl: returnUrl('cancelled'),
      },
      { onSuccess: session => redirectTo(session.url) }
    );
  };

  return (
    <div className={styles.panel}>
      {choices.length > 0 && (
        <div className={styles.choices}>
          <FormField
            label="Promotion code (optional)"
            htmlFor="promotion-code"
            description="For example a charity or non-profit discount code."
            error={promotionCodeError ?? undefined}
          >
            <Input
              id="promotion-code"
              value={promotionCode}
              onChange={event => {
                setPromotionCode(event.target.value);
                setPromotionCodeError(null);
              }}
              autoComplete="off"
            />
          </FormField>
          {checkout.isError && <Alert variant="error">{CHECKOUT_FAILED}</Alert>}
          <div className={styles.buttons}>
            {choices.map(entry => (
              <Button
                key={entry.planKey}
                variant="primary"
                disabled={checkout.isPending}
                onClick={() => upgradeTo(entry.planKey)}
              >
                {`Upgrade to ${PLAN_NAMES[entry.planKey]} (${planPriceLabel(entry)})`}
              </Button>
            ))}
          </div>
        </div>
      )}
      {choices.length === 0 && currentPlan !== 'professional' && (
        <p className={styles.note}>Upgrades will open once pricing is confirmed.</p>
      )}
      <p className={styles.note}>
        A downgrade or cancellation takes effect at the end of your billing period. Nothing is
        deleted or hidden: if you are over a lower plan&apos;s limits you keep what you have, and
        can only add more within the new limits.
      </p>
    </div>
  );
};

export default UpgradePanel;
