import { describe, it, expect, vi, beforeEach } from 'vitest';

import { toast } from '@adopt-dont-shop/lib.components';

import { renderWithProviders, screen, fireEvent, waitFor } from '../test-utils';

// Mock the analytics service so the page mounts without hitting the network.
// Every metric rejects, so each section falls through to its empty state and
// the MetricCards render their zero defaults.
vi.mock('../services/analyticsService', () => ({
  analyticsService: {
    getAdoptionMetrics: vi.fn(),
    getApplicationAnalytics: vi.fn(),
    getPetPerformance: vi.fn(),
    getStageDistribution: vi.fn(),
    getDonationClicks: vi.fn(),
    exportToCSV: vi.fn(),
    exportToPDF: vi.fn(),
    emailReport: vi.fn(),
  },
}));

// useHasPermission is the gate; replaced inline so each test can grant or revoke it.
const mockedUseHasPermission = vi.fn();
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useHasPermission: (permission: string) => mockedUseHasPermission(permission),
}));

import { analyticsService } from '../services/analyticsService';
import Analytics from './Analytics';

describe('Analytics page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedUseHasPermission.mockReturnValue({ allowed: true, isLoading: false });
    vi.mocked(analyticsService.getAdoptionMetrics).mockRejectedValue(new Error('no data'));
    vi.mocked(analyticsService.getApplicationAnalytics).mockRejectedValue(new Error('no data'));
    vi.mocked(analyticsService.getPetPerformance).mockRejectedValue(new Error('no data'));
    vi.mocked(analyticsService.getStageDistribution).mockRejectedValue(new Error('no data'));
    vi.mocked(analyticsService.getDonationClicks).mockResolvedValue({
      donationLinkSet: false,
      total: 0,
      rescueProfile: 0,
      petPage: 0,
    });
  });

  it('shows the donate link click figure for the selected range when a link is set', async () => {
    vi.mocked(analyticsService.getDonationClicks).mockResolvedValue({
      donationLinkSet: true,
      total: 7,
      rescueProfile: 3,
      petPage: 4,
    });

    renderWithProviders(<Analytics />);

    expect(await screen.findByText('Donate link clicks')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    const [range] = vi.mocked(analyticsService.getDonationClicks).mock.calls[0];
    expect(range.start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('hides the donate link click figure when no link is set', async () => {
    renderWithProviders(<Analytics />);

    await waitFor(() => expect(analyticsService.getDonationClicks).toHaveBeenCalled());
    expect(screen.queryByText('Donate link clicks')).not.toBeInTheDocument();
  });

  // D5: the shared DateRangePicker exposes labelled From/To date fields.
  it('renders the shared from/to date range picker', async () => {
    renderWithProviders(<Analytics />);

    expect(await screen.findByLabelText('From')).toBeInTheDocument();
    expect(screen.getByLabelText('To')).toBeInTheDocument();
  });

  // D5: changing the range drives a refetch through the analytics service.
  it('refetches analytics when the date range changes', async () => {
    renderWithProviders(<Analytics />);

    await waitFor(() => expect(analyticsService.getAdoptionMetrics).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-07-01' } });

    await waitFor(() => expect(analyticsService.getAdoptionMetrics).toHaveBeenCalledTimes(2));
  });

  // D5: preset shortcuts (restored from the old local picker) set the range and
  // drive a refetch.
  it('refetches analytics when a preset shortcut is clicked', async () => {
    renderWithProviders(<Analytics />);

    await waitFor(() => expect(analyticsService.getAdoptionMetrics).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));

    await waitFor(() => expect(analyticsService.getAdoptionMetrics).toHaveBeenCalledTimes(2));
  });

  // D6: every data section uses the shared EmptyState when nothing is available.
  it('shows the shared empty state for each section when no data is available', async () => {
    renderWithProviders(<Analytics />);

    const empties = await screen.findAllByText('No data available');
    expect(empties).toHaveLength(4);
  });

  describe('email report dialog', () => {
    const openDialog = async () => {
      renderWithProviders(<Analytics />);
      const trigger = await screen.findByRole('button', { name: 'Export Report' });
      await waitFor(() => expect(trigger).toBeEnabled());
      fireEvent.click(trigger);
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Email Report' }));
      return screen.findByRole('dialog');
    };

    it('rejects an invalid address without sending', async () => {
      await openDialog();

      fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'a@b' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send Report' }));

      expect(await screen.findByText('Please enter a valid email address')).toBeInTheDocument();
      expect(analyticsService.emailReport).not.toHaveBeenCalled();
    });

    it('sends the report to the entered address and closes the dialog', async () => {
      vi.mocked(analyticsService.emailReport).mockResolvedValue(undefined);
      await openDialog();

      fireEvent.change(screen.getByLabelText(/email address/i), {
        target: { value: 'team@rescue.org' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send Report' }));

      await waitFor(() =>
        expect(analyticsService.emailReport).toHaveBeenCalledWith(
          'full-analytics',
          expect.anything(),
          ['team@rescue.org']
        )
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });
  });

  describe('impact report', () => {
    const stubDownload = () => {
      window.URL.createObjectURL = vi.fn(() => 'blob:impact');
      window.URL.revokeObjectURL = vi.fn();
    };

    it('exports the impact-report preset as a PDF for the chosen date range in one click', async () => {
      stubDownload();
      vi.mocked(analyticsService.exportToPDF).mockResolvedValue(new Blob(['%PDF-']));
      renderWithProviders(<Analytics />);

      fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } });
      fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-03-31' } });
      const button = await screen.findByRole('button', { name: 'Impact report' });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);

      await waitFor(() => expect(analyticsService.exportToPDF).toHaveBeenCalledTimes(1));
      const [reportType, filters] = vi.mocked(analyticsService.exportToPDF).mock.calls[0];
      expect(reportType).toBe('impact-report');
      expect(filters.dateRange?.start.getFullYear()).toBe(2026);
      expect(filters.dateRange?.start.getMonth()).toBe(0);
      expect(filters.dateRange?.end.getMonth()).toBe(2);
      expect(analyticsService.exportToCSV).not.toHaveBeenCalled();
    });

    it('hides the action from users without the analytics permission', async () => {
      mockedUseHasPermission.mockReturnValue({ allowed: false, isLoading: false });
      renderWithProviders(<Analytics />);

      await screen.findByRole('button', { name: 'Export Report' });
      expect(screen.queryByRole('button', { name: 'Impact report' })).not.toBeInTheDocument();
      expect(mockedUseHasPermission).toHaveBeenCalledWith('reports.read.rescue');
    });

    it('tells the user when the report could not be generated', async () => {
      stubDownload();
      vi.mocked(analyticsService.exportToPDF).mockRejectedValue(new Error('boom'));
      const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');
      renderWithProviders(<Analytics />);

      const button = await screen.findByRole('button', { name: 'Impact report' });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);

      await waitFor(() =>
        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringContaining('Failed to generate impact report'),
          expect.anything()
        )
      );
    });
  });
});
