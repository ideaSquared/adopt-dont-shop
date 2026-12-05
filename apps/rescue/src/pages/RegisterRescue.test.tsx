import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import RegisterRescue from './RegisterRescue';

// Mock navigation
const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

// Mock apiService
const mockPost = vi.fn();
vi.mock('@adopt-dont-shop/lib.api', () => ({
  apiService: {
    post: (...args: unknown[]) => mockPost(...args),
  },
}));

const renderComponent = () =>
  render(
    <MemoryRouter>
      <RegisterRescue />
    </MemoryRouter>
  );

const fillField = (label: string, value: string) => {
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value } });
};

const fillStep1 = () => {
  fillField('First Name', 'Jane');
  fillField('Last Name', 'Doe');
  fillField('Email', 'jane@example.com');
  fillField('Password', 'Password1!');
  fillField('Confirm Password', 'Password1!');
};

const fillStep2 = () => {
  fillField('Organisation Name', 'Happy Tails');
  fillField('Contact Email', 'hello@happytails.org');
};

const fillStep3 = () => {
  fillField('Address', '1 Lane');
  fillField('City', 'London');
  fillField('Postcode', 'SW1A 1AA');
  // Country defaults to GB
};

const clickNext = () => fireEvent.click(screen.getByText('Next'));

describe('RegisterRescue wizard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders step 1 (owner account) initially', () => {
    renderComponent();
    expect(screen.getByText('Your Account')).toBeInTheDocument();
    expect(screen.getByLabelText('First Name')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  it('shows validation errors on step 1 when fields are empty', () => {
    renderComponent();
    clickNext();
    expect(screen.getByText('First name is required')).toBeInTheDocument();
    expect(screen.getByText('Email is required')).toBeInTheDocument();
  });

  it('navigates from step 1 to step 2 when fields are valid', () => {
    renderComponent();
    fillStep1();
    clickNext();
    expect(screen.getByText('Organisation Details')).toBeInTheDocument();
  });

  it('navigates back from step 2 to step 1', () => {
    renderComponent();
    fillStep1();
    clickNext();
    expect(screen.getByText('Organisation Details')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Back'));
    expect(screen.getByText('Your Account')).toBeInTheDocument();
  });

  it('validates password mismatch', () => {
    renderComponent();
    fillField('First Name', 'Jane');
    fillField('Last Name', 'Doe');
    fillField('Email', 'jane@example.com');
    fillField('Password', 'Password1!');
    fillField('Confirm Password', 'DifferentPass1!');
    clickNext();
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
  });

  it('reports all missing password requirements in a single message (ADS-704)', () => {
    renderComponent();
    fillField('First Name', 'Jane');
    fillField('Last Name', 'Doe');
    fillField('Email', 'jane@example.com');
    // "abc" is short, missing uppercase, digit, and special — all should be flagged together.
    fillField('Password', 'abc');
    fillField('Confirm Password', 'abc');
    clickNext();
    const errorText = screen.getByText(/Password must include:/i).textContent ?? '';
    expect(errorText).toMatch(/at least 8 characters/);
    expect(errorText).toMatch(/uppercase letter/);
    expect(errorText).toMatch(/a digit/);
    expect(errorText).toMatch(/special character/);
  });

  it('reaches the review step and shows entered data', () => {
    renderComponent();

    // Step 1
    fillStep1();
    clickNext();
    expect(screen.getByText('Organisation Details')).toBeInTheDocument();

    // Step 2
    fillStep2();
    clickNext();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Address');

    // Step 3
    fillStep3();
    clickNext();
    expect(screen.getByText('Verification Numbers')).toBeInTheDocument();

    // Step 4 - skip optional
    clickNext();

    // Step 5 — Review
    expect(screen.getByText('Review & Submit')).toBeInTheDocument();
    expect(screen.getByText(/Jane Doe/)).toBeInTheDocument();
    expect(screen.getByText(/Happy Tails/)).toBeInTheDocument();
  });

  it('submits the registration and shows success', async () => {
    mockPost.mockResolvedValueOnce({
      data: { rescueId: 'r-1', userId: 'u-1' },
      success: true,
    });

    renderComponent();

    // Navigate to review
    fillStep1();
    clickNext();
    fillStep2();
    clickNext();
    fillStep3();
    clickNext();
    clickNext(); // skip step 4
    expect(screen.getByText('Review & Submit')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Submit Registration'));

    await waitFor(() => {
      expect(screen.getByText('Registration Successful')).toBeInTheDocument();
    });

    expect(mockPost).toHaveBeenCalledWith(
      '/api/v1/rescues/register',
      expect.objectContaining({
        firstName: 'Jane',
        lastName: 'Doe',
        name: 'Happy Tails',
      })
    );
  });

  it('sends every field the gateway requires, including the contact person', async () => {
    mockPost.mockResolvedValueOnce({ success: true });

    renderComponent();
    fillStep1();
    clickNext();
    fillStep2();
    clickNext();
    fillStep3();
    clickNext();
    clickNext();
    fireEvent.click(screen.getByText('Submit Registration'));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][1]).toMatchObject({
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
      password: 'Password1!',
      contactPerson: 'Jane Doe',
      name: 'Happy Tails',
      rescueEmail: 'hello@happytails.org',
      address: '1 Lane',
      city: 'London',
      postcode: 'SW1A 1AA',
      country: 'GB',
    });
  });

  it('tells the visitor the application is pending approval and to verify their email', async () => {
    mockPost.mockResolvedValueOnce({ success: true });

    renderComponent();
    fillStep1();
    clickNext();
    fillStep2();
    clickNext();
    fillStep3();
    clickNext();
    clickNext();
    fireEvent.click(screen.getByText('Submit Registration'));

    expect(await screen.findByText('Registration Successful')).toBeInTheDocument();
    expect(screen.getByText(/pending approval/i)).toBeInTheDocument();
    expect(screen.getByText(/jane@example\.com/)).toBeInTheDocument();
    expect(screen.getByText(/verif/i)).toBeInTheDocument();
  });

  it('lists what happens next as three short steps and offers a way back to sign in', async () => {
    mockPost.mockResolvedValueOnce({ success: true });

    renderComponent();
    fillStep1();
    clickNext();
    fillStep2();
    clickNext();
    fillStep3();
    clickNext();
    clickNext();
    fireEvent.click(screen.getByText('Submit Registration'));

    await screen.findByText('Registration Successful');
    expect(screen.getByRole('heading', { name: 'What happens next' })).toBeInTheDocument();
    const steps = screen.getAllByRole('listitem').map(item => item.textContent ?? '');
    expect(steps).toHaveLength(3);
    expect(steps[0]).toMatch(/check your email.*jane@example\.com/i);
    expect(steps[1]).toMatch(/pending approval/i);
    expect(steps[2]).toMatch(/sign in/i);

    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(mockNavigate).toHaveBeenCalledWith('/login');
  });

  it('keeps the success message neutral for an email that may already have an account', async () => {
    mockPost.mockResolvedValueOnce({ success: true });

    renderComponent();
    fillStep1();
    clickNext();
    fillStep2();
    clickNext();
    fillStep3();
    clickNext();
    clickNext();
    fireEvent.click(screen.getByText('Submit Registration'));

    await screen.findByText('Registration Successful');
    expect(screen.getByText(/already have an account.*sign in/i)).toBeInTheDocument();
  });

  it('shows an error message when submission fails', async () => {
    mockPost.mockRejectedValueOnce(new Error('Email already registered'));

    renderComponent();

    // Navigate to review
    fillStep1();
    clickNext();
    fillStep2();
    clickNext();
    fillStep3();
    clickNext();
    clickNext();
    expect(screen.getByText('Review & Submit')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Submit Registration'));

    await waitFor(() => {
      expect(screen.getByText('Email already registered')).toBeInTheDocument();
    });
  });

  it('cancel button navigates to login', () => {
    renderComponent();
    fireEvent.click(screen.getByText('Cancel'));
    expect(mockNavigate).toHaveBeenCalledWith('/login');
  });

  describe('phone layout', () => {
    it('shows which step the visitor is on as "Step N of 5"', () => {
      renderComponent();
      expect(screen.getByText('Step 1 of 5: Owner')).toBeInTheDocument();
      expect(screen.getByRole('progressbar', { name: 'Registration progress' })).toHaveAttribute(
        'aria-valuenow',
        '1'
      );

      fillStep1();
      clickNext();

      expect(screen.getByText('Step 2 of 5: Organisation')).toBeInTheDocument();
      expect(screen.getByRole('progressbar', { name: 'Registration progress' })).toHaveAttribute(
        'aria-valuenow',
        '2'
      );
    });

    it('marks the required fields as required and leaves the optional ones alone', () => {
      renderComponent();
      expect(screen.getByLabelText('First Name')).toBeRequired();
      expect(screen.getByLabelText('Email')).toBeRequired();
      expect(screen.getByLabelText('Password')).toBeRequired();
      expect(screen.getByText(/fields marked \* are required/i)).toBeInTheDocument();

      fillStep1();
      clickNext();

      expect(screen.getByLabelText('Organisation Name')).toBeRequired();
      expect(screen.getByLabelText('Phone (optional)')).not.toBeRequired();
    });
  });

  describe('filling the form in', () => {
    it('lets the browser and password managers fill the owner fields', () => {
      renderComponent();
      expect(screen.getByLabelText('First Name')).toHaveAttribute('autocomplete', 'given-name');
      expect(screen.getByLabelText('Last Name')).toHaveAttribute('autocomplete', 'family-name');
      expect(screen.getByLabelText('Email')).toHaveAttribute('autocomplete', 'email');
      expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'new-password');
      expect(screen.getByLabelText('Confirm Password')).toHaveAttribute(
        'autocomplete',
        'new-password'
      );
    });

    it('lets the browser fill the organisation and address fields', () => {
      renderComponent();
      fillStep1();
      clickNext();
      expect(screen.getByLabelText('Organisation Name')).toHaveAttribute(
        'autocomplete',
        'organization'
      );
      expect(screen.getByLabelText('Contact Email')).toHaveAttribute('autocomplete', 'email');
      expect(screen.getByLabelText('Phone (optional)')).toHaveAttribute('autocomplete', 'tel');

      fillStep2();
      clickNext();
      expect(screen.getByLabelText('Address')).toHaveAttribute('autocomplete', 'street-address');
      expect(screen.getByLabelText('City')).toHaveAttribute('autocomplete', 'address-level2');
      expect(screen.getByLabelText('County (optional)')).toHaveAttribute(
        'autocomplete',
        'address-level1'
      );
      expect(screen.getByLabelText('Postcode')).toHaveAttribute('autocomplete', 'postal-code');
      expect(screen.getByLabelText(/^country/i)).toHaveAttribute('autocomplete', 'country');
    });

    it('states the password rule before the visitor types', () => {
      renderComponent();
      expect(
        screen.getByText(
          'At least 8 characters, with a lowercase letter, an uppercase letter, a digit and a special character.'
        )
      ).toBeInTheDocument();
    });

    it('asks for the country in plain words', () => {
      renderComponent();
      fillStep1();
      clickNext();
      fillStep2();
      clickNext();

      expect(screen.getByLabelText('Country (2-letter code, e.g. GB)')).toBeInTheDocument();
      expect(screen.queryByLabelText('Country Code')).not.toBeInTheDocument();
    });
  });
});
