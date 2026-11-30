import { describe, expect, it } from 'vitest';
import { render, screen } from '@/test-utils/render';
import { DonateLink } from './DonateLink';

describe('DonateLink', () => {
  it('links to the rescue donation page, opening a new tab safely', () => {
    render(
      <DonateLink donationUrl='https://www.justgiving.com/happytails' rescueName='Happy Tails' />
    );

    const link = screen.getByRole('link', { name: /donate to this rescue/i });
    expect(link).toHaveAttribute('href', 'https://www.justgiving.com/happytails');
    expect(link).toHaveAttribute('target', '_blank');
    const rel = link.getAttribute('rel') ?? '';
    expect(rel).toContain('noopener');
    expect(rel).toContain('noreferrer');
  });

  it('says in its accessible name that it opens an external site in a new tab', () => {
    render(
      <DonateLink donationUrl='https://www.justgiving.com/happytails' rescueName='Happy Tails' />
    );

    expect(
      screen.getByRole('link', {
        name: 'Donate to this rescue: Happy Tails (opens an external site in a new tab)',
      })
    ).toBeInTheDocument();
  });

  it.each([
    ['no link is set', undefined],
    ['the link is empty', ''],
    ['the link is not https', 'http://example.org/donate'],
    ['the link is a javascript: URL', 'javascript:alert(1)'],
    ['the link carries credentials', 'https://user:pw@example.org/donate'],
  ])('renders nothing when %s', (_label, donationUrl) => {
    render(<DonateLink donationUrl={donationUrl} rescueName='Happy Tails' />);

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
