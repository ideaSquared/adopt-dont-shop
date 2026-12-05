import { render, screen } from '@testing-library/react';
import { ReadReceiptIndicator } from './ReadReceiptIndicator';

describe('ReadReceiptIndicator', () => {
  it('shows the delivery state as visible text, not only a symbol', () => {
    render(<ReadReceiptIndicator status="sent" isOwn />);

    expect(screen.getByText('Sent')).toBeVisible();
  });

  it('shows nothing for messages from other people', () => {
    const { container } = render(<ReadReceiptIndicator status="sent" isOwn={false} />);

    expect(container).toBeEmptyDOMElement();
  });
});
