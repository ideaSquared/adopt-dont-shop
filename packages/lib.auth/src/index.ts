// Main exports for @adopt-dont-shop/lib.auth

// Services
export { AuthService, authService } from './services/auth-service';
export {
  addPasskey,
  isPasskeyAlreadyAdded,
  isPasskeyPromptDismissed,
  listPasskeys,
  passkeysSupported,
  removePasskey,
} from './services/passkey-service';
export type { AddPasskeyRequest, Passkey } from './services/passkey-service';

// Context & Hooks
export { AuthProvider, AuthContext } from './contexts/AuthContext';
export type { AuthContextType, AuthProviderProps } from './contexts/AuthContext';
export { useAuth } from './hooks/useAuth';
export {
  PermissionsProvider,
  PermissionsContext,
  usePermissions,
} from './contexts/PermissionsContext';
export type {
  PermissionsProviderProps,
  PermissionsContextValue,
} from './contexts/PermissionsContext';
export {
  useHasPermission,
  useHasAnyPermission,
  useHasAllPermissions,
} from './hooks/useHasPermission';
export type { PermissionCheckResult } from './hooks/useHasPermission';
export { useOneTimeUrlToken } from './hooks/useOneTimeUrlToken';

// Components
export { SanctionBannerHost } from './components/SanctionBannerHost';
export { PermissionGate } from './components/PermissionGate';
export type { PermissionGateProps } from './components/PermissionGate';
export { AuthLayout } from './components/AuthLayout';
export type { AuthLayoutProps } from './components/AuthLayout';
export { ForgotPasswordPage, ResetPasswordPage } from './components/PasswordRecoveryPages';
export { LoginForm } from './components/LoginForm';
export type { LoginFormProps } from './components/LoginForm';
export { RegisterForm } from './components/RegisterForm';
export type { RegisterFormProps } from './components/RegisterForm';
export { SocialSignInButtons } from './components/SocialSignInButtons';
export type { SocialSignInButtonsProps, SocialProvider } from './components/SocialSignInButtons';
export { TwoFactorSettings } from './components/TwoFactorSettings';
export {
  ForgotPasswordForm,
  ResetPasswordForm,
  classifyFailure,
  rateLimitMessage,
} from './components/PasswordRecoveryForms';
export { NEW_PASSWORD_HINT, NewPasswordSchema } from './utils/new-password';
export type {
  RequestOutcome,
  ForgotPasswordFormProps,
  ResetPasswordFormProps,
} from './components/PasswordRecoveryForms';
export type { TwoFactorSettingsProps } from './components/TwoFactorSettings';
export { BackupCodesReveal } from './components/BackupCodesReveal';
export type { BackupCodesRevealProps } from './components/BackupCodesReveal';

// Utils
export { isSafeRedirectPath, redirectTargetFromState } from './utils/safeRedirect';

// Types
export * from './types';

// Re-export specific types for convenience
export type {
  User,
  LoginRequest,
  RegisterRequest,
  AuthResponse,
  ChangePasswordRequest,
  RefreshTokenRequest,
  RefreshTokenResponse,
  TwoFactorSetupResponse,
  TwoFactorEnableResponse,
  TwoFactorDisableResponse,
  TwoFactorBackupCodesResponse,
} from './types';

export { RescueRole, Permission, rolePermissions } from './types';
