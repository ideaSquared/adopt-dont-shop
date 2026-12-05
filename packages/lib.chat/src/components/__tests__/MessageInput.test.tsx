import { render, screen } from '@testing-library/react';
import { MessageInput } from '../MessageInput';

const renderInput = (value: string, maxLength?: number) =>
  render(
    <MessageInput
      value={value}
      onChange={() => {}}
      onSend={() => {}}
      onKeyPress={() => {}}
      maxLength={maxLength}
    />
  );

describe('MessageInput character counter', () => {
  it('stays hidden while the message is far from the limit', () => {
    renderInput('Hello');

    expect(screen.queryByText(/characters remaining/i)).not.toBeInTheDocument();
  });

  it('appears once the message is close to the limit', () => {
    renderInput('x'.repeat(95), 100);

    expect(screen.getByText('5 characters remaining')).toBeInTheDocument();
  });
});
