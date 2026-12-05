import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test-utils/render';
import userEvent from '@testing-library/user-event';
import { createMockUser } from '@adopt-dont-shop/lib.dev-tools';
import { ProfileEditForm } from './ProfileEditForm';

const baseUser = createMockUser({
  userId: 'user-1',
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
});

describe('ProfileEditForm', () => {
  it('renders labelled fields for the editable profile data', () => {
    render(<ProfileEditForm user={baseUser} onSave={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByLabelText(/first name/i)).toHaveValue('Ada');
    expect(screen.getByLabelText(/^email/i)).toHaveValue('ada@example.com');
    expect(screen.getByLabelText(/phone number/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/bio/i)).toBeInTheDocument();
  });

  it('shows inline validation errors when required fields are cleared', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<ProfileEditForm user={baseUser} onSave={onSave} onCancel={vi.fn()} />);

    await user.clear(screen.getByLabelText(/first name/i));
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('First name is required')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('shows the email read-only and points to the verified change in Settings', () => {
    render(<ProfileEditForm user={baseUser} onSave={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByLabelText(/^email/i)).toHaveAttribute('readonly');
    expect(screen.getByText(/go to settings, then account/i)).toBeInTheDocument();
  });

  it('clears a field error once the user edits it', async () => {
    const user = userEvent.setup();
    render(<ProfileEditForm user={baseUser} onSave={vi.fn()} onCancel={vi.fn()} />);

    await user.clear(screen.getByLabelText(/first name/i));
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('First name is required')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/first name/i), 'Grace');
    expect(screen.queryByText('First name is required')).not.toBeInTheDocument();
  });

  it('submits mapped profile data when valid', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<ProfileEditForm user={baseUser} onSave={onSave} onCancel={vi.fn()} />);

    await user.clear(screen.getByLabelText(/first name/i));
    await user.type(screen.getByLabelText(/first name/i), 'Grace');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    expect(onSave).toHaveBeenCalledTimes(1);
    const payload = onSave.mock.calls[0][0] as { firstName?: string; email?: string };
    expect(payload.firstName).toBe('Grace');
    expect(payload.email).toBe('ada@example.com');
  });

  describe('County', () => {
    const userWithCounty = { ...baseUser, county: 'West Yorkshire' };

    it('shows the saved county in an optional text field', () => {
      render(<ProfileEditForm user={userWithCounty} onSave={vi.fn()} onCancel={vi.fn()} />);

      const county = screen.getByLabelText(/county/i);
      expect(county).toHaveValue('West Yorkshire');
      expect(county).not.toBeRequired();
    });

    it('no longer asks for a US state', () => {
      render(<ProfileEditForm user={userWithCounty} onSave={vi.fn()} onCancel={vi.fn()} />);

      expect(screen.queryByText(/^state$/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/select state/i)).not.toBeInTheDocument();
    });

    it('sends the edited county when saving', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(<ProfileEditForm user={userWithCounty} onSave={onSave} onCancel={vi.fn()} />);

      await user.clear(screen.getByLabelText(/county/i));
      await user.type(screen.getByLabelText(/county/i), 'Kent');
      await user.click(screen.getByRole('button', { name: /save changes/i }));

      expect(onSave).toHaveBeenCalledTimes(1);
      expect((onSave.mock.calls[0][0] as { county?: string }).county).toBe('Kent');
    });

    it('lets the county be left empty', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(<ProfileEditForm user={baseUser} onSave={onSave} onCancel={vi.fn()} />);

      expect(screen.getByLabelText(/county/i)).toHaveValue('');
      await user.type(screen.getByLabelText(/first name/i), 'x');
      await user.click(screen.getByRole('button', { name: /save changes/i }));

      expect(onSave).toHaveBeenCalledTimes(1);
      expect((onSave.mock.calls[0][0] as { county?: string }).county).toBe('');
    });
  });

  describe('UK defaults', () => {
    it('defaults the country to the United Kingdom when none is saved', () => {
      render(<ProfileEditForm user={baseUser} onSave={vi.fn()} onCancel={vi.fn()} />);

      expect(screen.getByLabelText(/^country/i)).toHaveValue('GB');
    });

    it('sends the United Kingdom when the user saves without choosing a country', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(<ProfileEditForm user={baseUser} onSave={onSave} onCancel={vi.fn()} />);

      await user.type(screen.getByLabelText(/first name/i), 'x');
      await user.click(screen.getByRole('button', { name: /save changes/i }));

      expect((onSave.mock.calls[0][0] as { country?: string }).country).toBe('GB');
    });

    it('keeps a country the user has already saved', () => {
      render(
        <ProfileEditForm
          user={{ ...baseUser, country: 'US' }}
          onSave={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      expect(screen.getByLabelText(/^country/i)).toHaveValue('US');
    });

    it('uses UK examples in the address and town placeholders', () => {
      render(<ProfileEditForm user={baseUser} onSave={vi.fn()} onCancel={vi.fn()} />);

      expect(screen.getByLabelText(/^address/i)).toHaveAttribute('placeholder', '123 High Street');
      expect(screen.getByLabelText(/^city/i)).toHaveAttribute('placeholder', 'London');
    });
  });
});
