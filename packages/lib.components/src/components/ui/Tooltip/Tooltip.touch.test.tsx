import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Tooltip } from './Tooltip';

const setup = () => {
  const user = userEvent.setup();
  render(
    <div>
      <Tooltip content='Helpful hint'>
        <button type='button'>Action</button>
      </Tooltip>
      <button type='button'>Elsewhere</button>
    </div>
  );
  return {
    user,
    trigger: screen.getByRole('button', { name: 'Action' }),
    elsewhere: screen.getByRole('button', { name: 'Elsewhere' }),
  };
};

const tap = (user: ReturnType<typeof userEvent.setup>, target: Element) =>
  user.pointer({ keys: '[TouchA]', target });

describe('Tooltip on touch devices', () => {
  it('opens when the trigger is tapped', async () => {
    const { user, trigger } = setup();

    await tap(user, trigger);

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Helpful hint');
    expect(trigger).toHaveAccessibleDescription('Helpful hint');
  });

  it('closes when the trigger is tapped again', async () => {
    const { user, trigger } = setup();
    await tap(user, trigger);
    await screen.findByRole('tooltip');

    await tap(user, trigger);

    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
  });

  it('closes when the user taps away', async () => {
    const { user, trigger, elsewhere } = setup();
    await tap(user, trigger);
    await screen.findByRole('tooltip');

    await tap(user, elsewhere);

    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
  });

  it('closes on Escape after opening by tap', async () => {
    const { user, trigger } = setup();
    await tap(user, trigger);
    await screen.findByRole('tooltip');

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
  });

  it('still opens on keyboard focus and mouse hover after a tap', async () => {
    const { user, trigger, elsewhere } = setup();
    await tap(user, trigger);
    await tap(user, elsewhere);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());

    await user.hover(trigger);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Helpful hint');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());

    elsewhere.focus();
    await user.tab({ shift: true });
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Helpful hint');
  });

  it('calls the trigger own click handler', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Tooltip content='Helpful hint'>
        <button type='button' onClick={onClick}>
          Action
        </button>
      </Tooltip>
    );

    await tap(user, screen.getByRole('button', { name: 'Action' }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
