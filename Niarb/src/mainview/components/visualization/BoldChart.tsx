/**
 * The BOLD time series at the crosshair, drawn as plain SVG.
 *
 * Extracted from `VisualizationPage` so the page is layout only. Values come
 * straight from the parsed volume — nothing is smoothed or rescaled here, so
 * what the curve shows is what the voxel holds.
 */
export function BoldChart({
  timeseries,
  currentTimepoint,
  onTimepointChange,
}: {
  timeseries: Float32Array;
  currentTimepoint: number;
  onTimepointChange: (t: number) => void;
}) {
  if (timeseries.length < 2) return null;

  const width = 600;
  const height = 80;
  const padding = { top: 4, bottom: 4, left: 40, right: 8 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < timeseries.length; i++) {
    if (timeseries[i] < min) min = timeseries[i];
    if (timeseries[i] > max) max = timeseries[i];
  }
  const range = max - min || 1;

  const points: string[] = [];
  for (let i = 0; i < timeseries.length; i++) {
    const x = padding.left + (i / (timeseries.length - 1)) * plotW;
    const y = padding.top + plotH - ((timeseries[i] - min) / range) * plotH;
    points.push(`${x},${y}`);
  }
  const pathD = 'M ' + points.join(' L ');
  const markerX = padding.left + (currentTimepoint / (timeseries.length - 1)) * plotW;

  const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left - padding.left) / plotW;
    const t = Math.round(Math.max(0, Math.min(1, relX)) * (timeseries.length - 1));
    onTimepointChange(t);
  };

  let sum = 0;
  for (let i = 0; i < timeseries.length; i++) sum += timeseries[i];
  const mean = sum / timeseries.length;
  const meanY = padding.top + plotH - ((mean - min) / range) * plotH;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-full cursor-pointer"
      preserveAspectRatio="none"
      onClick={handleClick}
    >
      <rect x={0} y={0} width={width} height={height} fill="#111827" rx={4} />
      <text x={padding.left - 4} y={padding.top + 10} textAnchor="end" fill="#9ca3af" fontSize={9}>
        {max.toFixed(0)}
      </text>
      <text
        x={padding.left - 4}
        y={height - padding.bottom}
        textAnchor="end"
        fill="#9ca3af"
        fontSize={9}
      >
        {min.toFixed(0)}
      </text>
      <path d={pathD} fill="none" stroke="#60a5fa" strokeWidth={1.5} />
      <line
        x1={markerX}
        y1={padding.top}
        x2={markerX}
        y2={height - padding.bottom}
        stroke="#f59e0b"
        strokeWidth={1.5}
        strokeDasharray="3,2"
      />
      <line
        x1={padding.left}
        y1={meanY}
        x2={width - padding.right}
        y2={meanY}
        stroke="#4ade80"
        strokeWidth={0.5}
        strokeDasharray="4,4"
        opacity={0.5}
      />
    </svg>
  );
}
