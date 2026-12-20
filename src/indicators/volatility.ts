import { ema } from './math';
import type { Series } from './math';
import { atr, rollingHighest, rollingLowest } from './calc';
import { paramNumber } from './params';
import type { IndicatorDescriptor, IndicatorInput } from './types';

/**
 * 波动 / 通道类指标（ATR、Parabolic SAR、SuperTrend、Keltner、Donchian、Ichimoku）。
 */

/** 抛物线转向（SAR）。首根输出 null，从第二根开始。 */
export function psar(input: IndicatorInput, step = 0.02, maxStep = 0.2): Series {
  const n = input.count;
  const out: Series = new Array(n).fill(null);
  if (n < 2) return out;
  const { high, low, close } = input;
  let up = close[1] >= close[0];
  let af = step;
  let ep = up ? Math.max(high[0], high[1]) : Math.min(low[0], low[1]);
  let sar = up ? Math.min(low[0], low[1]) : Math.max(high[0], high[1]);
  for (let i = 1; i < n; i++) {
    if (i > 1) sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(sar, low[i - 1], i >= 2 ? low[i - 2] : low[i - 1]);
    } else {
      sar = Math.max(sar, high[i - 1], i >= 2 ? high[i - 2] : high[i - 1]);
    }
    if (up && low[i] < sar) {
      up = false;
      sar = ep;
      ep = low[i];
      af = step;
    } else if (!up && high[i] > sar) {
      up = true;
      sar = ep;
      ep = high[i];
      af = step;
    } else if (up) {
      if (high[i] > ep) {
        ep = high[i];
        af = Math.min(maxStep, af + step);
      }
    } else if (low[i] < ep) {
      ep = low[i];
      af = Math.min(maxStep, af + step);
    }
    out[i] = sar;
  }
  return out;
}

/** SuperTrend：上升段 / 下降段各一条（另一条为 null）。 */
export function superTrend(input: IndicatorInput, period = 10, multiplier = 3): { up: Series; down: Series } {
  const n = input.count;
  const upSeries: Series = new Array(n).fill(null);
  const downSeries: Series = new Array(n).fill(null);
  const atrValues = atr(input, period);
  const { high, low, close } = input;
  let prevUpper = 0;
  let prevLower = 0;
  let prevClose = 0;
  let started = false;
  let trendUp = true;
  for (let i = 0; i < n; i++) {
    const a = atrValues[i];
    if (a === null || !isFinite(a)) continue;
    const hl2 = (high[i] + low[i]) / 2;
    const upperBasic = hl2 + multiplier * a;
    const lowerBasic = hl2 - multiplier * a;
    if (!started) {
      prevUpper = upperBasic;
      prevLower = lowerBasic;
      prevClose = close[i];
      trendUp = close[i] >= hl2;
      started = true;
    } else {
      const finalUpper = upperBasic < prevUpper || prevClose > prevUpper ? upperBasic : prevUpper;
      const finalLower = lowerBasic > prevLower || prevClose < prevLower ? lowerBasic : prevLower;
      prevUpper = finalUpper;
      prevLower = finalLower;
      trendUp = trendUp ? close[i] >= finalLower : close[i] > finalUpper;
      prevClose = close[i];
    }
    const line = trendUp ? prevLower : prevUpper;
    if (trendUp) upSeries[i] = line;
    else downSeries[i] = line;
  }
  return { up: upSeries, down: downSeries };
}

/** Keltner 通道：中轨 EMA(period)，上下轨 ± multiplier × ATR(atrPeriod)。 */
export function keltner(input: IndicatorInput, period = 20, multiplier = 2, atrPeriod = 10) {
  const middle = ema(input.close, period);
  const a = atr(input, atrPeriod);
  const upper: Series = new Array(input.count).fill(null);
  const lower: Series = new Array(input.count).fill(null);
  for (let i = 0; i < input.count; i++) {
    const m = middle[i];
    const v = a[i];
    if (m === null || v === null) continue;
    upper[i] = m + multiplier * v;
    lower[i] = m - multiplier * v;
  }
  return { middle, upper, lower };
}

/** 唐奇安通道：period 内最高 / 最低 / 中轨。 */
export function donchian(input: IndicatorInput, period = 20) {
  const upper = rollingHighest(input.high, period);
  const lower = rollingLowest(input.low, period);
  const middle: Series = new Array(input.count).fill(null);
  for (let i = 0; i < input.count; i++) {
    if (upper[i] === null || lower[i] === null) continue;
    middle[i] = ((upper[i] as number) + (lower[i] as number)) / 2;
  }
  return { middle, upper, lower };
}

function midRange(high: Series, low: Series, period: number): Series {
  const hh = rollingHighest(high as number[], period);
  const ll = rollingLowest(low as number[], period);
  const out: Series = new Array(high.length).fill(null);
  for (let i = 0; i < out.length; i++) {
    if (hh[i] === null || ll[i] === null) continue;
    out[i] = ((hh[i] as number) + (ll[i] as number)) / 2;
  }
  return out;
}

export interface IchimokuResult {
  tenkan: Series;
  kijun: Series;
  senkouA: Series;
  senkouB: Series;
  chikou: Series;
}

/**
 * 一目均衡表。先行的 Senkou A/B 按 `kijun` 周期前移（超出已加载数据的部分舍弃），
 * 迟行线 Chikou 后移 `kijun` 周期。
 */
export function ichimoku(input: IndicatorInput, tenkanPeriod = 9, kijunPeriod = 26, senkouBPeriod = 52): IchimokuResult {
  const n = input.count;
  const tenkan = midRange(input.high, input.low, tenkanPeriod);
  const kijun = midRange(input.high, input.low, kijunPeriod);
  const spanARaw: Series = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (tenkan[i] === null || kijun[i] === null) continue;
    spanARaw[i] = ((tenkan[i] as number) + (kijun[i] as number)) / 2;
  }
  const spanBRaw = midRange(input.high, input.low, senkouBPeriod);
  const senkouA: Series = new Array(n).fill(null);
  const senkouB: Series = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const j = i + kijunPeriod;
    if (j >= n) break;
    senkouA[j] = spanARaw[i];
    senkouB[j] = spanBRaw[i];
  }
  const chikou: Series = new Array(n).fill(null);
  for (let i = 0; i + kijunPeriod < n; i++) chikou[i] = input.close[i + kijunPeriod];
  return { tenkan, kijun, senkouA, senkouB, chikou };
}

export const ATR_INDICATOR: IndicatorDescriptor = {
  id: 'atr',
  title: 'ATR',
  kind: 'pane',
  params: [{ id: 'period', label: '周期', type: 'number', default: 14, min: 1, integer: true }],
  axis: { padding: 0.08 },
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 14));
    return {
      series: [
        {
          key: 'atr',
          label: `ATR(${period})`,
          data: atr(input, period),
          style: 'line',
          color: '#f5a524',
          lineWidth: 1.2,
        },
      ],
    };
  },
};

export const PSAR_INDICATOR: IndicatorDescriptor = {
  id: 'psar',
  title: 'SAR',
  kind: 'overlay',
  params: [
    { id: 'step', label: '步长', type: 'number', default: 0.02, min: 0.001, step: 0.01 },
    { id: 'maxStep', label: '最大步长', type: 'number', default: 0.2, min: 0.01, step: 0.01 },
  ],
  compute(input, params) {
    const step = paramNumber(params, 'step', 0.02);
    const maxStep = paramNumber(params, 'maxStep', 0.2);
    return {
      series: [
        {
          key: 'sar',
          label: 'SAR',
          data: psar(input, step, maxStep),
          style: 'scatter',
          color: '#f5a524',
        },
      ],
    };
  },
};

export const SUPERTREND_INDICATOR: IndicatorDescriptor = {
  id: 'supertrend',
  title: 'SuperTrend',
  kind: 'overlay',
  params: [
    { id: 'period', label: '周期', type: 'number', default: 10, min: 1, integer: true },
    { id: 'multiplier', label: '倍数', type: 'number', default: 3, min: 0.1, step: 0.1 },
  ],
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 10));
    const multiplier = paramNumber(params, 'multiplier', 3);
    const result = superTrend(input, period, multiplier);
    return {
      series: [
        {
          key: 'up',
          label: `SuperTrend(${period},${multiplier})`,
          data: result.up,
          style: 'line',
          color: '#22c55e',
          lineWidth: 1.4,
        },
        {
          key: 'down',
          label: `SuperTrend(${period},${multiplier})`,
          data: result.down,
          style: 'line',
          color: '#ef4444',
          lineWidth: 1.4,
        },
      ],
    };
  },
};

export const KELTNER_INDICATOR: IndicatorDescriptor = {
  id: 'keltner',
  title: 'KC',
  kind: 'overlay',
  params: [
    { id: 'period', label: '周期', type: 'number', default: 20, min: 1, integer: true },
    { id: 'multiplier', label: '倍数', type: 'number', default: 2, min: 0.1, step: 0.1 },
    { id: 'atrPeriod', label: 'ATR 周期', type: 'number', default: 10, min: 1, integer: true },
  ],
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 20));
    const multiplier = paramNumber(params, 'multiplier', 2);
    const atrPeriod = Math.floor(paramNumber(params, 'atrPeriod', 10));
    const result = keltner(input, period, multiplier, atrPeriod);
    return {
      series: [
        {
          key: 'mid',
          label: `KC(${period})`,
          data: result.middle,
          style: 'line',
          color: '#94a3b8',
          dashed: true,
          lineWidth: 1.2,
        },
        {
          key: 'up',
          label: `KC(${period})+`,
          data: result.upper,
          style: 'line',
          color: 'rgba(148,163,184,0.75)',
          lineWidth: 1.2,
        },
        {
          key: 'low',
          label: `KC(${period})-`,
          data: result.lower,
          style: 'line',
          color: 'rgba(148,163,184,0.75)',
          lineWidth: 1.2,
        },
      ],
    };
  },
};

export const DONCHIAN_INDICATOR: IndicatorDescriptor = {
  id: 'donchian',
  title: 'DC',
  kind: 'overlay',
  params: [{ id: 'period', label: '周期', type: 'number', default: 20, min: 1, integer: true }],
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 20));
    const result = donchian(input, period);
    return {
      series: [
        {
          key: 'mid',
          label: `DC(${period})`,
          data: result.middle,
          style: 'line',
          color: '#94a3b8',
          dashed: true,
          lineWidth: 1.2,
        },
        {
          key: 'up',
          label: `DC(${period})+`,
          data: result.upper,
          style: 'line',
          color: '#3b82f6',
          lineWidth: 1.2,
        },
        {
          key: 'low',
          label: `DC(${period})-`,
          data: result.lower,
          style: 'line',
          color: '#3b82f6',
          lineWidth: 1.2,
        },
      ],
    };
  },
};

export const ICHIMOKU_INDICATOR: IndicatorDescriptor = {
  id: 'ichimoku',
  title: 'Ichimoku',
  kind: 'overlay',
  params: [
    { id: 'tenkan', label: '转换线', type: 'number', default: 9, min: 1, integer: true },
    { id: 'kijun', label: '基准线', type: 'number', default: 26, min: 1, integer: true },
    { id: 'senkouB', label: '先行 B', type: 'number', default: 52, min: 1, integer: true },
  ],
  compute(input, params) {
    const tenkan = Math.floor(paramNumber(params, 'tenkan', 9));
    const kijun = Math.floor(paramNumber(params, 'kijun', 26));
    const senkouB = Math.floor(paramNumber(params, 'senkouB', 52));
    const result = ichimoku(input, tenkan, kijun, senkouB);
    return {
      series: [
        { key: 'tenkan', label: `Tenkan(${tenkan})`, data: result.tenkan, style: 'line', color: '#3b82f6', lineWidth: 1.2 },
        { key: 'kijun', label: `Kijun(${kijun})`, data: result.kijun, style: 'line', color: '#ef4444', lineWidth: 1.2 },
        { key: 'senkouA', label: 'Senkou A', data: result.senkouA, style: 'line', color: 'rgba(34,197,94,0.7)', lineWidth: 1.1 },
        { key: 'senkouB', label: 'Senkou B', data: result.senkouB, style: 'line', color: 'rgba(239,68,68,0.7)', lineWidth: 1.1 },
        { key: 'chikou', label: 'Chikou', data: result.chikou, style: 'line', color: '#a78bfa', lineWidth: 1.1, dashed: true },
      ],
    };
  },
};
