import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import DateTime from './DateTime';

const setup = () => {
  const user = userEvent.setup();
  render(
    <div>
      <DateTime timestamp='2024-03-05T14:30:00Z' showTooltip />
      <button type='button'>Elsewhere</button>
    </div>
  );
  return {
    user,
    time: screen.getByText(/5th March 2024/),
    elsewhere: screen.getByRole('button', { name: 'Elsewhere' }),
  };
};

const tap = (user: ReturnType<typeof userEvent.setup>, target: Element) =>
  user.pointer({ keys: '[TouchA]', target });

describe('DateTime tooltip on touch devices', () => {
  it('opens the time-zone clocks when the date is tapped', async () => {
    const { user, time } = setup();

    await tap(user, time);

    expect(await screen.findByText('Local Time:')).toBeInTheDocument();
    expect(screen.getByText('New York:')).toBeInTheDocument();
  });

  it('closes when the date is tapped again', async () => {
    const { user, time } = setup();
    await tap(user, time);
    await screen.findByText('Local Time:');

    await tap(user, time);

    await waitFor(() => expect(screen.queryByText('Local Time:')).not.toBeInTheDocument());
  });

  it('closes when the user taps away', async () => {
    const { user, time, elsewhere } = setup();
    await tap(user, time);
    await screen.findByText('Local Time:');

    await tap(user, elsewhere);

    await waitFor(() => expect(screen.queryByText('Local Time:')).not.toBeInTheDocument());
  });

  it('closes on Escape after opening by tap', async () => {
    const { user, time } = setup();
    await tap(user, time);
    await screen.findByText('Local Time:');

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByText('Local Time:')).not.toBeInTheDocument());
  });

  it('still opens on mouse hover', async () => {
    const { user, time } = setup();

    await user.hover(time);

    expect(await screen.findByText('Local Time:')).toBeInTheDocument();
  });

  it('shows nothing when showTooltip is off', async () => {
    const user = userEvent.setup();
    render(<DateTime timestamp='2024-03-05T14:30:00Z' />);

    await tap(user, screen.getByText(/5th March 2024/));

    expect(screen.queryByText('Local Time:')).not.toBeInTheDocument();
  });
});
