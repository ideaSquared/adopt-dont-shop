import { vi, describe, it, expect, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test-utils/render';
import userEvent from '@testing-library/user-event';
import { authService } from '@/services';
import { ResetPasswordPage } from './ResetPasswordPage';

vi.mock('@/services', () => ({
  authService: {
    resetPassword: vi.fn(),
  },
}));

let searchParamsValue = new URLSearchParams('?token=token-123');
const navigateMock = vi.fn();
const setSearchParamsMock = vi.fn();

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useNavigate: () => navigateMock,
    useSearchParams: () => [searchParamsValue, setSearchParamsMock] as const,
  };
});

describe('ResetPasswordPage autocomplete attributes', () => {
  beforeEach(() => {
    navigateMock.mockReset();
    searchParamsValue = new URLSearchParams('?token=token-123');
  });

  it('marks both password fields as new-password so managers prompt to save', () => {
    const { container } = render(<ResetPasswordPage />);

    const passwordInputs = container.querySelectorAll('input[type="password"]');

    expect(passwordInputs.length).toBe(2);
    passwordInputs.forEach(input => {
      expect(input).toHaveAttribute('autocomplete', 'new-password');
    });
  });
});

describe('ResetPasswordPage token hygiene [ADS-1012]', () => {
  beforeEach(() => {
    navigateMock.mockReset();
    setSearchParamsMock.mockReset();
    searchParamsValue = new URLSearchParams('?token=token-123');
  });

  it('strips the reset token from the address bar on mount', () => {
    render(<ResetPasswordPage />);

    expect(setSearchParamsMock).toHaveBeenCalledTimes(1);
    const [nextParams, options] = setSearchParamsMock.mock.calls[0];
    expect((nextParams as URLSearchParams).has('token')).toBe(false);
    expect(options).toEqual({ replace: true });
  });

  it('does not rewrite the URL when there is no token to strip', () => {
    searchParamsValue = new URLSearchParams('');
    render(<ResetPasswordPage />);
    expect(setSearchParamsMock).not.toHaveBeenCalled();
  });
});

describe('ResetPasswordPage submit-gate before token validation [C2-3]', () => {
  beforeEach(() => {
    navigateMock.mockReset();
  });

  it('hides the form and offers a new link when no token is in the URL', async () => {
    searchParamsValue = new URLSearchParams('');

    render(<ResetPasswordPage />);

    expect(screen.queryByRole('button', { name: /^reset password$/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/new password/i)).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /send me a new link/i }));
    expect(navigateMock).toHaveBeenCalledWith('/forgot-password');
  });
});

describe('ResetPasswordPage async error announcement [C2-7]', () => {
  beforeEach(() => {
    navigateMock.mockReset();
  });

  it('exposes the missing-token error in a role="alert" live region on mount', async () => {
    searchParamsValue = new URLSearchParams('');

    render(<ResetPasswordPage />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/expired or isn't complete/i);
  });
});

describe('ResetPasswordPage password policy', () => {
  beforeEach(() => {
    navigateMock.mockReset();
    vi.mocked(authService.resetPassword).mockReset();
    searchParamsValue = new URLSearchParams('?token=token-123');
  });

  const submit = async (password: string) => {
    const user = userEvent.setup();
    render(<ResetPasswordPage />);
    await user.type(screen.getByLabelText('New Password'), password);
    await user.type(screen.getByLabelText('Confirm New Password'), password);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /reset password/i })).toBeEnabled()
    );
    await user.click(screen.getByRole('button', { name: /reset password/i }));
  };

  it('rejects a weak password without calling the API', async () => {
    await submit('alllowercase1!');

    expect(
      await screen.findByText(/uppercase letter/i, { selector: '[role="alert"], p, span' })
    ).toBeInTheDocument();
    expect(authService.resetPassword).not.toHaveBeenCalled();
  });

  it('accepts a password with any symbol, not only @$!%*?&', async () => {
    vi.mocked(authService.resetPassword).mockResolvedValue(undefined);

    await submit('Str0ng-pass#1');

    await waitFor(() =>
      expect(authService.resetPassword).toHaveBeenCalledWith('token-123', 'Str0ng-pass#1')
    );
  });
});
