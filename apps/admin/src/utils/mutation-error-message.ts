const GENERIC_MESSAGE = 'Something went wrong. Please try again.';

const MESSAGES_BY_STATUS: Record<number, string> = {
  401: 'Your session has expired. Sign in again to continue.',
  403: "You don't have permission to do that. Ask an administrator if you need access.",
  429: 'Too many requests. Wait a moment and try again.',
};

const statusOf = (error: unknown): number | undefined => {
  if (typeof error !== 'object' || error === null || !('status' in error)) {
    return undefined;
  }
  return typeof error.status === 'number' ? error.status : undefined;
};

// Fixed copy per failure class, so server internals never reach the toast.
export const mutationErrorMessage = (error: unknown): string => {
  if (error instanceof TypeError) {
    return 'Could not reach the server. Check your connection and try again.';
  }
  const status = statusOf(error);
  return (status !== undefined && MESSAGES_BY_STATUS[status]) || GENERIC_MESSAGE;
};
