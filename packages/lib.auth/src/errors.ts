// Thrown by the auth context when valid credentials belong to a user type this app does not
// serve. Its message is written for the person signing in (it says which app to use), so the
// login form shows it as it is instead of the generic "Sign-in failed" text.
export class WrongAppError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WrongAppError';
  }
}
