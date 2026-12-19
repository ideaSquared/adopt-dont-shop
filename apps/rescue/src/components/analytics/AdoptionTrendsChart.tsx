import React, { useEffect, useState } from 'react';
import { EmptyState, Skeleton } from '@adopt-dont-shop/lib.components';
import { formatCustomDate } from '@adopt-dont-shop/lib.utils';
import { vars } from '@adopt-dont-shop/lib.components/theme';
import * as styles from './AdoptionTrendsChart.css';

interface DataPoint {
  date: string;
  count: number;
}

interface AdoptionTrendsChartProps {
  data: DataPoint[];
  loading?: boolean;
  height?: number;
}

// Used until the card has been measured (first paint, tests without layout).
const DEFAULT_CHART_WIDTH = 800;
const MIN_CHART_WIDTH = 240;
const MAX_X_LABELS = 7;
const MIN_PX_PER_X_LABEL = 56;

const useElementWidth = (element: HTMLElement | null): number | null => {
  const [width, setWidth] = useState<number | null>(null);

  useEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(entries => {
      const next = entries[0]?.contentRect.width;
      if (next) {
        setWidth(Math.round(next));
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  return width;
};

const AdoptionTrendsChart: React.FC<AdoptionTrendsChartProps> = ({
  data,
  loading = false,
  height = 300,
}) => {
  const [activePoint, setActivePoint] = useState<number | null>(null);
  const [tooltipPosition, setTooltipPosition] = useState<{ x: number; y: number } | null>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const measuredWidth = useElementWidth(container);

  if (loading) {
    return <Skeleton width="100%" height={`${height}px`} />;
  }

  if (!data || data.length === 0) {
    return <EmptyState title="No trend data available" size="sm" />;
  }

  const padding = { top: 20, right: 20, bottom: 40, left: 50 };
  // Draw 1:1 at the card's width so axis labels keep their real size on phones.
  const chartWidth = Math.max(measuredWidth ?? DEFAULT_CHART_WIDTH, MIN_CHART_WIDTH);
  const chartHeight = height;
  const innerWidth = chartWidth - padding.left - padding.right;
  const innerHeight = chartHeight - padding.top - padding.bottom;

  // At least 1, so a stretch with no adoptions still has an axis to draw against.
  const maxValue = Math.max(1, ...data.map(d => d.count));
  const maxYTicks = 5;
  const yStep = Math.ceil(maxValue / maxYTicks);
  // The axis stops at the first tick that covers the data. Always drawing six ticks pushed the
  // top ones above the plot, over the card heading.
  const yTicks = Math.ceil(maxValue / yStep);
  const axisMax = yTicks * yStep;

  // Calculate scales
  const xScale = (index: number) =>
    padding.left + (data.length === 1 ? 0.5 : index / (data.length - 1)) * innerWidth;
  const yScale = (value: number) => padding.top + innerHeight - (value / axisMax) * innerHeight;

  // Generate line path
  const linePath = data
    .map((point, index) => {
      const x = xScale(index);
      const y = yScale(point.count);
      return `${index === 0 ? 'M' : 'L'} ${x} ${y}`;
    })
    .join(' ');

  // Generate area path
  const areaPath = `
    ${linePath}
    L ${xScale(data.length - 1)} ${padding.top + innerHeight}
    L ${xScale(0)} ${padding.top + innerHeight}
    Z
  `;

  const maxXLabels = Math.max(
    2,
    Math.min(MAX_X_LABELS, Math.floor(innerWidth / MIN_PX_PER_X_LABEL))
  );
  const xLabelStep = Math.ceil(data.length / maxXLabels);

  const formatDate = (dateString: string) => formatCustomDate(dateString, 'd MMM');

  const handlePointHover = (index: number, event: React.MouseEvent) => {
    setActivePoint(index);
    const rect = (event.currentTarget as SVGElement).getBoundingClientRect();
    const containerRect = (event.currentTarget as SVGElement)
      .closest('svg')
      ?.getBoundingClientRect();

    if (containerRect) {
      setTooltipPosition({
        x: rect.left - containerRect.left + rect.width / 2,
        y: rect.top - containerRect.top,
      });
    }
  };

  return (
    <div className={styles.chartContainer} ref={setContainer}>
      <div className={styles.chartWrapper}>
        <svg
          className={styles.svgContainer}
          height={chartHeight}
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
        >
          <defs>
            <linearGradient id="areaGradient" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" style={{ stopColor: vars.chart['1'] }} stopOpacity="0.3" />
              <stop offset="100%" style={{ stopColor: vars.chart['1'] }} stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Y-axis grid lines */}
          {Array.from({ length: yTicks + 1 }).map((_, i) => {
            const value = i * yStep;
            const y = yScale(value);
            return (
              <g key={i}>
                <line
                  className={styles.gridLine}
                  x1={padding.left}
                  y1={y}
                  x2={chartWidth - padding.right}
                  y2={y}
                />
                <text className={styles.gridLabel} x={padding.left - 10} y={y + 4} textAnchor="end">
                  {value}
                </text>
              </g>
            );
          })}

          {/* Area */}
          <path className={styles.areaPath} d={areaPath} />

          {/* Line */}
          <path className={styles.linePath} d={linePath} />

          {/* Data points */}
          {data.map((point, index) => (
            <circle
              key={point.date}
              className={styles.dataPoint({ active: activePoint === index })}
              cx={xScale(index)}
              cy={yScale(point.count)}
              r={activePoint === index ? 6 : 4}
              onMouseEnter={e => handlePointHover(index, e)}
              onMouseLeave={() => {
                setActivePoint(null);
                setTooltipPosition(null);
              }}
            />
          ))}

          {/* X-axis labels */}
          {data.map((point, index) => {
            // Show fewer labels on x-axis for readability
            const showLabel = data.length <= maxXLabels || index % xLabelStep === 0;
            if (!showLabel) {
              return null;
            }

            return (
              <text
                key={`label-${point.date}`}
                className={styles.axisLabel}
                x={xScale(index)}
                y={chartHeight - padding.bottom + 25}
                textAnchor="middle"
              >
                {formatDate(point.date)}
              </text>
            );
          })}
        </svg>

        {/* Tooltip */}
        {activePoint !== null && tooltipPosition && (
          <div
            className={styles.tooltipContainer}
            style={{ left: tooltipPosition.x, top: tooltipPosition.y }}
          >
            <div className={styles.tooltipDate}>{formatDate(data[activePoint].date)}</div>
            <div className={styles.tooltipValue}>{data[activePoint].count} adoptions</div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdoptionTrendsChart;
