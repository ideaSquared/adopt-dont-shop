// Statsig User type (compatible with Statsig SDK)
export interface StatsigUser {
  userID: string;
  email?: string;
  customIDs?: Record<string, string>;
  custom?: Record<string, unknown>;
}
