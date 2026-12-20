import { rsi, sma } from './math';
import type { Series } from './math';
import { paramNumber } from './params';
import { rollingHighest, rollingLowest } from './calc';
import type { IndicatorDescriptor, IndicatorInput } from './types';

/**
 * 动量 / 振荡类指标：KDJ、Stochastic RSI、CCI、ADX/DMI、Williams %R、ROC。
 */

/** 对带 null 的数列做 SMA（预热期保持 null，不把 null 当 0）。 */
function smoothNullable(values: Series, period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  const valid: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v !== null && isFinite(v)) {
      valid.push(v);
      index.push(i);
    }
  }
  const smoothed = sma(valid, period);
  for (let i = 0; i < smoothed.length; i++) out[index[i]] = smoothed[i];
  return out;
}

export interface KdjResult {
  k: Series;
  d: Series;
  j: Series;
}

/** KDJ（默认 9,3,3）：RSV 的递归平滑，K/D 初值 50。 */
export function kdj(input: IndicatorInput, period = 9, kSmooth = 3, dSmooth = 3): KdjResult {
  const n = input.count;
  const k: Series = new Array(n).fill(null);
  const d: Series = new Array(n).fill(null);
  const j: Series = new Array(n).fill(null);
  const hh = rollingHighest(input.high, period);
  const ll = rollingLowest(input.low, period);
  const ks = Math.max(1, kSmooth);
  const ds = Math.max(1, dSmooth);
  let prevK = 50;
  let prevD = 50;
  for (let i = 0; i < n; i++) {
    if (hh[i] === null || ll[i] === null) continue;
    const range = (hh[i] as number) - (ll[i] as number);
    const rsv = range === 0 ? 50 : ((input.close[i] - (ll[i] as number)) / range) * 100;
    const nextK = ((ks - 1) * prevK + rsv) / ks;
    const nextD = ((ds - 1) * prevD + nextK) / ds;
    const nextJ = 3 * nextK - 2 * nextD;
    k[i] = nextK;
    d[i] = nextD;
    j[i] = nextJ;
    prevK = nextK;
    prevD = nextD;
  }
  return { k, d, j };
}

/** Stochastic RSI：RSI 在最近 N 根里的相对位置，再平滑出 K / D。 */
export function stochRsi(
  close: number[],
  rsiPeriod = 14,
  stochPeriod = 14,
  kSmooth = 3,
  dSmooth = 3
): { k: Series; d: Series } {
  const rsiValues = rsi(close, rsiPeriod);
  const n = close.length;
  const stoch: Series = new Array(n).fill(null);
  for (let i = rsiPeriod + stochPeriod - 1; i < n; i++) {
    const current = rsiValues[i];
    if (current === null) continue;
    let low = Infinity;
    let high = -Infinity;
    let ok = true;
    for (let j = i - stochPeriod + 1; j <= i; j++) {
      const value = rsiValues[j];
      if (value === null) {
        ok = false;
        break;
      }
      if (value < low) low = value;
      if (value > high) high = value;
    }
    if (!ok) continue;
    stoch[i] = high === low ? 0 : Math.min(100, Math.max(0, (((current as number) - low) / (high - low)) * 100));
  }
  const clamp = (value: number | null) => (value === null ? null : Math.min(100, Math.max(0, value)));
  const k = smoothNullable(stoch, Math.max(1, kSmooth)).map(clamp);
  const d = smoothNullable(k, Math.max(1, dSmooth)).map(clamp);
  return { k, d };
}

/** 顺势指标 CCI（默认 20）：(TP − SMA(TP)) / (0.015 × 平均绝对偏差)。 */
export function cci(input: IndicatorInput, period = 20): Series {
  const n = input.count;
  const out: Series = new Array(n).fill(null);
  const tp: number[] = new Array(n);
  for (let i = 0; i < n; i++) tp[i] = (input.high[i] + input.low[i] + input.close[i]) / 3;
  const mean = sma(tp, period);
  for (let i = period - 1; i < n; i++) {
    const avg = mean[i];
    if (avg === null) continue;
    let deviation = 0;
    for (let j = i - period + 1; j <= i; j++) deviation += Math.abs(tp[j] - avg);
    deviation /= period;
    out[i] = deviation === 0 ? 0 : (tp[i] - avg) / (0.015 * deviation);
  }
  return out;
}

export interface AdxResult {
  adx: Series;
  plusDi: Series;
  minusDi: Series;
}

/** 平均趋向指数（Wilder，默认 14）。 */
export function adx(input: IndicatorInput, period = 14): AdxResult {
  const n = input.count;
  const adxSeries: Series = new Array(n).fill(null);
  const plusDi: Series = new Array(n).fill(null);
  const minusDi: Series = new Array(n).fill(null);
  if (n <= period || period <= 0) return { adx: adxSeries, plusDi, minusDi };

  const tr: number[] = new Array(n).fill(0);
  const plusDm: number[] = new Array(n).fill(0);
  const minusDm: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const h = input.high[i];
    const l = input.low[i];
    const ph = input.high[i - 1];
    const pl = input.low[i - 1];
    const pc = input.close[i - 1];
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    const up = h - ph;
    const down = pl - l;
    plusDm[i] = up > down && up > 0 ? up : 0;
    minusDm[i] = down > up && down > 0 ? down : 0;
  }

  let trSum = 0;
  let plusSum = 0;
  let minusSum = 0;
  for (let i = 1; i <= period; i++) {
    trSum += tr[i];
    plusSum += plusDm[i];
    minusSum += minusDm[i];
  }

  const dxSeries: Series = new Array(n).fill(null);
  const apply = (i: number) => {
    const pdi = trSum > 0 ? (100 * plusSum) / trSum : 0;
    const mdi = trSum > 0 ? (100 * minusSum) / trSum : 0;
    plusDi[i] = pdi;
    minusDi[i] = mdi;
    dxSeries[i] = pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
  };
  apply(period);
  for (let i = period + 1; i < n; i++) {
    trSum = trSum - trSum / period + tr[i];
    plusSum = plusSum - plusSum / period + plusDm[i];
    minusSum = minusSum - minusSum / period + minusDm[i];
    apply(i);
  }

  // ADX 的第一个值 = 前 period 个 DX 的简单平均（下标 period .. 2*period-1）
  const firstAdxIndex = period * 2 - 1;
  if (firstAdxIndex < n) {
    let sum = 0;
    for (let i = period; i <= firstAdxIndex; i++) sum += dxSeries[i] as number;
    let prev = sum / period;
    adxSeries[firstAdxIndex] = prev;
    for (let i = firstAdxIndex + 1; i < n; i++) {
      prev = (prev * (period - 1) + (dxSeries[i] as number)) / period;
      adxSeries[i] = prev;
    }
  }
  return { adx: adxSeries, plusDi, minusDi };
}

/** Williams %R（默认 14），范围 [−100, 0]。 */
export function williamsR(input: IndicatorInput, period = 14): Series {
  const n = input.count;
  const out: Series = new Array(n).fill(null);
  const hh = rollingHighest(input.high, period);
  const ll = rollingLowest(input.low, period);
  for (let i = 0; i < n; i++) {
    if (hh[i] === null || ll[i] === null) continue;
    const range = (hh[i] as number) - (ll[i] as number);
    out[i] = range === 0 ? 0 : (((hh[i] as number) - input.close[i]) / range) * -100;
  }
  return out;
}

/** 变动率 ROC（默认 12）：(close − close[n]) / close[n] × 100。 */
export function roc(values: number[], period = 12): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0) return out;
  for (let i = period; i < values.length; i++) {
    const prev = values[i - period];
    out[i] = prev === 0 ? null : ((values[i] - prev) / prev) * 100;
  }
  return out;
}

export const KDJ_INDICATOR: IndicatorDescriptor = {
  id: 'kdj',
  title: 'KDJ',
  kind: 'pane',
  params: [
    { id: 'period', label: '周期', type: 'number', default: 9, min: 1, integer: true },
    { id: 'kSmooth', label: 'K 平滑', type: 'number', default: 3, min: 1, integer: true },
    { id: 'dSmooth', label: 'D 平滑', type: 'number', default: 3, min: 1, integer: true },
  ],
  axis: { padding: 0.08 },
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 9));
    const kSmooth = Math.floor(paramNumber(params, 'kSmooth', 3));
    const dSmooth = Math.floor(paramNumber(params, 'dSmooth', 3));
    const result = kdj(input, period, kSmooth, dSmooth);
    return {
      series: [
        { key: 'k', label: `K(${period})`, data: result.k, style: 'line', color: '#f5a524', lineWidth: 1.2 },
        { key: 'd', label: `D(${period})`, data: result.d, style: 'line', color: '#3b82f6', lineWidth: 1.2 },
        { key: 'j', label: `J(${period})`, data: result.j, style: 'line', color: '#ec4899', lineWidth: 1.2 },
      ],
      guides: [80, 50, 20],
    };
  },
};

export const STOCHRSI_INDICATOR: IndicatorDescriptor = {
  id: 'stochrsi',
  title: 'Stoch RSI',
  kind: 'pane',
  params: [
    { id: 'rsiPeriod', label: 'RSI 周期', type: 'number', default: 14, min: 1, integer: true },
    { id: 'stochPeriod', label: '随机周期', type: 'number', default: 14, min: 1, integer: true },
    { id: 'kSmooth', label: 'K 平滑', type: 'number', default: 3, min: 1, integer: true },
    { id: 'dSmooth', label: 'D 平滑', type: 'number', default: 3, min: 1, integer: true },
  ],
  axis: { min: 0, max: 100 },
  compute(input, params) {
    const rsiPeriod = Math.floor(paramNumber(params, 'rsiPeriod', 14));
    const stochPeriod = Math.floor(paramNumber(params, 'stochPeriod', 14));
    const kSmooth = Math.floor(paramNumber(params, 'kSmooth', 3));
    const dSmooth = Math.floor(paramNumber(params, 'dSmooth', 3));
    const result = stochRsi(input.close, rsiPeriod, stochPeriod, kSmooth, dSmooth);
    return {
      series: [
        { key: 'k', label: `StochRSI K`, data: result.k, style: 'line', color: '#3b82f6', lineWidth: 1.2 },
        { key: 'd', label: `StochRSI D`, data: result.d, style: 'line', color: '#f5a524', lineWidth: 1.2, dashed: true },
      ],
      guides: [80, 50, 20],
    };
  },
};

export const CCI_INDICATOR: IndicatorDescriptor = {
  id: 'cci',
  title: 'CCI',
  kind: 'pane',
  params: [{ id: 'period', label: '周期', type: 'number', default: 20, min: 1, integer: true }],
  axis: { symmetricZero: true, padding: 0.15 },
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 20));
    return {
      series: [
        {
          key: 'cci',
          label: `CCI(${period})`,
          data: cci(input, period),
          style: 'line',
          color: '#a78bfa',
          lineWidth: 1.2,
        },
      ],
      guides: [100, 0, -100],
    };
  },
};

export const ADX_INDICATOR: IndicatorDescriptor = {
  id: 'adx',
  title: 'ADX',
  kind: 'pane',
  params: [{ id: 'period', label: '周期', type: 'number', default: 14, min: 1, integer: true }],
  axis: { includeZero: true, padding: 0.08 },
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 14));
    const result = adx(input, period);
    return {
      series: [
        { key: 'adx', label: `ADX(${period})`, data: result.adx, style: 'line', color: '#f5a524', lineWidth: 1.3 },
        { key: 'plusDi', label: `+DI(${period})`, data: result.plusDi, style: 'line', color: '#22c55e', lineWidth: 1.1 },
        { key: 'minusDi', label: `-DI(${period})`, data: result.minusDi, style: 'line', color: '#ef4444', lineWidth: 1.1 },
      ],
      guides: [25, 20],
    };
  },
};

export const WILLR_INDICATOR: IndicatorDescriptor = {
  id: 'willr',
  title: 'W%R',
  kind: 'pane',
  params: [{ id: 'period', label: '周期', type: 'number', default: 14, min: 1, integer: true }],
  axis: { min: -100, max: 0 },
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 14));
    return {
      series: [
        {
          key: 'willr',
          label: `W%R(${period})`,
          data: williamsR(input, period),
          style: 'line',
          color: '#3b82f6',
          lineWidth: 1.2,
        },
      ],
      guides: [-20, -50, -80],
    };
  },
};

export const ROC_INDICATOR: IndicatorDescriptor = {
  id: 'roc',
  title: 'ROC',
  kind: 'pane',
  params: [{ id: 'period', label: '周期', type: 'number', default: 12, min: 1, integer: true }],
  axis: { includeZero: true, padding: 0.08 },
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 12));
    return {
      series: [
        {
          key: 'roc',
          label: `ROC(${period})`,
          data: roc(input.close, period),
          style: 'line',
          color: '#22c55e',
          lineWidth: 1.2,
        },
      ],
      guides: [0],
    };
  },
};
