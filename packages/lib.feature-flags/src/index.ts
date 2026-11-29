/**
 * @adopt-dont-shop/lib.feature-flags
 *
 * The shared Statsig provider and a hook for checking feature gates. No gate is
 * read by the apps today; add one with useFeatureGate('<gate_name>') when a
 * feature needs it.
 */

// Export the shared Statsig provider
export * from './StatsigWrapper';

// Export hooks (main API for apps)
export * from './hooks';

// Export types
export * from './types';
