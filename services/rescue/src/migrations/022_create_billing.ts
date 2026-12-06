import type { MigrationBuilder } from 'node-pg-migrate';

// Billing state for the placeholder Stripe integration (#2354, work item 4).
//
// Three changes, all default-off so nothing a current user sees changes:
//   - rescues.plan_override marks a plan an admin assigned by hand. While it is
//     set, billing events never change the plan; an admin can clear it. Every
//     plan assigned before billing existed was assigned by hand, so existing
//     paid plans are backfilled as overrides.
//   - billing_subscriptions holds one row per rescue: the subscription's status,
//     period end, a downgrade or cancel waiting for period end, the start of
//     the failed-payment grace period, and the promotion code recorded at
//     checkout. Prices are plain pence in GBP; no VAT columns (the rescue is
//     not VAT-registered yet; revisit before going live).
//   - billing_events is the idempotent event store. The provider's event id is
//     the primary key, so a replayed event is a no-op (INSERT ... ON CONFLICT
//     DO NOTHING).
//
// GDPR: none of these tables hold a user id, email or name. They are keyed by
// rescue, which is an organisation record, so the erase path (gdpr/erase.ts)
// has nothing to remove from them.

const PLAN_VALUES = ['free', 'growth', 'professional'];
const STATUS_VALUES = ['active', 'past_due', 'canceled'];

const inList = (values: string[]): string => values.map(v => `'${v}'`).join(', ');

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumns('rescues', {
    plan_override: { type: 'boolean', notNull: true, default: false },
  });
  pgm.sql(`UPDATE rescues SET plan_override = true WHERE plan <> 'free'`);

  pgm.createTable('billing_subscriptions', {
    rescue_id: {
      type: 'uuid',
      primaryKey: true,
      references: 'rescues(rescue_id)',
      onDelete: 'CASCADE',
    },
    provider_subscription_id: { type: 'varchar(255)', notNull: true },
    plan: { type: 'varchar(32)', notNull: true },
    status: { type: 'varchar(16)', notNull: true, default: 'active' },
    price_pence: { type: 'integer' },
    current_period_end: { type: 'timestamptz' },
    cancel_at_period_end: { type: 'boolean', notNull: true, default: false },
    pending_plan: { type: 'varchar(32)' },
    past_due_since: { type: 'timestamptz' },
    promotion_code: { type: 'varchar(64)' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('billing_subscriptions', 'billing_subscriptions_plan_check', {
    check: `plan IN (${inList(PLAN_VALUES)})`,
  });
  pgm.addConstraint('billing_subscriptions', 'billing_subscriptions_pending_plan_check', {
    check: `pending_plan IS NULL OR pending_plan IN (${inList(PLAN_VALUES)})`,
  });
  pgm.addConstraint('billing_subscriptions', 'billing_subscriptions_status_check', {
    check: `status IN (${inList(STATUS_VALUES)})`,
  });
  pgm.addConstraint('billing_subscriptions', 'billing_subscriptions_price_check', {
    check: 'price_pence IS NULL OR price_pence >= 0',
  });

  pgm.createTable('billing_events', {
    event_id: { type: 'varchar(255)', primaryKey: true },
    event_type: { type: 'varchar(100)', notNull: true },
    rescue_id: { type: 'uuid' },
    received_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('billing_events', 'rescue_id', { name: 'billing_events_rescue_id_idx' });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('billing_events');
  pgm.dropTable('billing_subscriptions');
  pgm.dropColumns('rescues', ['plan_override']);
};
