import React from 'react';

interface TelemetrySparklineProps {
  values: number[];
  maxVal: number;
  minVal?: number;
  unit: string;
  strokeColor: string;
  fillId: string;
  height?: number;
}

export const TelemetrySparkline: React.FC<TelemetrySparklineProps> = ({
  values,
  maxVal,
  minVal = 0,
  unit,
  strokeColor,
  fillId,
  height = 88,
}) => {
  const width = 360;
  const padX = 4;
  const padY = 8;
  const safeMax = Math.max(maxVal, minVal + 1);
  const points = values.length > 0 ? values : [0];

  const coords = points.map((v, i) => {
    const x =
      points.length === 1
        ? width - padX
        : padX + (i / (points.length - 1)) * (width - padX * 2);
    const clamped = Math.max(minVal, Math.min(safeMax, v));
    const ratio = (clamped - minVal) / (safeMax - minVal);
    const y = height - padY - ratio * (height - padY * 2);
    return { x, y };
  });

  const linePath = coords
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${height} L ${coords[0].x.toFixed(1)} ${height} Z`
      : '';

  const latest = points[points.length - 1] ?? 0;

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        style={{ height }}
        role="img"
        aria-label={`Telemetry chart showing latest value ${latest}${unit}`}
      >
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <line
          x1={0}
          y1={height * 0.25}
          x2={width}
          y2={height * 0.25}
          stroke="currentColor"
          className="text-slate-200 dark:text-slate-800"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <line
          x1={0}
          y1={height * 0.65}
          x2={width}
          y2={height * 0.65}
          stroke="currentColor"
          className="text-slate-200 dark:text-slate-800"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        {areaPath && <path d={areaPath} fill={`url(#${fillId})`} />}
        {coords.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {coords.length > 0 && (
          <circle
            cx={coords[coords.length - 1].x}
            cy={coords[coords.length - 1].y}
            r="3.5"
            fill={strokeColor}
          />
        )}
      </svg>
      <div className="mt-1 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
        <span>Window: {points.length} samples</span>
        <span>
          Peak: {Math.max(...points).toFixed(1)}
          {unit}
        </span>
      </div>
    </div>
  );
};
