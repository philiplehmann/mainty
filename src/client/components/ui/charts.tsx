import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

/**
 * Charts drawn as SVG, without a charting library. One series per chart in
 * the series color; targets and limits are dashed reference marks in the
 * secondary ink. Every mark shows its values on hover and keyboard focus, and
 * pages show the same numbers in a table.
 */
const colors = {
  series: "#257de0",
  wash: "rgba(37, 125, 224, 0.1)",
  ink: "#191919",
  secondary: "#666666",
  grid: "#e7e7e7",
  axis: "#c2c2c2",
  surface: "#ffffff",
};

/** Width of the element, following resizes. */
function useWidth<T extends HTMLElement>(fallback = 640) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (element.clientWidth) setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Round axis ticks from `min` to `max` (both included in the range). */
function ticks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const raw = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? raw;
  const values: number[] = [];
  const first = Math.floor(min / step) * step;
  // Always reach past the largest value, so no mark sticks out of the plot.
  for (
    let i = 0;
    values.at(-1) === undefined || (values.at(-1) ?? 0) < max;
    i++
  )
    values.push(Math.round((first + i * step) * 1000) / 1000);
  return values;
}

export interface ChartDatum {
  key: string;
  /** Short label under the mark, e.g. "12". */
  label: string;
  value: number;
  /** A target or limit for this mark, drawn as a dashed tick. */
  reference?: number | null;
  /** Lines for the tooltip. */
  details: string[];
}

function Tooltip({
  x,
  y,
  width,
  lines,
}: {
  x: number;
  y: number;
  width: number;
  lines: string[];
}) {
  const boxWidth = 180;
  const left = Math.min(Math.max(0, x - boxWidth / 2), width - boxWidth);
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-[11px] leading-4 text-stone-700 shadow-md"
      style={{
        left,
        top: Math.max(0, y - 8),
        width: boxWidth,
        transform: "translateY(-100%)",
      }}
    >
      {lines.map((line, index) => (
        <div
          // Lines can repeat, e.g. the same note for two people.
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
          key={index}
          className={index === 0 ? "font-semibold text-stone-900" : undefined}
        >
          {line}
        </div>
      ))}
    </div>
  );
}

function Figure({
  label,
  children,
  legend,
  testId,
}: {
  label: string;
  children: ReactNode;
  legend?: ReactNode;
  testId?: string;
}) {
  return (
    <figure className="m-0" aria-label={label} data-testid={testId}>
      {children}
      {legend && (
        <figcaption className="mt-2 flex flex-wrap gap-4 text-[11px] text-stone-500">
          {legend}
        </figcaption>
      )}
    </figure>
  );
}

/** Legend key for the series color or a dashed reference. */
export function ChartKey({
  kind,
  children,
}: {
  kind: "series" | "reference" | "line";
  children: ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="16" height="10" aria-hidden="true">
        {kind === "series" ? (
          <rect
            x="3"
            y="0"
            width="10"
            height="10"
            rx="2"
            fill={colors.series}
          />
        ) : (
          <line
            x1="0"
            x2="16"
            y1="5"
            y2="5"
            stroke={kind === "line" ? colors.series : colors.secondary}
            strokeWidth={kind === "line" ? 2 : 1.5}
            strokeDasharray={kind === "reference" ? "4 3" : undefined}
          />
        )}
      </svg>
      {children}
    </span>
  );
}

const PAD = { top: 12, right: 8, bottom: 22, left: 40 };

/**
 * Columns from a zero baseline, e.g. hours per day, with an optional dashed
 * reference per column, e.g. that day's target.
 */
export function ColumnChart({
  label,
  data,
  formatValue,
  formatTick = formatValue,
  height = 200,
  legend,
  testId,
}: {
  label: string;
  data: ChartDatum[];
  formatValue: (value: number) => string;
  formatTick?: (value: number) => string;
  height?: number;
  legend?: ReactNode;
  testId?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const plotWidth = Math.max(60, width - PAD.left - PAD.right);
  const plotHeight = height - PAD.top - PAD.bottom;
  const max = Math.max(
    1,
    ...data.map((datum) => Math.max(datum.value, datum.reference ?? 0)),
  );
  const axis = ticks(0, max);
  const top = axis.at(-1) ?? max;
  const y = (value: number) =>
    PAD.top + plotHeight - (value / top) * plotHeight;
  const slot = plotWidth / Math.max(1, data.length);
  const barWidth = Math.max(2, Math.min(24, slot - 4));
  const every = Math.ceil(
    data.length / Math.max(1, Math.floor(plotWidth / 28)),
  );
  const activeDatum = active === null ? undefined : data[active];
  return (
    <Figure label={label} legend={legend} testId={testId}>
      <div ref={ref} className="relative" onMouseLeave={() => setActive(null)}>
        <svg width={width} height={height} aria-label={label}>
          {axis.map((tick) => (
            <g key={tick}>
              <line
                x1={PAD.left}
                x2={PAD.left + plotWidth}
                y1={y(tick)}
                y2={y(tick)}
                stroke={tick === 0 ? colors.axis : colors.grid}
                strokeWidth="1"
              />
              <text
                x={PAD.left - 6}
                y={y(tick) + 3.5}
                textAnchor="end"
                fontSize="10"
                fill={colors.secondary}
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {formatTick(tick)}
              </text>
            </g>
          ))}
          {data.map((datum, index) => {
            const center = PAD.left + slot * index + slot / 2;
            const barTop = y(datum.value);
            const barHeight = PAD.top + plotHeight - barTop;
            const radius = Math.min(4, barWidth / 2, barHeight);
            const left = center - barWidth / 2;
            return (
              // biome-ignore lint/a11y/useSemanticElements: an SVG mark has no button element
              <g
                key={datum.key}
                role="button"
                tabIndex={0}
                aria-label={datum.details.join(", ")}
                data-testid={testId && `${testId}-${datum.key}`}
                onMouseEnter={() => setActive(index)}
                onFocus={() => setActive(index)}
                onBlur={() => setActive(null)}
                style={{ outline: "none" }}
              >
                {/* The hit target is the whole slot. */}
                <rect
                  x={center - slot / 2}
                  y={PAD.top}
                  width={slot}
                  height={plotHeight}
                  fill={active === index ? "rgba(0,0,0,0.04)" : "transparent"}
                />
                {barHeight > 0 && (
                  <path
                    d={`M${left},${PAD.top + plotHeight} V${barTop + radius} Q${left},${barTop} ${left + radius},${barTop} H${left + barWidth - radius} Q${left + barWidth},${barTop} ${left + barWidth},${barTop + radius} V${PAD.top + plotHeight} Z`}
                    fill={colors.series}
                  />
                )}
                {datum.reference ? (
                  <line
                    x1={center - slot / 2 + 1}
                    x2={center + slot / 2 - 1}
                    y1={y(datum.reference)}
                    y2={y(datum.reference)}
                    stroke={colors.secondary}
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                  />
                ) : null}
                {index % every === 0 && (
                  <text
                    x={center}
                    y={height - 6}
                    textAnchor="middle"
                    fontSize="10"
                    fill={colors.secondary}
                  >
                    {datum.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {activeDatum && active !== null && (
          <Tooltip
            x={PAD.left + slot * active + slot / 2}
            y={y(Math.max(activeDatum.value, activeDatum.reference ?? 0))}
            width={width}
            lines={activeDatum.details}
          />
        )}
      </div>
    </Figure>
  );
}

/**
 * A line over time with a zero baseline, e.g. a running overtime balance.
 * Hovering anywhere shows the nearest point with a crosshair.
 */
export function LineChart({
  label,
  data,
  formatTick,
  height = 200,
  legend,
  testId,
}: {
  label: string;
  data: ChartDatum[];
  formatTick: (value: number) => string;
  height?: number;
  legend?: ReactNode;
  testId?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const plotWidth = Math.max(60, width - PAD.left - PAD.right);
  const plotHeight = height - PAD.top - PAD.bottom;
  const values = data.map((datum) => datum.value);
  const axis = ticks(Math.min(0, ...values), Math.max(0, ...values, 1));
  const low = axis[0] ?? 0;
  const high = axis.at(-1) ?? 1;
  const y = (value: number) =>
    PAD.top + plotHeight - ((value - low) / (high - low || 1)) * plotHeight;
  const x = (index: number) =>
    PAD.left +
    (data.length > 1 ? (index / (data.length - 1)) * plotWidth : plotWidth / 2);
  const path = data
    .map((datum, index) => `${index ? "L" : "M"}${x(index)},${y(datum.value)}`)
    .join(" ");
  const area = data.length
    ? `${path} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z`
    : "";
  const every = Math.ceil(
    data.length / Math.max(1, Math.floor(plotWidth / 48)),
  );
  const last = data.length - 1;
  const shown = active;
  const activeDatum = shown === null ? undefined : data[shown];
  // Keyboard focus shows the last point; arrows move along the line.
  const [focused, setFocused] = useState(false);

  return (
    <Figure label={label} legend={legend} testId={testId}>
      <div
        ref={ref}
        className="relative rounded focus-visible:outline-2 focus-visible:outline-stone-400"
        role="slider"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={shown ?? last}
        aria-valuetext={data[shown ?? last]?.details.join(", ")}
        tabIndex={0}
        onMouseLeave={() => !focused && setActive(null)}
        onFocus={() => {
          setFocused(true);
          setActive(last);
        }}
        onBlur={() => {
          setFocused(false);
          setActive(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft")
            setActive((index) => Math.max(0, (index ?? last) - 1));
          if (event.key === "ArrowRight")
            setActive((index) => Math.min(last, (index ?? last) + 1));
        }}
        onMouseMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const position = event.clientX - box.left - PAD.left;
          const index = Math.round(
            (position / plotWidth) * Math.max(0, data.length - 1),
          );
          setActive(Math.min(last, Math.max(0, index)));
        }}
      >
        <svg width={width} height={height} aria-hidden="true">
          {axis.map((tick) => (
            <g key={tick}>
              <line
                x1={PAD.left}
                x2={PAD.left + plotWidth}
                y1={y(tick)}
                y2={y(tick)}
                stroke={tick === 0 ? colors.axis : colors.grid}
                strokeWidth="1"
              />
              <text
                x={PAD.left - 6}
                y={y(tick) + 3.5}
                textAnchor="end"
                fontSize="10"
                fill={colors.secondary}
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {formatTick(tick)}
              </text>
            </g>
          ))}
          {data.map((datum, index) =>
            index % every === 0 ? (
              <text
                key={datum.key}
                x={x(index)}
                y={height - 6}
                textAnchor="middle"
                fontSize="10"
                fill={colors.secondary}
              >
                {datum.label}
              </text>
            ) : null,
          )}
          {area && <path d={area} fill={colors.wash} />}
          {path && (
            <path
              d={path}
              fill="none"
              stroke={colors.series}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}
          {shown !== null && activeDatum && (
            <line
              x1={x(shown)}
              x2={x(shown)}
              y1={PAD.top}
              y2={PAD.top + plotHeight}
              stroke={colors.axis}
              strokeWidth="1"
            />
          )}
          {data.length > 0 && (
            <circle
              cx={x(shown ?? last)}
              cy={y(data[shown ?? last]?.value ?? 0)}
              r="4"
              fill={colors.series}
              stroke={colors.surface}
              strokeWidth="2"
            />
          )}
        </svg>
        {activeDatum && shown !== null && (
          <Tooltip
            x={x(shown)}
            y={y(activeDatum.value)}
            width={width}
            lines={activeDatum.details}
          />
        )}
      </div>
    </Figure>
  );
}

/**
 * Horizontal bars with their names and values, e.g. hours per project or
 * person, with an optional dashed reference per bar.
 */
export function BarList({
  label,
  data,
  formatValue,
  legend,
  testId,
}: {
  label: string;
  data: (Omit<ChartDatum, "label"> & { name: string })[];
  formatValue: (value: number) => string;
  legend?: ReactNode;
  testId?: string;
}) {
  const max = Math.max(
    1,
    ...data.map((datum) => Math.max(datum.value, datum.reference ?? 0)),
  );
  return (
    <Figure label={label} legend={legend} testId={testId}>
      <ul className="m-0 grid gap-2.5 p-0">
        {data.map((datum) => (
          <li
            key={datum.key}
            className="grid list-none grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-xs"
            title={datum.details.join("\n")}
            data-testid={testId && `${testId}-${datum.key}`}
          >
            <span className="truncate text-stone-700">{datum.name}</span>
            <span className="relative h-3">
              <span
                className="absolute inset-y-0 left-0"
                style={{
                  width: `${(Math.max(0, datum.value) / max) * 100}%`,
                  maxWidth: "100%",
                  background: colors.series,
                  borderRadius: "0 4px 4px 0",
                }}
              />
              {datum.reference ? (
                <span
                  aria-hidden="true"
                  className="absolute -inset-y-1 border-l-[1.5px] border-dashed"
                  style={{
                    left: `${(datum.reference / max) * 100}%`,
                    borderColor: colors.secondary,
                  }}
                />
              ) : null}
            </span>
            <span className="font-mono tabular-nums text-stone-800">
              {formatValue(datum.value)}
            </span>
          </li>
        ))}
      </ul>
    </Figure>
  );
}
