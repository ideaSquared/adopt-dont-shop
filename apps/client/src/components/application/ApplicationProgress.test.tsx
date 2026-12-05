import { describe, it, expect } from 'vitest';
import { render, screen } from '@/test-utils/render';
import { ApplicationProgress } from './ApplicationProgress';

const steps = [
  { id: 1, title: 'About you', description: 'Tell us a bit about yourself' },
  { id: 2, title: 'Your home', description: 'Where the pet will live' },
  { id: 3, title: 'Review', description: 'Final check' },
];

describe('ApplicationProgress', () => {
  it('shows one compact "Step N of M" line with the current step title', () => {
    render(<ApplicationProgress steps={steps} currentStep={2} />);

    expect(screen.getByText('Step 2 of 3 — Your home')).toBeInTheDocument();
  });

  it('does not list every step', () => {
    render(<ApplicationProgress steps={steps} currentStep={2} />);

    expect(screen.queryByText('About you')).not.toBeInTheDocument();
    expect(screen.queryByText('Review')).not.toBeInTheDocument();
    expect(screen.queryByTestId('application-stepper')).not.toBeInTheDocument();
  });

  it('exposes the progress to assistive technology as a progress bar', () => {
    render(<ApplicationProgress steps={steps} currentStep={2} />);

    const bar = screen.getByRole('progressbar', { name: /application progress/i });
    expect(bar).toHaveAttribute('aria-valuemin', '1');
    expect(bar).toHaveAttribute('aria-valuemax', '3');
    expect(bar).toHaveAttribute('aria-valuenow', '2');
    expect(bar).toHaveAttribute('aria-valuetext', 'Step 2 of 3: Your home');
  });

  it('announces the new step when it changes', () => {
    const { rerender } = render(<ApplicationProgress steps={steps} currentStep={2} />);
    const announcement = screen.getByRole('status');
    expect(announcement).toHaveTextContent('Step 2 of 3 — Your home');

    rerender(<ApplicationProgress steps={steps} currentStep={3} />);

    expect(screen.getByRole('status')).toHaveTextContent('Step 3 of 3 — Review');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3');
  });

  it('works for a rescue with a single step', () => {
    render(<ApplicationProgress steps={[steps[2]]} currentStep={1} />);

    expect(screen.getByText('Step 1 of 1 — Review')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '1');
  });
});
