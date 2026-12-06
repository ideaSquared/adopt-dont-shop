import { describe, expect, it, vi, beforeEach } from 'vitest';
import { toast } from '@adopt-dont-shop/lib.components';
import userEvent from '@testing-library/user-event';
import { renderWithProviders, screen } from '@/test-utils/render';
import { NavUserMenu } from './NavUserMenu';
import type { User } from '@adopt-dont-shop/lib.auth';

const baseUser: User = {
  userId: 'u1',
  email: 'alex@example.com',
  firstName: 'Alex',
  lastName: 'Rivera',
  emailVerified: true,
  userType: 'adopter',
  status: 'active',
};

const mockLogout = vi.fn();
const mockNavigate = vi.fn();

vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return {
    ...actual,
    useAuth: () => ({
      user: baseUser,
      isAuthenticated: true,
      isLoading: false,
      login: vi.fn(),
      register: vi.fn(),
      logout: mockLogout,
      updateProfile: vi.fn(),
      refreshUser: vi.fn(),
    }),
  };
});

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe('NavUserMenu', () => {
  beforeEach(() => {
    mockLogout.mockReset();
    mockNavigate.mockReset();
  });

  it('renders an avatar trigger with the user initials', () => {
    renderWithProviders(<NavUserMenu />);
    const trigger = screen.getByRole('button', { name: /user menu/i });
    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveTextContent('AR');
  });

  it('names the trigger with its visible initials so the label contains the visible text (WCAG 2.5.3)', () => {
    renderWithProviders(<NavUserMenu />);

    expect(screen.getByRole('button', { name: /user menu/i })).toHaveAccessibleName(
      'AR, user menu for Alex Rivera'
    );
  });

  it('opens the menu on click and shows user name and email', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NavUserMenu />);
    await user.click(screen.getByRole('button', { name: /user menu/i }));
    expect(await screen.findByText('Alex Rivera')).toBeInTheDocument();
    expect(screen.getByText('alex@example.com')).toBeInTheDocument();
  });

  it.each([
    ['Profile', '/profile'],
    ['My applications', '/applications'],
    ['Settings', '/profile?tab=settings'],
    ['Help', '/help'],
  ])('navigates to the right route when %s is chosen', async (label, route) => {
    const user = userEvent.setup();
    renderWithProviders(<NavUserMenu />);
    await user.click(screen.getByRole('button', { name: /user menu/i }));
    await user.click(await screen.findByRole('menuitem', { name: label }));
    expect(mockNavigate).toHaveBeenCalledWith(route);
  });

  describe('Help and info group', () => {
    const setPhone = (isPhone: boolean) => {
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: isPhone,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
    };

    it.each([
      ['Blog', '/blog'],
      ['About', '/about'],
      ['Contact', '/contact'],
    ])('offers %s in the menu on phones', async (label, route) => {
      setPhone(true);
      const user = userEvent.setup();
      renderWithProviders(<NavUserMenu />);
      await user.click(screen.getByRole('button', { name: /user menu/i }));
      await user.click(await screen.findByRole('menuitem', { name: label }));
      expect(mockNavigate).toHaveBeenCalledWith(route);
    });

    it('offers the same extra links on a phone held sideways', async () => {
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('(max-height: 500px) and (orientation: landscape)'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
      const user = userEvent.setup();
      renderWithProviders(<NavUserMenu />);
      await user.click(screen.getByRole('button', { name: /user menu/i }));
      expect(await screen.findByRole('menuitem', { name: 'Blog' })).toBeInTheDocument();
    });

    it('keeps the menu short on larger screens', async () => {
      setPhone(false);
      const user = userEvent.setup();
      renderWithProviders(<NavUserMenu />);
      await user.click(screen.getByRole('button', { name: /user menu/i }));
      await screen.findByRole('menuitem', { name: 'Help' });
      expect(screen.queryByRole('menuitem', { name: 'Blog' })).not.toBeInTheDocument();
    });
  });

  it('calls logout and navigates home when Log out is clicked', async () => {
    mockLogout.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderWithProviders(<NavUserMenu />);
    await user.click(screen.getByRole('button', { name: /user menu/i }));
    const logout = await screen.findByRole('menuitem', { name: /log out/i });
    await user.click(logout);
    expect(mockLogout).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/');
    });
    expect(toast.success).toHaveBeenCalledWith("You've been signed out");
  });

  it('sets aria-expanded on the trigger when the menu is open', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NavUserMenu />);
    const trigger = screen.getByRole('button', { name: /user menu/i });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await user.click(trigger);
    await vi.waitFor(() => {
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
    });
  });
});
