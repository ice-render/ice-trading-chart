import type { Series } from './math';
import type { IndicatorInput } from './types';

/** 窗口内最大 / 最小值（单调队列 O(n)）。预热期为 null。 */
export function rollingHighest(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0) return out;
  const deque: number[] = new Array(values.length);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    while (head < tail && values[deque[tail - 1]] <= value) tail--;
    deque[tail++] = i;
    if (deque[head] <= i - period) head++;
    if (i >= period - 1) out[i] = values[deque[head]];
  }
  return out;
}

export function rollingLowest(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0) return out;
  const deque: number[] = new Array(values.length);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    while (head < tail && values[deque[tail - 1]] >= value) tail--;
    deque[tail++] = i;
    if (deque[head] <= i - period) head++;
    if (i >= period - 1) out[i] = values[deque[head]];
  }
  return out;
}

/** 加权移动平均（线性权重：最近的权重最大）O(n)。 */
export function wma(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0) return out;
  const denom = (period * (period + 1)) / 2;
  let weighted = 0;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    // 先让窗口内旧值的权重各降 1（减掉它们的和），再给新值权重 period
    weighted = weighted - sum + period * value;
    sum += value;
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = weighted / denom;
  }
  return out;
}

/** 成交量加权移动平均（窗口内 Σ(close×vol)/Σ(vol)；量缺失按 0）。 */
export function vwma(close: number[], volume: Array<number | null>, period: number): Series {
  const out: Series = new Array(close.length).fill(null);
  if (period <= 0) return out;
  let pv = 0;
  let v = 0;
  for (let i = 0; i < close.length; i++) {
    const vol = volume[i] !== null && volume[i] !== undefined && isFinite(volume[i] as number) ? Math.max(0, volume[i] as number) : 0;
    pv += close[i] * vol;
    v += vol;
    if (i >= period) {
      const oldVol = volume[i - period] !== null && volume[i - period] !== undefined && isFinite(volume[i - period] as number)
        ? Math.max(0, volume[i - period] as number)
        : 0;
      pv -= close[i - period] * oldVol;
      v -= oldVol;
    }
    if (i >= period - 1) out[i] = v > 0 ? pv / v : null;
  }
  return out;
}

/** Wilder 平滑（RMA / SMMA）：首个有效值用前 period 个值的简单平均做种子。 */
export function smma(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = (prev * (period - 1) + values[i]) / period;
    out[i] = prev;
  }
  return out;
}

/** 真实波幅（TR）：`max(H−L, |H−前收|, |L−前收|)`，首根为 H−L。 */
export function trueRange(input: IndicatorInput): number[] {
  const out: number[] = new Array(input.count);
  for (let i = 0; i < input.count; i++) {
    const h = input.high[i];
    const l = input.low[i];
    if (i === 0) {
      out[i] = h - l;
    } else {
      const pc = input.close[i - 1];
      out[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
  }
  return out;
}

/** 平均真实波幅（ATR，Wilder 平滑）。 */
export function atr(input: IndicatorInput, period = 14): Series {
  return smma(trueRange(input), period);
}
