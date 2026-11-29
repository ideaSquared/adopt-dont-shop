import type { Meta, StoryObj } from '@storybook/react';

import { Toaster } from './Toaster';
import { toast } from './toast-store';

const Triggers = () => (
  <div>
    <button type='button' onClick={() => toast.success('Pet saved')}>
      Success
    </button>
    <button type='button' onClick={() => toast.info('Draft saved')}>
      Info
    </button>
    <button type='button' onClick={() => toast.warning('Your session expires soon')}>
      Warning
    </button>
    <button
      type='button'
      onClick={() =>
        toast.error('Could not delete message', {
          action: { label: 'Retry', onClick: () => toast.success('Message deleted') },
        })
      }
    >
      Error with action
    </button>
  </div>
);

const meta: Meta<typeof Toaster> = {
  title: 'Components/Toaster',
  component: Toaster,
  tags: ['autodocs'],
  render: args => (
    <>
      <Triggers />
      <Toaster {...args} />
    </>
  ),
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const BottomCenter: Story = {
  args: { position: 'bottom-center' },
};

export const OneAtATime: Story = {
  args: { visibleToasts: 1 },
};
