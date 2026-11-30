/**
 * Central export for all admin dashboard hooks
 */

// User hooks
export * from './useUsers';

// Rescue hooks
export * from './useRescues';

// Pet hooks
export * from './usePets';

// Application hooks
export * from './useApplications';

// Analytics hooks
export * from './useAnalytics';

// Inbox hooks
export * from './useInbox';

// Generic entity activity (used by EntityInspector across all entity types)
export * from './useEntityActivity';

// Sanctions on a user, with ban/suspend enforcement state (moderation)
export * from './useUserSanctions';
