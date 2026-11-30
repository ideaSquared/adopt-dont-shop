import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { fireEvent } from '@testing-library/react';
import { render, screen } from '@/test-utils/render';

const apiPost = vi.fn();
vi.mock('@/services', () => ({
  api: { post: (...args: unknown[]) => apiPost(...args) },
}));

import { DonateLink } from './DonateLink';

const RESCUE_ID = '3f1f1a52-6d0c-4a3b-9a3e-0d8c8d0b6a11';

beforeEach(() => {
  apiPost.mockReset();
  apiPost.mockResolvedValue(undefined);
});

describe('DonateLink', () => {
  it('links to the rescue donation page, opening a new tab safely', () => {
    render(
      <DonateLink
        donationUrl='https://www.justgiving.com/happytails'
        rescueName='Happy Tails'
        rescueId={RESCUE_ID}
        source='pet_page'
      />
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
      <DonateLink
        donationUrl='https://www.justgiving.com/happytails'
        rescueName='Happy Tails'
        rescueId={RESCUE_ID}
        source='pet_page'
      />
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
    render(
      <DonateLink
        donationUrl={donationUrl}
        rescueName='Happy Tails'
        rescueId={RESCUE_ID}
        source='pet_page'
      />
    );

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  describe('click counting', () => {
    it('counts a click against the rescue and where the link was shown', async () => {
      const user = userEvent.setup();
      render(
        <DonateLink
          donationUrl='https://www.justgiving.com/happytails'
          rescueName='Happy Tails'
          rescueId={RESCUE_ID}
          source='rescue_profile'
        />
      );

      await user.click(screen.getByRole('link', { name: /donate to this rescue/i }));

      expect(apiPost).toHaveBeenCalledTimes(1);
      expect(apiPost).toHaveBeenCalledWith(`/api/v1/rescues/${RESCUE_ID}/donation-clicks`, {
        source: 'rescue_profile',
      });
    });

    it('does not prevent the link from navigating', () => {
      render(
        <DonateLink
          donationUrl='https://www.justgiving.com/happytails'
          rescueName='Happy Tails'
          rescueId={RESCUE_ID}
          source='pet_page'
        />
      );

      const notPrevented = fireEvent.click(screen.getByRole('link'));

      expect(notPrevented).toBe(true);
    });

    it('stays silent when counting fails', async () => {
      apiPost.mockRejectedValue(new Error('429'));
      const user = userEvent.setup();
      render(
        <DonateLink
          donationUrl='https://www.justgiving.com/happytails'
          rescueName='Happy Tails'
          rescueId={RESCUE_ID}
          source='pet_page'
        />
      );

      await user.click(screen.getByRole('link'));

      expect(screen.getByRole('link')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('counts nothing when the link is not shown', () => {
      render(
        <DonateLink
          donationUrl={undefined}
          rescueName='Happy Tails'
          rescueId={RESCUE_ID}
          source='pet_page'
        />
      );

      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(apiPost).not.toHaveBeenCalled();
    });
  });
});
