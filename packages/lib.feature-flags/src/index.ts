/**
 * @adopt-dont-shop/lib.feature-flags
 *
 * The shared Statsig provider and a hook for checking feature gates. The only
 * gates read today are app.client's `adopter_check_in_page`,
 * `rescue_recruitment_forms` and `visit_self_booking` rollouts; add one with
 * useFeatureGate('<gate_name>') when a
 * feature needs it.
 */

// Export the shared Statsig provider
export * from './StatsigWrapper';

// Export hooks (main API for apps)
export * from './hooks';

// Export types
export * from './types';
