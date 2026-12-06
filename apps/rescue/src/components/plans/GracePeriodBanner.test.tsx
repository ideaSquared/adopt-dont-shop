import { describe, expect, it } from 'vitest';
import { render, screen } from '../../test-utils';
import GracePeriodBanner from './GracePeriodBanner';

describe('GracePeriodBanner', () => {
  it('says the payment failed, until when the plan stays, and that nothing is deleted', () => {
    render(<GracePeriodBanner planEndsAt="2026-07-17T09:00:00.000Z" />);

    const banner = screen.getByRole('alert');
    expect(banner).toHaveTextContent(
      'We could not take your last payment. Your plan stays active until 17/07/2026'
    );
    expect(banner).toHaveTextContent(/moves to the free plan/i);
    expect(banner).toHaveTextContent(/nothing is deleted/i);
  });
});
