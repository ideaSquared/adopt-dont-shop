import React, { useState } from 'react';
import { EmptyState, Skeleton } from '@adopt-dont-shop/lib.components';
import { vars } from '@adopt-dont-shop/lib.components/theme';
import * as styles from './ConversionFunnelChart.css';

interface FunnelStage {
  stage: string;
  conversionRate: number;
  applicationsCount: number;
}

interface ConversionFunnelChartProps {
  data: FunnelStage[];
  loading?: boolean;
}

const darken = (color: string): string => `color-mix(in srgb, ${color} 75%, ${vars.gray['900']})`;

const BAR_COLORS = [
  [vars.chart['1'], darken(vars.chart['1'])],
  [vars.chart['2'], darken(vars.chart['2'])],
  [vars.chart['3'], darken(vars.chart['3'])],
  [vars.chart['4'], darken(vars.chart['4'])],
  [vars.chart['5'], darken(vars.chart['5'])],
  [vars.chart['6'], darken(vars.chart['6'])],
];

const getConversionRateColor = (rate: number): string => {
  if (rate >= 80) {
    return vars.colors.success;
  }
  if (rate >= 60) {
    return vars.colors.warning;
  }
  return vars.colors.danger;
};

const ConversionFunnelChart: React.FC<ConversionFunnelChartProps> = ({ data, loading = false }) => {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  if (loading) {
    return (
      <div className={styles.skeletonList}>
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} width="100%" height="48px" />
        ))}
      </div>
    );
  }

  if (!data || data.length === 0) {
    return <EmptyState title="No funnel data available" size="sm" />;
  }

  const totalApplications = data[0]?.applicationsCount || 0;
  const finalAdoptions = data[data.length - 1]?.applicationsCount || 0;
  const overallConversionRate =
    totalApplications > 0 ? ((finalAdoptions / totalApplications) * 100).toFixed(1) : '0.0';

  return (
    <div className={styles.chartContainer}>
      {data.map((stage, index) => {
        const previousCount =
          index > 0 ? data[index - 1].applicationsCount : stage.applicationsCount;
        const dropOff = previousCount - stage.applicationsCount;
        const dropOffPercentage =
          previousCount > 0 ? ((dropOff / previousCount) * 100).toFixed(1) : '0.0';

        const isActive = activeIndex === index;
        const [colorStart, colorEnd] = BAR_COLORS[index % BAR_COLORS.length];
        const radius = vars.border.radius.base;
        const borderRadius = stage.conversionRate === 100 ? radius : `${radius} 0 0 ${radius}`;

        return (
          <div
            key={stage.stage}
            className={styles.funnelStage({ active: isActive })}
            onMouseEnter={() => setActiveIndex(index)}
            onMouseLeave={() => setActiveIndex(null)}
          >
            <div className={styles.stageHeader}>
              <div className={styles.stageName}>{stage.stage}</div>
              <div className={styles.stageStats}>
                <span
                  className={styles.conversionRate}
                  style={{ color: getConversionRateColor(stage.conversionRate) }}
                >
                  {stage.conversionRate.toFixed(1)}%
                </span>
                <span className={styles.applicantCount}>
                  {stage.applicationsCount} applications
                </span>
              </div>
            </div>

            <div className={styles.barContainer}>
              <div
                className={styles.barFill}
                style={{
                  width: `${stage.conversionRate}%`,
                  background: `linear-gradient(135deg, ${colorStart}, ${colorEnd})`,
                  borderRadius,
                  boxShadow: isActive ? vars.shadows.lg : vars.shadows.none,
                  transform: isActive ? 'scaleY(1.05)' : 'scaleY(1)',
                }}
              >
                <div className={styles.barLabel}>{stage.applicationsCount}</div>
              </div>
            </div>

            {index > 0 && dropOff > 0 && (
              <div className={styles.dropOffIndicator}>
                <span className={styles.dropOffIcon}>↓</span>
                <span>
                  {dropOff} dropped ({dropOffPercentage}% loss)
                </span>
              </div>
            )}
          </div>
        );
      })}

      <div className={styles.summary}>
        <div className={styles.summaryItem}>
          <div className={styles.summaryLabel}>Total Applications</div>
          <div className={styles.summaryValue}>{totalApplications}</div>
        </div>
        <div className={styles.summaryItem}>
          <div className={styles.summaryLabel}>Final Adoptions</div>
          <div className={styles.summaryValue}>{finalAdoptions}</div>
        </div>
        <div className={styles.summaryItem}>
          <div className={styles.summaryLabel}>Overall Conversion</div>
          <div className={styles.summaryValue}>{overallConversionRate}%</div>
        </div>
      </div>
    </div>
  );
};

export default ConversionFunnelChart;
