// ---------------------------------------------------------------------------
// Branded ID types — prevent accidental cross-entity ID usage at compile time
// ---------------------------------------------------------------------------

type Brand<T, B> = T & { readonly __brand: B };

export type UserId = Brand<string, 'UserId'>;
export type PetId = Brand<string, 'PetId'>;
export type RescueId = Brand<string, 'RescueId'>;
export type ApplicationId = Brand<string, 'ApplicationId'>;
export type ChatId = Brand<string, 'ChatId'>;
export type MessageId = Brand<string, 'MessageId'>;
export type NotificationId = Brand<string, 'NotificationId'>;
export type StaffMemberId = Brand<string, 'StaffMemberId'>;
export type FileUploadId = Brand<string, 'FileUploadId'>;
export type ReportId = Brand<string, 'ReportId'>;
export type SupportTicketId = Brand<string, 'SupportTicketId'>;
export type EmailTemplateId = Brand<string, 'EmailTemplateId'>;
export type SwipeSessionId = Brand<string, 'SwipeSessionId'>;
export type UserSanctionId = Brand<string, 'UserSanctionId'>;
export type RatingId = Brand<string, 'RatingId'>;
export type ContentId = Brand<string, 'ContentId'>;
export type HomeVisitId = Brand<string, 'HomeVisitId'>;
export type InvitationId = Brand<string, 'InvitationId'>;

// ---------------------------------------------------------------------------

/**
 * Configuration options for PermissionsService
 */
export interface PermissionsServiceConfig {
  /**
   * Enable debug logging
   */
  debug?: boolean;
}

/**
 * User role types in the system
 */
export type UserRole =
  | 'adopter'
  | 'rescue_staff'
  | 'rescue_volunteer'
  | 'admin'
  | 'moderator'
  | 'super_admin'
  | 'support_agent';

/**
 * Permission action types
 */
export type PermissionAction =
  | 'create'
  | 'read'
  | 'update'
  | 'delete'
  | 'list'
  | 'archive'
  | 'feature'
  | 'publish'
  | 'approve'
  | 'reject'
  | 'review'
  | 'verify'
  | 'suspend'
  | 'moderate';

/**
 * Resource types in the system
 */
export type PermissionResource =
  | 'users'
  | 'pets'
  | 'applications'
  | 'rescues'
  | 'staff'
  | 'chats'
  | 'messages'
  | 'ratings'
  | 'admin'
  | 'moderation'
  | 'emails'
  | 'notifications';

/**
 * Permission string format: resource.action
 */
export type Permission =
  | `${PermissionResource}.${PermissionAction}`
  | 'admin.dashboard'
  | 'admin.reports'
  | 'admin.audit_logs'
  // Visit checkers (#1929): list and complete the home visits assigned to you.
  | 'home_visits.conduct'
  | 'admin.system_settings'
  // Rescue billing (#2357). Derived per rescue for rescue admins; no auth role grants either, and
  // a platform-admin permission does not imply them.
  | 'rescue.billing.read'
  | 'rescue.billing.manage'
  // Registry-only: held by the gateway's signed billing system principal, no user role (#2354).
  | 'rescue.billing.events.apply'
  | 'admin.feature_flags'
  | 'admin.config.read'
  | 'admin.config.update'
  | 'admin.audit.read'
  | 'admin.data.export'
  | 'admin.security.read'
  | 'admin.security.manage'
  | 'admin.users.search'
  | 'admin.users.read'
  | 'admin.users.update'
  | 'admin.users.create'
  | 'admin.users.deactivate'
  | 'admin.users.reactivate'
  | 'admin.users.bulk_update'
  | 'admin.users.broadcast'
  | 'admin.field_permissions.read'
  | 'admin.field_permissions.write'
  | 'notifications.broadcast'
  | 'reports.read.rescue'
  | 'moderation.reports.review'
  | 'moderation.users.suspend'
  | 'moderation.content.moderate'
  | 'moderation.reports.view'
  | 'moderation.reports.manage'
  | 'moderation.sanctions.manage'
  | 'moderation.tickets.manage'
  | 'moderation.actions.manage'
  | 'moderation.users.sanction'
  | 'cms.content.read'
  | 'cms.content.create'
  | 'cms.content.update'
  | 'cms.content.delete'
  | 'cms.content.publish'
  | 'cms.menu.read'
  | 'cms.menu.create'
  | 'cms.menu.update'
  | 'cms.menu.delete'
  | 'emails.templates.create'
  | 'emails.templates.update'
  | 'emails.templates.delete'
  | 'emails.send'
  | 'emails.queue.manage'
  // Singular "email.*" — this is the literal the notifications
  // email-template admin RPCs actually gate on
  // (services/notifications/src/grpc/email-template-handlers.ts), per the
  // proto's own comment. Distinct from the "emails.*" (plural) literals
  // above; keep both rather than consolidating (ADS-1235).
  | 'email.templates.read'
  | 'email.templates.create'
  | 'email.templates.update'
  | 'email.templates.delete'
  | 'auth.privacy-prefs.read'
  | 'auth.privacy-prefs.read:any'
  | 'auth.privacy-prefs.update'
  | 'auth.privacy-prefs.update:any'
  | 'chat.message.delete:any'
  | 'chat.moderate:any'
  | 'users.profile.update'
  | 'reports.read'
  | 'reports.read:any'
  | 'reports.create'
  | 'reports.update'
  | 'reports.update:any'
  | 'reports.delete'
  | 'reports.delete:any'
  // Second wave of RBAC seed/handler drift (ADS-1304). `foster`
  // isn't in PermissionResource (adding it there would also generate
  // unwanted combinations like `foster.suspend`), so these are explicit
  // literals — same pattern as the auth.privacy-prefs.*/chat.message.*
  // entries above.
  // Promote and demote rescue admins (#2451). Derived per rescue for rescue admins; no auth role
  // grants it, and it is not a resource.action combination, so it is an explicit literal.
  | 'staff.admin.manage'
  | 'foster.create'
  | 'foster.read'
  | 'foster.update'
  | 'foster.request.send'
  | 'notifications.device-tokens.read'
  | 'notifications.device-tokens.read:any'
  | 'notifications.device-tokens.write'
  | 'notifications.device-tokens.write:any'
  | 'notifications.email.send'
  | 'notifications.email-prefs.read'
  | 'notifications.email-prefs.read:any'
  | 'notifications.email-prefs.update'
  | 'notifications.email-prefs.update:any'
  | 'notifications.prefs.read'
  | 'notifications.prefs.read:any'
  | 'notifications.prefs.update'
  | 'notifications.prefs.update:any'
  | 'notifications.cleanup'
  | 'pets.read:any'
  // Platform-wide pet permissions (ADS-1340) the handler always gated on via
  // an `as Permission` cast, because the literal wasn't a member of this
  // union yet — see rescue-permissions.ts for the named constants.
  // pets.manage:any is granted to admin/super_admin (migration 022);
  // pets.favoriters.list:any is registry-only — no role holds it, only the
  // notifications service's signed system principal (migration 026).
  | 'pets.manage:any'
  | 'pets.favoriters.list:any'
  // ADS-1270: cross-tenant read for ListFavoritesForUser (a DIFFERENT
  // permission from pets.favoriters.list:any above — "favorites" is a
  // user's own favourited pets; "favoriters" is who favourited a pet).
  | 'pets.favorites.list:any'
  | 'matching.swipes.read:any'
  // Granted to admin/super_admin (auth migration 043).
  | 'applications.read:any';

/**
 * User with permissions
 */
export interface UserWithPermissions {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  userType: UserRole;
  status: string;
  permissions: Permission[];
}

/**
 * Permission check request
 */
export interface PermissionCheckRequest {
  userId: string;
  permission: Permission;
  resourceId?: string;
  context?: Record<string, unknown>;
}

/**
 * Role assignment request
 */
export interface RoleAssignmentRequest {
  userId: string;
  role: UserRole;
  assignedBy: string;
  reason?: string;
}

/**
 * Permission grant request
 */
export interface PermissionGrantRequest {
  userId: string;
  permissions: Permission[];
  grantedBy: string;
  expiresAt?: string;
  reason?: string;
}

/**
 * Permission audit log entry
 */
export interface PermissionAuditLog {
  logId: string;
  userId: string;
  action: 'granted' | 'revoked' | 'checked' | 'denied';
  permission: Permission;
  resourceId?: string;
  performedBy: string;
  context?: Record<string, unknown>;
  timestamp: string;
  ipAddress?: string;
  userAgent?: string;
}

/**
 * Base response interface
 *
 * Canonical envelope shape for `data`-bearing API responses. Re-exported
 * from each `lib.*` that previously redeclared its own copy
 * (ADS-262) — keep this file as the single source of truth.
 */
export interface BaseResponse<T = unknown> {
  data: T;
  success: boolean;
  message?: string;
  timestamp: string;
}

/**
 * Error response interface
 */
export interface ErrorResponse {
  error: string;
  code?: string;
  details?: Record<string, unknown>;
  timestamp: string;
}

/**
 * Paginated response interface
 *
 * The minimal contract is `data` + `pagination`. Some API responses also
 * include `success`/`message`/`timestamp` (inherited from BaseResponse);
 * these are declared optional so both lightweight list endpoints and full
 * envelope responses satisfy the type.
 */
export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
  success?: boolean;
  message?: string;
  timestamp?: string;
}

/**
 * API Response types for permissions service
 */
export interface PermissionCheckResponse {
  hasPermission: boolean;
  reason?: string;
}

export interface UserPermissionsResponse {
  permissions: Permission[];
}

export interface AuditLogsResponse {
  logs: PermissionAuditLog[];
  total: number;
}

export interface SystemPermissionsResponse {
  permissions: Permission[];
}

// ---------------------------------------------------------------------------
// Money — integer minor units + ISO 4217 currency code
// ---------------------------------------------------------------------------
//
// Storing money as a float invites rounding bugs; storing it without a
// currency invites ambiguity. Money is always { amount, currency } where
// `amount` is an integer in the smallest unit (pence, cents, etc.) and
// `currency` is a 3-letter ISO 4217 code.

export type CurrencyCode = string & { readonly __brand: 'CurrencyCode' };

export interface Money {
  /** Amount in minor units (e.g. 1234 = £12.34 if currency is GBP). */
  amount: number;
  /** ISO 4217 alpha-3 code, uppercase. */
  currency: CurrencyCode;
}

/** Build a Money value, normalising currency to uppercase. */
export const money = (amount: number, currency: string): Money => ({
  amount: Math.round(amount),
  currency: currency.toUpperCase() as CurrencyCode,
});

// ---------------------------------------------------------------------------
// CountryCode — ISO 3166-1 alpha-2 (plan 5.5.9)
// ---------------------------------------------------------------------------
//
// A 2-letter uppercase code (GB, US, DE, ...). Branded so a stray
// "United Kingdom" can't sneak through type-checked code paths.

export type CountryCode = string & { readonly __brand: 'CountryCode' };

/** Build a CountryCode, normalising to uppercase. */
export const countryCode = (code: string): CountryCode => code.toUpperCase() as CountryCode;
