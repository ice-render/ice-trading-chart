import { paramNumber } from './params';
import type { IndicatorDescriptor, IndicatorInput, IndicatorParams, IndicatorSeriesSpec } from './types';
import type { Series } from './math';

/**
 * 轴心点 Pivot Points（默认按「日」）：用**前一个交易日**的最高 / 最低 / 收盘算当日支撑压力位。
 *
 * 日期按类目 key 的日历日部分分组（`x` 的 `YYYY-MM-DD` 前缀，或 `split(' ')[0]`）；
 * 首个交易日前没有参考价 → 全 null。
 */

export type PivotMethod = 'standard' | 'fib';

export interface PivotLevels {
  p: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
}

export function pivotLevels(high: number, low: number, close: number, method: PivotMethod = 'standard'): PivotLevels {
  const p = (high + low + close) / 3;
  const range = high - low;
  if (method === 'fib') {
    return {
      p,
      r1: p + 0.382 * range,
      r2: p + 0.618 * range,
      r3: p + 1.0 * range,
      s1: p - 0.382 * range,
      s2: p - 0.618 * range,
      s3: p - 1.0 * range,
    };
  }
  return {
    p,
    r1: 2 * p - low,
    r2: p + range,
    r3: high + 2 * (p - low),
    s1: 2 * p - high,
    s2: p - range,
    s3: low - 2 * (high - p),
  };
}

function dayKeyOf(x: unknown): string {
  const text = String(x === undefined || x === null ? '' : x);
  if (!text) return '';
  const space = text.indexOf(' ');
  const date = space > 0 ? text.slice(0, space) : text;
  // 2026-12-20 / 26-12-20 / 2026/12/20 都取日期部分
  return date;
}

function periodKey(x: unknown, period: 'day' | 'week' | 'month'): string {
  const day = dayKeyOf(x);
  if (period === 'day') return day;
  if (period === 'month') return day.length >= 7 ? day.slice(0, 7) : day;
  return day;
}

export interface PivotPointResult {
  levels: PivotLevels;
  prevHigh: number;
  prevLow: number;
  prevClose: number;
  periodKey: string;
}

/** 每一根 K 线对应的轴心位（用**前一个周期**的 HLC 算；首个周期为 null）。输入类目需按时间升序。 */
export function pivotPoints(
  input: IndicatorInput,
  options: { method?: PivotMethod; period?: 'day' | 'week' | 'month'; days?: number } = {}
): {
  levels: Record<keyof PivotLevels, Series>;
  periods: Array<PivotPointResult | null>;
} {
  const method = options.method === 'fib' ? 'fib' : 'standard';
  const period = options.period || 'day';
  const every = Math.max(1, Math.floor(options.days || 1));
  const keys = ['p', 'r1', 'r2', 'r3', 's1', 's2', 's3'] as const;
  const levels = {} as Record<keyof PivotLevels, Series>;
  for (const key of keys) levels[key] = new Array(input.count).fill(null);
  const periods: Array<PivotPointResult | null> = new Array(input.count).fill(null);

  type Agg = { key: string; high: number; low: number; close: number; indices: number[] };
  const aggs: Agg[] = [];
  for (let i = 0; i < input.count; i++) {
    const key = periodKey(input.x[i], period);
    const last = aggs[aggs.length - 1];
    if (last && last.key === key) {
      last.high = Math.max(last.high, input.high[i]);
      last.low = Math.min(last.low, input.low[i]);
      last.close = input.close[i];
      last.indices.push(i);
    } else {
      aggs.push({ key, high: input.high[i], low: input.low[i], close: input.close[i], indices: [i] });
    }
  }

  for (let g = 0; g < aggs.length; g++) {
    const agg = aggs[g];
    // 前第 every 个周期的聚合
    const prevStart = g - every;
    if (prevStart < 0) continue;
    const prev = aggs[prevStart];
    if (!(prev.high > 0) || !(prev.low > 0) || !isFinite(prev.close)) continue;
    const computed = pivotLevels(prev.high, prev.low, prev.close, method);
    for (const index of agg.indices) {
      for (const key of keys) levels[key][index] = computed[key];
      periods[index] = {
        levels: computed,
        prevHigh: prev.high,
        prevLow: prev.low,
        prevClose: prev.close,
        periodKey: agg.key,
      };
    }
  }
  return { levels, periods };
}

type PivotKey = keyof PivotLevels;

const PIVOT_COLORS: Record<PivotKey, string> = {
  p: '#f5a524',
  r1: '#22c55e',
  r2: '#16a34a',
  r3: '#15803d',
  s1: '#ef4444',
  s2: '#dc2626',
  s3: '#b91c1c',
};

const PIVOT_LABELS: Record<PivotKey, string> = {
  p: 'P',
  r1: 'R1',
  r2: 'R2',
  r3: 'R3',
  s1: 'S1',
  s2: 'S2',
  s3: 'S3',
};

export const PIVOT_INDICATOR: IndicatorDescriptor = {
  id: 'pivot',
  title: 'Pivot',
  kind: 'overlay',
  params: [
    {
      id: 'method',
      label: '算法',
      type: 'select',
      default: 'standard',
      options: [
        { value: 'standard', label: '标准' },
        { value: 'fib', label: '斐波那契' },
      ],
    },
    { id: 'days', label: '回看周期', type: 'number', default: 1, min: 1, integer: true },
  ],
  compute(input, params: IndicatorParams) {
    const method: PivotMethod = params.method === 'fib' ? 'fib' : 'standard';
    const days = Math.floor(paramNumber(params, 'days', 1));
    const result = pivotPoints(input, { method, days });
    const keys = ['p', 'r1', 'r2', 'r3', 's1', 's2', 's3'] as const;
    const series: IndicatorSeriesSpec[] = keys.map((key) => ({
      key,
      label: PIVOT_LABELS[key],
      data: result.levels[key],
      style: 'line' as const,
      color: PIVOT_COLORS[key],
      lineWidth: 1.1,
      dashed: key !== 'p',
    }));
    return { series };
  },
};
