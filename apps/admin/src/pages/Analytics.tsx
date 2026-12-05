import React, { useState, useMemo } from 'react';
import clsx from 'clsx';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  ErrorState,
  Heading,
  MetricCard,
  PageHeader,
  SearchToolbar,
  Skeleton,
  Stack,
} from '@adopt-dont-shop/lib.components';
import { vars } from '@adopt-dont-shop/lib.components/theme';
import { formatCustomDate } from '@adopt-dont-shop/lib.utils';
import { CircleCheck, Download, Heart, MessageSquare, Users } from 'lucide-react';
import { usePlatformMetrics, useDashboardAnalytics } from '../hooks';
import * as styles from './Analytics.css';
import { LargerScreenNotice } from '@/components/ui';

const PIE_COLORS = [
  vars.chart['1'],
  vars.chart['4'],
  vars.chart['7'],
  vars.chart['5'],
  vars.chart['2'],
];

const timeRangeToDates = (range: string): { startDate: Date; endDate: Date } => {
  const endDate = new Date();
  const startDate = new Date();
  switch (range) {
    case '7days':
      startDate.setDate(endDate.getDate() - 7);
      break;
    case '90days':
      startDate.setDate(endDate.getDate() - 90);
      break;
    case '12months':
      startDate.setFullYear(endDate.getFullYear() - 1);
      break;
    default:
      startDate.setDate(endDate.getDate() - 30);
  }
  return { startDate, endDate };
};

const polarToCartesian = (cx: number, cy: number, r: number, deg: number) => {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
};

const describePieArc = (x: number, y: number, r: number, start: number, end: number) => {
  const s = polarToCartesian(x, y, r, end);
  const e = polarToCartesian(x, y, r, start);
  const large = end - start <= 180 ? '0' : '1';
  return `M ${s.x} ${s.y} A ${r} ${r} 0 ${large} 0 ${e.x} ${e.y} L ${x} ${y} Z`;
};

const Analytics: React.FC = () => {
  const [timeRange, setTimeRange] = useState('30days');

  const dateRange = useMemo(() => timeRangeToDates(timeRange), [timeRange]);

  const { data: metricsData, isLoading: metricsLoading } = usePlatformMetrics();
  const {
    data: analyticsData,
    isLoading: analyticsLoading,
    isError: analyticsError,
  } = useDashboardAnalytics(dateRange);

  const isLoading = metricsLoading || analyticsLoading;

  const adoptionTrends = analyticsData?.adoptions.adoptionTrends ?? [];
  const topRescues = analyticsData?.adoptions.rescuePerformance.slice(0, 5) ?? [];
  const popularPetTypes = analyticsData?.adoptions.popularPetTypes ?? [];

  const maxAdoptionValue = adoptionTrends.length
    ? Math.max(...adoptionTrends.map(d => d.value), 1)
    : 1;

  const totalListings = metricsData?.pets.available ?? 0;
  const totalAdopters = metricsData?.users.total ?? 0;
  const activeRescues = metricsData?.rescues.verified ?? 0;
  const weeklyAdoptions = analyticsData?.adoptions.totalAdoptions ?? 0;

  const petPieSlices = useMemo(() => {
    const total = popularPetTypes.reduce((s, p) => s + p.count, 0) || 1;
    let angle = 0;
    return popularPetTypes.map((p, i) => {
      const pct = p.count / total;
      const slice = {
        type: p.type,
        count: p.count,
        color: PIE_COLORS[i % PIE_COLORS.length],
        percentage: (pct * 100).toFixed(1),
        startAngle: angle,
        endAngle: angle + pct * 360,
      };
      angle += pct * 360;
      return slice;
    });
  }, [popularPetTypes]);

  return (
    <Stack spacing='lg'>
      <LargerScreenNotice />
      <PageHeader
        title='Platform Analytics'
        description='Comprehensive analytics and data insights'
        actions={
          <div className={styles.headerActions}>
            <SearchToolbar
              className={styles.headerFilter}
              filterConfig={[
                {
                  name: 'timeRange',
                  label: 'Time range',
                  type: 'select',
                  options: [
                    { value: '7days', label: 'Last 7 Days' },
                    { value: '30days', label: 'Last 30 Days' },
                    { value: '90days', label: 'Last 90 Days' },
                    { value: '12months', label: 'Last 12 Months' },
                  ],
                },
              ]}
              filters={{ timeRange }}
              onFilterChange={(_name, value) => setTimeRange(String(value))}
            />
            <Button variant='outline' size='md' className={styles.exportButton}>
              <Download size='1em' className={styles.exportIcon} />
              Export Report
            </Button>
          </div>
        }
      />

      {analyticsError && (
        <ErrorState size='sm' title='Failed to load analytics data. Please try again.' />
      )}

      <div className={styles.statsGrid}>
        <MetricCard
          icon={<Users size='1em' />}
          iconColor={vars.chart['2']}
          label='Total Users'
          value={totalAdopters}
          loading={isLoading}
          helperText={
            metricsData ? `${metricsData.users.newThisMonth.toLocaleString()} new this month` : '—'
          }
        />
        <MetricCard
          icon={<Heart size='1em' />}
          iconColor={vars.chart['3']}
          label='Active Rescues'
          value={activeRescues}
          loading={isLoading}
          helperText={metricsData ? `${metricsData.rescues.total} total` : '—'}
        />
        <MetricCard
          icon={<CircleCheck size='1em' />}
          iconColor={vars.chart['4']}
          label='Weekly Adoptions'
          value={weeklyAdoptions}
          loading={isLoading}
          helperText={
            analyticsData
              ? `${(analyticsData.adoptions.adoptionRate ?? 0).toFixed(1)}% adoption rate`
              : '—'
          }
        />
        <MetricCard
          icon={<MessageSquare size='1em' />}
          iconColor={vars.chart['7']}
          label='Active Listings'
          value={totalListings}
          loading={isLoading}
          helperText={metricsData ? `${metricsData.pets.total} total pets` : '—'}
        />
      </div>

      <div className={styles.analyticsGrid}>
        <Card className={styles.chartCard}>
          <CardHeader>
            <Heading level='h3' size='lg'>
              Adoption Trends
            </Heading>
          </CardHeader>
          <CardContent>
            <div className={styles.chartContainer}>
              {isLoading ? (
                <Skeleton height='100%' radius='6px' />
              ) : adoptionTrends.length > 0 ? (
                <div className={styles.barChart}>
                  {adoptionTrends.map(d => (
                    <div
                      key={d.date}
                      className={clsx(styles.bar, styles.barSuccess)}
                      style={{ height: `${Math.max((d.value / maxAdoptionValue) * 100, 2)}%` }}
                    >
                      <div className={styles.barValue}>{d.value}</div>
                      <div className={styles.barLabel}>{formatCustomDate(d.date, 'dd MMM')}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState size='sm' title='No adoption data for this period' />
              )}
            </div>
          </CardContent>
        </Card>

        <Card className={styles.chartCard}>
          <CardHeader>
            <Heading level='h3' size='lg'>
              Applications by Status
            </Heading>
          </CardHeader>
          <CardContent>
            <div className={styles.chartContainer}>
              {isLoading ? (
                <Skeleton height='100%' radius='6px' />
              ) : analyticsData ? (
                (() => {
                  const statusData = Object.entries(analyticsData.applications.statusMetrics).map(
                    ([status, count], i) => ({
                      status,
                      count: count as number,
                      color: [
                        vars.chart['3'],
                        vars.chart['4'],
                        vars.chart['6'],
                        vars.chart['1'],
                        vars.chart['2'],
                      ][i % 5],
                    })
                  );
                  const maxCount = Math.max(...statusData.map(s => s.count), 1);
                  return (
                    <div className={styles.barChart}>
                      {statusData.map(s => (
                        <div
                          key={s.status}
                          className={styles.bar}
                          style={{
                            height: `${Math.max((s.count / maxCount) * 100, 2)}%`,
                            background: s.color,
                          }}
                        >
                          <div className={styles.barValue}>{s.count}</div>
                          <div className={clsx(styles.barLabel, styles.barLabelCapitalize)}>
                            {s.status}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()
              ) : (
                <EmptyState size='sm' title='No application data available' />
              )}
            </div>
          </CardContent>
        </Card>

        <Card className={styles.chartCard}>
          <CardHeader>
            <Heading level='h3' size='lg'>
              Pet Type Distribution
            </Heading>
          </CardHeader>
          <CardContent>
            <div className={styles.pieChartContainer}>
              {isLoading ? (
                <Skeleton width='200px' height='200px' radius='50%' />
              ) : petPieSlices.length > 0 ? (
                <>
                  <svg className={styles.pieChart} viewBox='0 0 200 200'>
                    {petPieSlices.map((slice, i) => (
                      <path
                        key={i}
                        d={describePieArc(100, 100, 80, slice.startAngle, slice.endAngle)}
                        style={{ fill: slice.color }}
                        stroke={vars.background.surface}
                        strokeWidth='2'
                      />
                    ))}
                  </svg>
                  <div className={styles.pieLegend}>
                    {petPieSlices.map(slice => (
                      <div key={slice.type} className={styles.legendItem}>
                        <div className={styles.legendColor} style={{ background: slice.color }} />
                        <div className={styles.legendLabel}>{slice.type}</div>
                        <div className={styles.legendValue}>{slice.percentage}%</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <EmptyState size='sm' title='No pet type data for this period' />
              )}
            </div>
          </CardContent>
        </Card>

        <Card className={styles.chartCard}>
          <CardHeader>
            <Heading level='h3' size='lg'>
              Top Performing Rescues
            </Heading>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className={styles.topItemsList}>
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} height='3rem' radius='6px' />
                ))}
              </div>
            ) : topRescues.length > 0 ? (
              <div className={styles.topItemsList}>
                {topRescues.map((rescue, index) => (
                  <div key={rescue.rescueId} className={styles.topItem}>
                    <div className={styles.topItemRank}>{index + 1}</div>
                    <div className={styles.topItemInfo}>
                      <div className={styles.topItemName}>{rescue.rescueName}</div>
                      <div className={styles.topItemMeta}>
                        {rescue.averageTimeToAdoption > 0
                          ? `avg ${rescue.averageTimeToAdoption.toFixed(1)} days to adopt`
                          : 'adoption data pending'}
                      </div>
                    </div>
                    <div className={styles.topItemValue}>{rescue.adoptions}</div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState size='sm' title='No rescue performance data for this period' />
            )}
          </CardContent>
        </Card>
      </div>
    </Stack>
  );
};

export default Analytics;
