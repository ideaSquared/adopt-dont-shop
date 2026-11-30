import rateLimit from '@fastify/rate-limit';
import { status as grpcStatus } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';
import type { NotificationsClient } from '../grpc-clients/notifications-client.js';
import type { PetsClient } from '../grpc-clients/pets-client.js';
import type { RescueClient } from '../grpc-clients/rescue-client.js';

import { registerAnalyticsMetricsRoutes } from './analytics-metrics.js';

function makePetsClient(): {
  petsClient: PetsClient;
  mocks: Record<string, ReturnType<typeof vi.fn>>;
} {
  const mocks = {
    getAdoptionTrend: vi.fn(),
    getStats: vi.fn(),
    getTopBreedsByAdoptions: vi.fn(),
    getAdoptionImpact: vi.fn(),
  };
  return { petsClient: mocks as unknown as PetsClient, mocks };
}

function makeRescueClient(): {
  rescueClient: RescueClient;
  mocks: Record<string, ReturnType<typeof vi.fn>>;
} {
  const mocks = { countFosterPlacements: vi.fn() };
  return { rescueClient: mocks as unknown as RescueClient, mocks };
}

function makeApplicationsClient(): {
  applicationsClient: ApplicationsClient;
  mocks: Record<string, ReturnType<typeof vi.fn>>;
} {
  const mocks = { getStats: vi.fn() };
  return { applicationsClient: mocks as unknown as ApplicationsClient, mocks };
}

function makeNotificationsClient(): {
  notificationsClient: NotificationsClient;
  mocks: { sendEmail: ReturnType<typeof vi.fn> };
} {
  const mocks = { sendEmail: vi.fn() };
  return { notificationsClient: mocks as unknown as NotificationsClient, mocks };
}

// Mutually-exclusive per-status counts (each application has exactly one
// current status) that sum to `total`.
const APP_STATS_FIXTURE = {
  total: 156,
  draft: 5,
  submitted: 10,
  underReview: 15,
  homeVisitScheduled: 8,
  homeVisitCompleted: 6,
  approved: 4,
  rejected: 12,
  withdrawn: 2,
  adopted: 94,
};

describe('/api/v1/analytics gateway routes', () => {
  let app: FastifyInstance;
  let petsMocks: ReturnType<typeof makePetsClient>['mocks'];
  let applicationsMocks: ReturnType<typeof makeApplicationsClient>['mocks'];
  let notificationsMocks: ReturnType<typeof makeNotificationsClient>['mocks'];
  let rescueMocks: ReturnType<typeof makeRescueClient>['mocks'];

  beforeEach(async () => {
    app = Fastify({ logger: false });
    const { petsClient, mocks: pm } = makePetsClient();
    const { applicationsClient, mocks: am } = makeApplicationsClient();
    const { notificationsClient, mocks: nm } = makeNotificationsClient();
    const { rescueClient, mocks: rm } = makeRescueClient();
    petsMocks = pm;
    rescueMocks = rm;
    pm.getAdoptionImpact.mockResolvedValue({ medianDaysToAdoption: undefined, returns: 0 });
    rm.countFosterPlacements.mockResolvedValue({ count: 0 });
    applicationsMocks = am;
    notificationsMocks = nm;
    await registerAnalyticsMetricsRoutes(app, {
      petsClient,
      applicationsClient,
      notificationsClient,
      rescueClient,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  describe('GET /api/v1/analytics/adoption-metrics', () => {
    it('returns 400 when startDate or endDate is missing', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/analytics/adoption-metrics',
      });
      expect(res.statusCode).toBe(400);
    });

    it('composes totals, success rate and an auto previous-period comparison', async () => {
      petsMocks.getAdoptionTrend
        .mockResolvedValueOnce({
          points: [
            { date: '2026-01-08', count: 3 },
            { date: '2026-01-09', count: 5 },
          ],
        })
        .mockResolvedValueOnce({ points: [{ date: '2026-01-01', count: 4 }] });
      petsMocks.getStats.mockResolvedValue({ averageDaysToAdoption: 14 });
      applicationsMocks.getStats
        .mockResolvedValueOnce({ ...APP_STATS_FIXTURE, total: 100, adopted: 50 })
        .mockResolvedValueOnce({ ...APP_STATS_FIXTURE, total: 80, adopted: 20 });

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/analytics/adoption-metrics?startDate=2026-01-08T00:00:00.000Z&endDate=2026-01-15T00:00:00.000Z',
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.data.totalAdoptions).toBe(8);
      expect(body.data.successRate).toBe(50);
      expect(body.data.averageTimeToAdoption).toBe(14);
      expect(body.data.adoptionTrends).toEqual([
        { date: '2026-01-08', count: 3 },
        { date: '2026-01-09', count: 5 },
      ]);
      expect(body.data.comparisonPeriod.totalAdoptions).toBe(4);
      expect(body.data.comparisonPeriod.successRate).toBe(25);
      expect(body.data.comparisonPeriod.percentageChange).toBe(100);

      // Previous period is the equal-length window immediately preceding startDate.
      const priorCall = petsMocks.getAdoptionTrend.mock.calls[1][0];
      expect(priorCall.startDate).toBe('2026-01-01T00:00:00.000Z');
      expect(priorCall.endDate).toBe('2026-01-08T00:00:00.000Z');
    });

    it('maps an upstream error to its HTTP status', async () => {
      petsMocks.getAdoptionTrend.mockRejectedValue({ code: grpcStatus.PERMISSION_DENIED });
      petsMocks.getStats.mockResolvedValue({ averageDaysToAdoption: 0 });
      applicationsMocks.getStats.mockResolvedValue(APP_STATS_FIXTURE);

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/analytics/adoption-metrics?startDate=2026-01-01T00:00:00.000Z&endDate=2026-01-08T00:00:00.000Z',
      });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('GET /api/v1/analytics/application-analytics', () => {
    it('returns 400 when startDate or endDate is missing', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/analytics/application-analytics',
      });
      expect(res.statusCode).toBe(400);
    });

    it('reshapes status counts into a forward-progression funnel', async () => {
      applicationsMocks.getStats.mockResolvedValue(APP_STATS_FIXTURE);

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/analytics/application-analytics?startDate=2026-01-01T00:00:00.000Z&endDate=2026-01-31T00:00:00.000Z',
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.data.totalApplications).toBe(156);
      // Cumulative forward-progression counts (submitted-or-later statuses):
      // Submitted=137, Under Review=127, Home Visit Scheduled=112,
      // Home Visit Completed=104, Approved=98, Adopted=94.
      expect(body.data.conversionRateByStage).toEqual([
        { stage: 'Submitted', conversionRate: 100, applicationsCount: 137 },
        {
          stage: 'Under Review',
          conversionRate: (127 / 137) * 100,
          applicationsCount: 127,
        },
        {
          stage: 'Home Visit Scheduled',
          conversionRate: (112 / 137) * 100,
          applicationsCount: 112,
        },
        {
          stage: 'Home Visit Completed',
          conversionRate: (104 / 137) * 100,
          applicationsCount: 104,
        },
        { stage: 'Approved', conversionRate: (98 / 137) * 100, applicationsCount: 98 },
        { stage: 'Adopted', conversionRate: (94 / 137) * 100, applicationsCount: 94 },
      ]);

      const call = applicationsMocks.getStats.mock.calls[0][0];
      expect(call.createdAfter).toBe('2026-01-01T00:00:00.000Z');
      expect(call.createdBefore).toBe('2026-01-31T00:00:00.000Z');
    });
  });

  describe('GET /api/v1/analytics/application-analytics outcomes', () => {
    it('splits the period applications into outcomes that sum to the total', async () => {
      applicationsMocks.getStats.mockResolvedValue(APP_STATS_FIXTURE);

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/analytics/application-analytics?startDate=2026-01-01T00:00:00.000Z&endDate=2026-01-31T00:00:00.000Z',
      });

      const { outcomes, totalApplications } = res.json().data;
      expect(outcomes).toEqual({
        draft: 5,
        inProgress: 39,
        approved: 4,
        adopted: 94,
        rejected: 12,
        withdrawn: 2,
      });
      expect(Object.values<number>(outcomes).reduce((a, b) => a + b, 0)).toBe(totalApplications);
    });
  });

  describe('GET /api/v1/analytics/pet-performance', () => {
    it('returns 400 when startDate or endDate is missing', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/v1/analytics/pet-performance' });
      expect(res.statusCode).toBe(400);
    });

    it('maps getTopBreedsByAdoptions onto mostPopularBreeds', async () => {
      petsMocks.getTopBreedsByAdoptions.mockResolvedValue({
        breeds: [
          { breed: 'Labrador', count: 24, averageAdoptionDays: 13 },
          { breed: 'Siamese', count: 12, averageAdoptionDays: 14 },
        ],
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/analytics/pet-performance?startDate=2026-01-01T00:00:00.000Z&endDate=2026-01-31T00:00:00.000Z',
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.data.mostPopularBreeds).toEqual([
        { breed: 'Labrador', count: 24, averageAdoptionTime: 13 },
        { breed: 'Siamese', count: 12, averageAdoptionTime: 14 },
      ]);
      const call = petsMocks.getTopBreedsByAdoptions.mock.calls[0][0];
      expect(call.limit).toBe(5);
    });
  });

  describe('GET /api/v1/analytics/stage-distribution', () => {
    it('reshapes the current status snapshot into stage + percentage + color', async () => {
      applicationsMocks.getStats.mockResolvedValue(APP_STATS_FIXTURE);

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/analytics/stage-distribution',
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.data).toEqual([
        {
          stage: 'Submitted',
          count: 10,
          percentage: (10 / 156) * 100,
          color: '#3B82F6',
        },
        {
          stage: 'Under Review',
          count: 15,
          percentage: (15 / 156) * 100,
          color: '#8B5CF6',
        },
        {
          stage: 'Home Visit Scheduled',
          count: 8,
          percentage: (8 / 156) * 100,
          color: '#10B981',
        },
        {
          stage: 'Home Visit Completed',
          count: 6,
          percentage: (6 / 156) * 100,
          color: '#F59E0B',
        },
        { stage: 'Approved', count: 4, percentage: (4 / 156) * 100, color: '#06B6D4' },
        { stage: 'Adopted', count: 94, percentage: (94 / 156) * 100, color: '#EF4444' },
      ]);
      expect(applicationsMocks.getStats.mock.calls[0][0]).toEqual({});
    });
  });

  describe('POST /api/v1/analytics/export/csv', () => {
    const validPayload = {
      reportType: 'full-analytics',
      filters: {
        dateRange: { start: '2026-01-08T00:00:00.000Z', end: '2026-01-15T00:00:00.000Z' },
      },
    };

    it('returns 400 when the date range is missing', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/export/csv',
        payload: { reportType: 'full-analytics', filters: {} },
      });
      expect(res.statusCode).toBe(400);
    });

    it('composes the four reads into a CSV download with the dashboard figures', async () => {
      petsMocks.getAdoptionTrend
        .mockResolvedValueOnce({
          points: [
            { date: '2026-01-08', count: 3 },
            { date: '2026-01-09', count: 5 },
          ],
        })
        .mockResolvedValueOnce({ points: [{ date: '2026-01-01', count: 4 }] });
      petsMocks.getStats.mockResolvedValue({ averageDaysToAdoption: 14 });
      petsMocks.getTopBreedsByAdoptions.mockResolvedValue({
        breeds: [
          { breed: 'Labrador', count: 24, averageAdoptionDays: 13 },
          { breed: 'Siamese', count: 12, averageAdoptionDays: 14 },
        ],
      });
      applicationsMocks.getStats
        .mockResolvedValueOnce(APP_STATS_FIXTURE) // current range → success rate + funnel
        .mockResolvedValueOnce({ ...APP_STATS_FIXTURE, total: 80, adopted: 20 }) // prior range
        .mockResolvedValueOnce(APP_STATS_FIXTURE); // snapshot → stage distribution

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/export/csv',
        payload: validPayload,
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.headers['content-disposition']).toContain(
        'attachment; filename="analytics-2026-01-08-to-2026-01-15.csv"'
      );

      const csv = res.body;
      // Adoption section: 3 + 5 = 8 total; rate(94,156) = 60.26; avg days 14.
      expect(csv).toContain('Total Adoptions,8');
      expect(csv).toContain('Success Rate (%),60.26');
      expect(csv).toContain('Average Time to Adoption (days),14');
      // Adoption trend rows.
      expect(csv).toContain('2026-01-08,3');
      expect(csv).toContain('2026-01-09,5');
      // Funnel: Submitted anchors at 137 (100%), Adopted at 94 ((94/137)*100 = 68.61).
      expect(csv).toContain('Submitted,137,100');
      expect(csv).toContain('Adopted,94,68.61');
      // Breeds passed straight through.
      expect(csv).toContain('Labrador,24,13');
      expect(csv).toContain('Siamese,12,14');
      // Stage distribution (current snapshot): Adopted 94 of 156 = 60.26%.
      expect(csv).toContain('Stage Distribution (current)');
      expect(csv).toContain('Adopted,94,60.26');
    });

    it('maps an upstream error to its HTTP status', async () => {
      petsMocks.getAdoptionTrend.mockRejectedValue({ code: grpcStatus.PERMISSION_DENIED });
      petsMocks.getStats.mockResolvedValue({ averageDaysToAdoption: 0 });
      petsMocks.getTopBreedsByAdoptions.mockResolvedValue({ breeds: [] });
      applicationsMocks.getStats.mockResolvedValue(APP_STATS_FIXTURE);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/export/csv',
        payload: validPayload,
      });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('POST /api/v1/analytics/export/pdf', () => {
    const validPayload = {
      reportType: 'full-analytics',
      filters: {
        dateRange: { start: '2026-01-08T00:00:00.000Z', end: '2026-01-15T00:00:00.000Z' },
      },
    };

    const primeReads = (): void => {
      petsMocks.getAdoptionTrend
        .mockResolvedValueOnce({ points: [{ date: '2026-01-08', count: 3 }] })
        .mockResolvedValueOnce({ points: [] });
      petsMocks.getStats.mockResolvedValue({ averageDaysToAdoption: 14 });
      petsMocks.getTopBreedsByAdoptions.mockResolvedValue({
        breeds: [{ breed: 'Labrador', count: 24, averageAdoptionDays: 13 }],
      });
      applicationsMocks.getStats.mockResolvedValue(APP_STATS_FIXTURE);
    };

    it('returns 400 when the date range is missing', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/export/pdf',
        payload: { filters: {} },
      });
      expect(res.statusCode).toBe(400);
    });

    it('renders a real PDF document from the composed figures', async () => {
      primeReads();
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/export/pdf',
        payload: validPayload,
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toContain(
        'attachment; filename="analytics-2026-01-08-to-2026-01-15.pdf"'
      );
      // A real PDF payload begins with the %PDF- signature and is non-trivial.
      expect(res.rawPayload.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(res.rawPayload.length).toBeGreaterThan(500);
    });

    describe('impact-report preset', () => {
      const impactPayload = { ...validPayload, reportType: 'impact-report' };
      const pdfText = (raw: Buffer): string => raw.toString('latin1');

      it('renders the trustee impact figures from the same reads the analytics page uses', async () => {
        primeReads();
        const analyticsRes = await app.inject({
          method: 'GET',
          url: '/api/v1/analytics/application-analytics?startDate=2026-01-08T00:00:00.000Z&endDate=2026-01-15T00:00:00.000Z',
        });
        const { totalApplications, outcomes } = analyticsRes.json().data;

        primeReads();
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/analytics/export/pdf',
          payload: impactPayload,
        });

        expect(res.statusCode).toBe(200);
        expect(res.headers['content-disposition']).toContain(
          'attachment; filename="impact-report-2026-01-08-to-2026-01-15.pdf"'
        );
        expect(res.rawPayload.subarray(0, 5).toString('latin1')).toBe('%PDF-');
        const text = pdfText(res.rawPayload);
        expect(text).toContain('Impact Report');
        expect(text).toContain('Animals rehomed');
        expect(text).toContain('Applications received');
        expect(text).toContain(`${totalApplications}`);
        expect(text).toContain('Adopted');
        expect(text).toContain(`${outcomes.adopted}`);
        expect(text).toContain('Rejected');
        expect(text).toContain(`${outcomes.rejected}`);
      });

      it('shows the adoption total reported by the adoption-metrics trend', async () => {
        petsMocks.getAdoptionTrend
          .mockResolvedValueOnce({
            points: [
              { date: '2026-01-08', count: 3 },
              { date: '2026-01-09', count: 4 },
            ],
          })
          .mockResolvedValueOnce({ points: [] });
        petsMocks.getStats.mockResolvedValue({ averageDaysToAdoption: 14 });
        petsMocks.getTopBreedsByAdoptions.mockResolvedValue({ breeds: [] });
        applicationsMocks.getStats.mockResolvedValue(APP_STATS_FIXTURE);

        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/analytics/export/pdf',
          payload: impactPayload,
        });

        expect(pdfText(res.rawPayload)).toMatch(/\(Animals rehomed\)[\s\S]*\(7\)/);
      });

      it('renders median time to adoption, returns and foster placements for the report range', async () => {
        primeReads();
        petsMocks.getAdoptionImpact.mockResolvedValue({ medianDaysToAdoption: 12.5, returns: 3 });
        rescueMocks.countFosterPlacements.mockResolvedValue({ count: 9 });

        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/analytics/export/pdf',
          payload: impactPayload,
        });

        expect(res.statusCode).toBe(200);
        const text = pdfText(res.rawPayload);
        expect(text).toMatch(/\(Median time to adoption\)[\s\S]*\(12\.5 days\)/);
        expect(text).toMatch(/\(Returns\)[\s\S]*\(3\)/);
        expect(text).toMatch(/\(Foster placements started\)[\s\S]*\(9\)/);
        expect(petsMocks.getAdoptionImpact).toHaveBeenCalledWith(
          { startDate: '2026-01-08T00:00:00.000Z', endDate: '2026-01-15T00:00:00.000Z' },
          expect.anything()
        );
        expect(rescueMocks.countFosterPlacements).toHaveBeenCalledWith(
          { startDate: '2026-01-08T00:00:00.000Z', endDate: '2026-01-15T00:00:00.000Z' },
          expect.anything()
        );
      });

      it('says there were no adoptions rather than showing a zero median', async () => {
        primeReads();
        petsMocks.getAdoptionImpact.mockResolvedValue({
          medianDaysToAdoption: undefined,
          returns: 0,
        });

        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/analytics/export/pdf',
          payload: impactPayload,
        });

        const text = pdfText(res.rawPayload);
        expect(text).toMatch(/\(Median time to adoption\)[\s\S]*\(No adoptions in this period\)/);
        expect(text).not.toContain('(0 days)');
      });

      it('maps an upstream foster read failure to its HTTP status', async () => {
        primeReads();
        rescueMocks.countFosterPlacements.mockRejectedValue({ code: grpcStatus.PERMISSION_DENIED });

        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/analytics/export/pdf',
          payload: impactPayload,
        });

        expect(res.statusCode).toBe(403);
      });

      it('does not fetch the impact-only figures for the full analytics PDF', async () => {
        primeReads();
        await app.inject({
          method: 'POST',
          url: '/api/v1/analytics/export/pdf',
          payload: validPayload,
        });
        expect(petsMocks.getAdoptionImpact).not.toHaveBeenCalled();
        expect(rescueMocks.countFosterPlacements).not.toHaveBeenCalled();
      });

      it('does not render the full analytics sections', async () => {
        primeReads();
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/analytics/export/pdf',
          payload: impactPayload,
        });
        expect(pdfText(res.rawPayload)).not.toContain('Most Popular Breeds');
      });

      it('returns 400 when the date range is missing', async () => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/analytics/export/pdf',
          payload: { reportType: 'impact-report', filters: {} },
        });
        expect(res.statusCode).toBe(400);
      });
    });

    it('maps an upstream error to its HTTP status', async () => {
      petsMocks.getAdoptionTrend.mockRejectedValue({ code: grpcStatus.PERMISSION_DENIED });
      petsMocks.getStats.mockResolvedValue({ averageDaysToAdoption: 0 });
      petsMocks.getTopBreedsByAdoptions.mockResolvedValue({ breeds: [] });
      applicationsMocks.getStats.mockResolvedValue(APP_STATS_FIXTURE);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/export/pdf',
        payload: validPayload,
      });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('POST /api/v1/analytics/email-report', () => {
    const base = {
      reportType: 'full-analytics',
      filters: {
        dateRange: { start: '2026-01-08T00:00:00.000Z', end: '2026-01-15T00:00:00.000Z' },
      },
    };

    const primeReads = (): void => {
      petsMocks.getAdoptionTrend
        .mockResolvedValueOnce({ points: [{ date: '2026-01-08', count: 3 }] })
        .mockResolvedValueOnce({ points: [] });
      petsMocks.getStats.mockResolvedValue({ averageDaysToAdoption: 14 });
      petsMocks.getTopBreedsByAdoptions.mockResolvedValue({
        breeds: [{ breed: 'Labrador', count: 24, averageAdoptionDays: 13 }],
      });
      applicationsMocks.getStats.mockResolvedValue(APP_STATS_FIXTURE);
    };

    it('returns 400 when the date range is missing', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/email-report',
        payload: { recipients: ['a@rescue.org'], filters: {} },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 400 when no recipients are given', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/email-report',
        payload: { ...base, recipients: [] },
      });
      expect(res.statusCode).toBe(400);
    });

    it('emails the composed HTML report to each recipient', async () => {
      primeReads();
      notificationsMocks.sendEmail.mockResolvedValue({});
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/email-report',
        payload: { ...base, recipients: ['a@rescue.org', 'b@rescue.org'] },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ success: true, sent: 2 });
      expect(notificationsMocks.sendEmail).toHaveBeenCalledTimes(2);
      const firstArg = notificationsMocks.sendEmail.mock.calls[0][0];
      expect(firstArg.toEmail).toBe('a@rescue.org');
      expect(firstArg.subject).toContain('2026-01-08');
      expect(firstArg.htmlContent).toContain('Adoption Metrics');
      expect(firstArg.htmlContent).toContain('Labrador');
    });

    it('de-duplicates recipients case-insensitively, emailing each inbox once', async () => {
      primeReads();
      notificationsMocks.sendEmail.mockResolvedValue({});
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/email-report',
        payload: {
          ...base,
          recipients: ['a@rescue.org', 'A@rescue.org', 'a@rescue.org', 'b@rescue.org'],
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ success: true, sent: 2 });
      expect(notificationsMocks.sendEmail).toHaveBeenCalledTimes(2);
      const toEmails = notificationsMocks.sendEmail.mock.calls.map(call => call[0].toEmail);
      expect(toEmails).toEqual(['a@rescue.org', 'b@rescue.org']);
    });

    it('rejects a request over the recipient cap with 400 and sends no email', async () => {
      primeReads();
      notificationsMocks.sendEmail.mockResolvedValue({});
      const recipients = Array.from({ length: 21 }, (_, i) => `user${i}@rescue.org`);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/email-report',
        payload: { ...base, recipients },
      });
      expect(res.statusCode).toBe(400);
      expect(notificationsMocks.sendEmail).not.toHaveBeenCalled();
    });

    it('maps an upstream error to its HTTP status', async () => {
      petsMocks.getAdoptionTrend.mockRejectedValue({ code: grpcStatus.PERMISSION_DENIED });
      petsMocks.getStats.mockResolvedValue({ averageDaysToAdoption: 0 });
      petsMocks.getTopBreedsByAdoptions.mockResolvedValue({ breeds: [] });
      applicationsMocks.getStats.mockResolvedValue(APP_STATS_FIXTURE);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/analytics/email-report',
        payload: { ...base, recipients: ['a@rescue.org'] },
      });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('POST /api/v1/analytics/email-report — rate limiting', () => {
    let rlApp: FastifyInstance;
    let rlNotificationsMocks: ReturnType<typeof makeNotificationsClient>['mocks'];

    beforeEach(async () => {
      rlApp = Fastify({ logger: false });
      // global: false → only routes carrying config.rateLimit are limited,
      // exercising the route's own per-route override the same way the
      // production server registers it.
      await rlApp.register(rateLimit, { global: false, max: 1000, timeWindow: '1 minute' });
      const { petsClient, mocks: pm } = makePetsClient();
      const { applicationsClient, mocks: am } = makeApplicationsClient();
      const { notificationsClient, mocks: nm } = makeNotificationsClient();
      // Persistent resolves so every allowed call succeeds without exhausting mocks.
      pm.getAdoptionTrend.mockResolvedValue({ points: [] });
      pm.getStats.mockResolvedValue({ averageDaysToAdoption: 0 });
      pm.getTopBreedsByAdoptions.mockResolvedValue({ breeds: [] });
      am.getStats.mockResolvedValue(APP_STATS_FIXTURE);
      nm.sendEmail.mockResolvedValue({});
      rlNotificationsMocks = nm;
      await registerAnalyticsMetricsRoutes(rlApp, {
        petsClient,
        applicationsClient,
        notificationsClient,
      });
    });

    afterEach(async () => {
      await rlApp.close();
    });

    it('rejects requests beyond the per-route cap with 429', async () => {
      const payload = {
        reportType: 'full-analytics',
        filters: {
          dateRange: { start: '2026-01-08T00:00:00.000Z', end: '2026-01-15T00:00:00.000Z' },
        },
        recipients: ['a@rescue.org'],
      };
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) {
        const res = await rlApp.inject({
          method: 'POST',
          url: '/api/v1/analytics/email-report',
          payload,
        });
        statuses.push(res.statusCode);
      }
      expect(statuses[0]).toBe(200);
      expect(statuses.at(-1)).toBe(429);
      // The blocked request never reaches the fan-out.
      expect(rlNotificationsMocks.sendEmail).toHaveBeenCalledTimes(10);
    });
  });
});
