/**
 * Rescue-specific permission constants
 * These permissions are specifically designed for rescue management applications
 */
import type { Permission } from './index.js';

/**
 * Pet Management Permissions
 */
export const PETS_VIEW = 'pets.read' satisfies Permission;
export const PETS_CREATE = 'pets.create' satisfies Permission;
export const PETS_UPDATE = 'pets.update' satisfies Permission;
export const PETS_DELETE = 'pets.delete' satisfies Permission;
export const PETS_LIST = 'pets.list' satisfies Permission;
export const PETS_ARCHIVE = 'pets.archive' satisfies Permission;
// Platform-wide pet permissions (ADS-1340) — scoped across every rescue, not
// just the caller's own. PETS_MANAGE_ANY is the write-side counterpart of
// PETS_READ_ANY ('pets.read:any'), granted to admin/super_admin (migration
// 022). PETS_FAVORITERS_LIST_ANY is registry-only — granted to no role;
// only the notifications service's signed system principal carries it
// (migration 026, services/notifications/src/grpc/pets-client.ts).
export const PETS_MANAGE_ANY = 'pets.manage:any' satisfies Permission;
export const PETS_FAVORITERS_LIST_ANY = 'pets.favoriters.list:any' satisfies Permission;

/**
 * Application Management Permissions
 */
export const APPLICATIONS_VIEW = 'applications.read' satisfies Permission;
export const APPLICATIONS_CREATE = 'applications.create' satisfies Permission;
export const APPLICATIONS_UPDATE = 'applications.update' satisfies Permission;
export const APPLICATIONS_PROCESS = 'applications.review' satisfies Permission;
export const APPLICATIONS_APPROVE = 'applications.approve' satisfies Permission;
export const APPLICATIONS_REJECT = 'applications.reject' satisfies Permission;
export const APPLICATIONS_LIST = 'applications.list' satisfies Permission;
// Platform-wide application read: list and count applications across every
// rescue, not just the caller's own. Granted to admin/super_admin (auth
// migration 043).
export const APPLICATIONS_VIEW_ANY = 'applications.read:any' satisfies Permission;

/**
 * Home Visit Permissions (#1929)
 *
 * Held by a rescue member who can be assigned as a visit checker (volunteers and staff). It lets
 * them list the visits assigned to them and record an outcome and notes on those visits only;
 * assigning a checker and every other visit change still needs APPLICATIONS_PROCESS.
 */
export const HOME_VISITS_CONDUCT = 'home_visits.conduct' satisfies Permission;

/**
 * Staff Management Permissions
 */
export const STAFF_VIEW = 'staff.read' satisfies Permission;
export const STAFF_CREATE = 'staff.create' satisfies Permission;
export const STAFF_UPDATE = 'staff.update' satisfies Permission;
export const STAFF_DELETE = 'staff.delete' satisfies Permission;
export const STAFF_LIST = 'staff.list' satisfies Permission;
export const STAFF_SUSPEND = 'staff.suspend' satisfies Permission;
// Promote or demote a rescue admin. Derived per rescue for rescue admins (#2451); no auth
// role grants it.
export const STAFF_ADMIN_MANAGE = 'staff.admin.manage' satisfies Permission;

/**
 * Foster Management Permissions
 *
 * Seeded to rescue_staff by auth migration 034. Also gate the rescue's foster
 * and volunteer recruitment applications (rescue.recruitment_applications).
 */
export const FOSTER_CREATE = 'foster.create' satisfies Permission;
export const FOSTER_READ = 'foster.read' satisfies Permission;
export const FOSTER_UPDATE = 'foster.update' satisfies Permission;

/**
 * Placement request broadcasts (#1925)
 *
 * Held by rescue staff who send a "who can take this animal?" request to the rescue's matching
 * fosters. Scoped to the rescue; it also gates reading and closing that rescue's requests and
 * seeing the replies. Seeded to rescue_staff by auth migration 047.
 */
export const FOSTER_REQUEST_SEND = 'foster.request.send' satisfies Permission;

/**
 * Rescue Management Permissions
 */
export const RESCUE_SETTINGS_VIEW = 'rescues.read' satisfies Permission;
export const RESCUE_SETTINGS_UPDATE = 'rescues.update' satisfies Permission;
export const RESCUE_BILLING_VIEW = 'rescue.billing.read' satisfies Permission;
export const RESCUE_BILLING_MANAGE = 'rescue.billing.manage' satisfies Permission;
// Applies a billing provider event to a rescue. Held only by the gateway's signed
// billing system principal (webhook route); no user role carries it.
export const RESCUE_BILLING_APPLY_EVENT = 'rescue.billing.events.apply' satisfies Permission;

/**
 * Analytics & Reporting Permissions
 */
export const ANALYTICS_VIEW = 'admin.reports' satisfies Permission;
export const ANALYTICS_EXPORT = 'admin.reports' satisfies Permission;
export const REPORTS_GENERATE = 'admin.reports' satisfies Permission;
// Gates the rescue Analytics page in the nav (see apps/rescue Navigation.tsx).
export const REPORTS_READ_RESCUE = 'reports.read.rescue' satisfies Permission;

/**
 * Communication Permissions
 */
export const CHAT_VIEW = 'chats.read' satisfies Permission;
export const CHAT_CREATE = 'chats.create' satisfies Permission;
export const CHAT_UPDATE = 'chats.update' satisfies Permission;
export const MESSAGES_VIEW = 'messages.read' satisfies Permission;
export const MESSAGES_SEND = 'messages.create' satisfies Permission;

/**
 * Notification Permissions
 */
export const NOTIFICATIONS_VIEW = 'notifications.read' satisfies Permission;
export const NOTIFICATIONS_CREATE = 'notifications.create' satisfies Permission;
export const NOTIFICATIONS_UPDATE = 'notifications.update' satisfies Permission;
export const NOTIFICATIONS_DELETE = 'notifications.delete' satisfies Permission;
export const NOTIFICATIONS_BROADCAST = 'notifications.broadcast' satisfies Permission;

/**
 * Moderation Permissions
 *
 * Grouped, dedicated permissions for the moderation service. These replace
 * the ADMIN_DASHBOARD placeholder the moderation handlers previously gated on.
 * "view" is read-only; "manage" covers acting on / mutating the resource.
 */
export const MODERATION_REPORTS_VIEW = 'moderation.reports.view' satisfies Permission;
export const MODERATION_REPORTS_MANAGE = 'moderation.reports.manage' satisfies Permission;
export const MODERATION_SANCTIONS_MANAGE = 'moderation.sanctions.manage' satisfies Permission;
export const MODERATION_TICKETS_MANAGE = 'moderation.tickets.manage' satisfies Permission;
export const MODERATION_ACTIONS_MANAGE = 'moderation.actions.manage' satisfies Permission;
// Narrow: only suspend or ban a user via service.auth. Held by service.moderation's
// service principal and granted to the moderator, admin and super_admin roles.
export const MODERATION_USERS_SANCTION = 'moderation.users.sanction' satisfies Permission;

/**
 * Admin Permissions
 */
export const ADMIN_DASHBOARD = 'admin.dashboard' satisfies Permission;
export const ADMIN_AUDIT_LOGS = 'admin.audit_logs' satisfies Permission;
export const ADMIN_FEATURE_FLAGS = 'admin.feature_flags' satisfies Permission;
export const ADMIN_SYSTEM_SETTINGS = 'admin.system_settings' satisfies Permission;
export const ADMIN_SECURITY_READ = 'admin.security.read' satisfies Permission;
export const ADMIN_SECURITY_MANAGE = 'admin.security.manage' satisfies Permission;

/**
 * Admin Privacy Tools Permissions (ADS-1340)
 *
 * GDPR Art. 20 / 17 admin surface (services/auth/src/grpc/
 * privacy-handlers.ts): ExportUserData + RequestAccountDeletion. Both are
 * seeded to the admin role by the core RBAC migration (016_seed_core_rbac.ts).
 */
export const ADMIN_DATA_EXPORT = 'admin.data.export' satisfies Permission;
export const USERS_DELETE = 'users.delete' satisfies Permission;

/**
 * Admin User Management Permissions (ADS-1235)
 *
 * The admin console's /api/v1/users/* surface (services/auth/src/grpc/
 * admin-handlers.ts). ADMIN_USERS_BROADCAST is granted to no role in the
 * RBAC seed — the only caller is the notifications service's system
 * principal, which stamps it directly rather than resolving it from a
 * role's DB grants.
 */
export const ADMIN_USERS_SEARCH = 'admin.users.search' satisfies Permission;
export const ADMIN_USERS_READ = 'admin.users.read' satisfies Permission;
export const ADMIN_USERS_UPDATE = 'admin.users.update' satisfies Permission;
export const ADMIN_USERS_CREATE = 'admin.users.create' satisfies Permission;
export const ADMIN_USERS_DEACTIVATE = 'admin.users.deactivate' satisfies Permission;
export const ADMIN_USERS_REACTIVATE = 'admin.users.reactivate' satisfies Permission;
export const ADMIN_USERS_BULK_UPDATE = 'admin.users.bulk_update' satisfies Permission;
export const ADMIN_USERS_BROADCAST = 'admin.users.broadcast' satisfies Permission;

/**
 * Admin Field-Permissions Management (ADS-1235)
 *
 * Admin-only CRUD over the field-level permission overrides
 * (services/auth/src/grpc/field-permission-handlers.ts).
 */
export const ADMIN_FIELD_PERMISSIONS_READ = 'admin.field_permissions.read' satisfies Permission;
export const ADMIN_FIELD_PERMISSIONS_WRITE = 'admin.field_permissions.write' satisfies Permission;

/**
 * CMS Permissions (ADS-1235)
 *
 * Admin-facing content + navigation-menu management
 * (services/cms/src/grpc/handlers.ts). Public reads are unauthenticated
 * and need no permission.
 */
export const CMS_CONTENT_READ = 'cms.content.read' satisfies Permission;
export const CMS_CONTENT_CREATE = 'cms.content.create' satisfies Permission;
export const CMS_CONTENT_UPDATE = 'cms.content.update' satisfies Permission;
export const CMS_CONTENT_DELETE = 'cms.content.delete' satisfies Permission;
export const CMS_CONTENT_PUBLISH = 'cms.content.publish' satisfies Permission;
export const CMS_MENU_READ = 'cms.menu.read' satisfies Permission;
export const CMS_MENU_CREATE = 'cms.menu.create' satisfies Permission;
export const CMS_MENU_UPDATE = 'cms.menu.update' satisfies Permission;
export const CMS_MENU_DELETE = 'cms.menu.delete' satisfies Permission;

/**
 * Email Template Permissions (ADS-1235)
 *
 * Admin CRUD over the notifications service's email templates
 * (services/notifications/src/grpc/email-template-handlers.ts). Singular
 * "email.*" — see the Permission type definition for why this is distinct
 * from the pre-existing "emails.*" (plural) literals.
 */
export const EMAIL_TEMPLATES_READ = 'email.templates.read' satisfies Permission;
export const EMAIL_TEMPLATES_CREATE = 'email.templates.create' satisfies Permission;
export const EMAIL_TEMPLATES_UPDATE = 'email.templates.update' satisfies Permission;
export const EMAIL_TEMPLATES_DELETE = 'email.templates.delete' satisfies Permission;

/**
 * Read back queued emails (services/notifications/src/grpc/queued-email-handlers.ts).
 * No role holds it: service.ops mints it for `pnpm ops demo latest-email`.
 */
export const EMAILS_QUEUE_MANAGE = 'emails.queue.manage' satisfies Permission;

/**
 * Privacy Preferences Permissions (ADS-1235)
 *
 * Self-service by design (services/auth/src/grpc/privacy-prefs-handlers.ts)
 * — every user-facing role holds the base read/update permission so callers
 * can manage their own row; the ":any" variants are the admin-only
 * cross-user escape hatch.
 */
export const AUTH_PRIVACY_PREFS_READ = 'auth.privacy-prefs.read' satisfies Permission;
export const AUTH_PRIVACY_PREFS_READ_ANY = 'auth.privacy-prefs.read:any' satisfies Permission;
export const AUTH_PRIVACY_PREFS_UPDATE = 'auth.privacy-prefs.update' satisfies Permission;
export const AUTH_PRIVACY_PREFS_UPDATE_ANY = 'auth.privacy-prefs.update:any' satisfies Permission;

/**
 * Chat Moderation Permissions (ADS-1235)
 *
 * The cross-user escape hatch for DeleteMessage
 * (services/chat/src/grpc/handlers.ts) — a sender may always delete their
 * own message; this permission lets moderators/admins delete anyone's.
 */
export const CHAT_MESSAGE_DELETE_ANY = 'chat.message.delete:any' satisfies Permission;

/**
 * Platform-wide chat oversight. Lets a moderator/admin delete or change the
 * status of ANY rescue's chat, read any chat and see the cross-chat stats.
 * Rescue-scoped delete/lock is gated on CHAT_UPDATE + the chat's rescue.
 */
export const CHAT_MODERATE_ANY = 'chat.moderate:any' satisfies Permission;

/**
 * Grouped permissions for common use cases
 */
export const RescuePermissions = {
  // Pet Management
  PETS_VIEW,
  PETS_CREATE,
  PETS_UPDATE,
  PETS_DELETE,
  PETS_LIST,
  PETS_ARCHIVE,
  PETS_MANAGE_ANY,
  PETS_FAVORITERS_LIST_ANY,

  // Application Management
  APPLICATIONS_VIEW,
  APPLICATIONS_CREATE,
  APPLICATIONS_UPDATE,
  APPLICATIONS_PROCESS,
  APPLICATIONS_APPROVE,
  APPLICATIONS_REJECT,
  APPLICATIONS_LIST,
  APPLICATIONS_VIEW_ANY,

  // Home Visits
  HOME_VISITS_CONDUCT,

  // Staff Management
  STAFF_VIEW,
  STAFF_CREATE,
  STAFF_UPDATE,
  STAFF_DELETE,
  STAFF_LIST,
  STAFF_SUSPEND,
  STAFF_ADMIN_MANAGE,

  // Foster Management
  FOSTER_CREATE,
  FOSTER_READ,
  FOSTER_UPDATE,
  FOSTER_REQUEST_SEND,

  // Rescue Management
  RESCUE_SETTINGS_VIEW,
  RESCUE_SETTINGS_UPDATE,
  RESCUE_BILLING_VIEW,
  RESCUE_BILLING_MANAGE,
  RESCUE_BILLING_APPLY_EVENT,

  // Analytics & Reporting
  ANALYTICS_VIEW,
  ANALYTICS_EXPORT,
  REPORTS_GENERATE,
  REPORTS_READ_RESCUE,

  // Communication
  CHAT_VIEW,
  CHAT_CREATE,
  CHAT_UPDATE,
  MESSAGES_VIEW,
  MESSAGES_SEND,

  // Notifications
  NOTIFICATIONS_VIEW,
  NOTIFICATIONS_CREATE,
  NOTIFICATIONS_UPDATE,
  NOTIFICATIONS_BROADCAST,

  // Moderation
  MODERATION_REPORTS_VIEW,
  MODERATION_REPORTS_MANAGE,
  MODERATION_SANCTIONS_MANAGE,
  MODERATION_TICKETS_MANAGE,
  MODERATION_ACTIONS_MANAGE,
  MODERATION_USERS_SANCTION,

  // Admin
  ADMIN_DASHBOARD,
  ADMIN_AUDIT_LOGS,
  ADMIN_FEATURE_FLAGS,
  ADMIN_SYSTEM_SETTINGS,
  ADMIN_SECURITY_READ,
  ADMIN_SECURITY_MANAGE,

  // Admin Privacy Tools
  ADMIN_DATA_EXPORT,
  USERS_DELETE,

  // Admin User Management
  ADMIN_USERS_SEARCH,
  ADMIN_USERS_READ,
  ADMIN_USERS_UPDATE,
  ADMIN_USERS_CREATE,
  ADMIN_USERS_DEACTIVATE,
  ADMIN_USERS_REACTIVATE,
  ADMIN_USERS_BULK_UPDATE,
  ADMIN_USERS_BROADCAST,

  // Admin Field-Permissions Management
  ADMIN_FIELD_PERMISSIONS_READ,
  ADMIN_FIELD_PERMISSIONS_WRITE,

  // CMS
  CMS_CONTENT_READ,
  CMS_CONTENT_CREATE,
  CMS_CONTENT_UPDATE,
  CMS_CONTENT_DELETE,
  CMS_CONTENT_PUBLISH,
  CMS_MENU_READ,
  CMS_MENU_CREATE,
  CMS_MENU_UPDATE,
  CMS_MENU_DELETE,

  // Email Templates
  EMAIL_TEMPLATES_READ,
  EMAIL_TEMPLATES_CREATE,
  EMAIL_TEMPLATES_UPDATE,
  EMAIL_TEMPLATES_DELETE,

  // Privacy Preferences
  AUTH_PRIVACY_PREFS_READ,
  AUTH_PRIVACY_PREFS_READ_ANY,
  AUTH_PRIVACY_PREFS_UPDATE,
  AUTH_PRIVACY_PREFS_UPDATE_ANY,

  // Chat Moderation
  CHAT_MESSAGE_DELETE_ANY,
  CHAT_MODERATE_ANY,
} as const;

/**
 * Permission groups for different roles
 */
export const RescuePermissionGroups = {
  RESCUE_ADMIN: [...Object.values(RescuePermissions)],

  RESCUE_MANAGER: [
    PETS_VIEW,
    PETS_CREATE,
    PETS_UPDATE,
    APPLICATIONS_VIEW,
    APPLICATIONS_PROCESS,
    APPLICATIONS_APPROVE,
    APPLICATIONS_REJECT,
    HOME_VISITS_CONDUCT,
    FOSTER_REQUEST_SEND,
    STAFF_VIEW,
    STAFF_CREATE,
    STAFF_UPDATE,
    ANALYTICS_VIEW,
    ANALYTICS_EXPORT,
    RESCUE_SETTINGS_VIEW,
    RESCUE_SETTINGS_UPDATE,
    CHAT_VIEW,
    CHAT_CREATE,
    MESSAGES_VIEW,
    MESSAGES_SEND,
    NOTIFICATIONS_VIEW,
    NOTIFICATIONS_CREATE,
  ],

  RESCUE_STAFF: [
    PETS_VIEW,
    PETS_CREATE,
    PETS_UPDATE,
    APPLICATIONS_VIEW,
    APPLICATIONS_PROCESS,
    HOME_VISITS_CONDUCT,
    FOSTER_REQUEST_SEND,
    ANALYTICS_VIEW,
    CHAT_VIEW,
    CHAT_CREATE,
    MESSAGES_VIEW,
    MESSAGES_SEND,
    NOTIFICATIONS_VIEW,
  ],

  VOLUNTEER: [PETS_VIEW, ANALYTICS_VIEW, NOTIFICATIONS_VIEW, HOME_VISITS_CONDUCT],
} as const;
