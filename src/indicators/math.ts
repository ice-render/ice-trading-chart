import { readOhlc } from '../ohlc';
import type { TradingSeriesOption } from '../types';

/**
 * 指标纯函数（不依赖图表实例）。
 *
 * 纯函数一律返回**与输入等长**的数列，预热期为 `null`（不是跳过、不是补 0）——
 * 这样指标的每一格都能直接对上 K 线的下标，画图 / 提示框 / 表都不用再对齐一次。
 */

export type Series = Array<number | null>;

/** 简单移动平均。 */
export function sma(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** 指数移动平均。首个有效值用前 period 个值的简单平均做种子（与通行做法一致）。 */
export function ema(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  let prev = seed / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** 总体标准差（除以 n）—— 布林带用总体口径，与主流终端一致。 */
export function stdev(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0) return out;
  const mean = sma(values, period);
  for (let i = period - 1; i < values.length; i++) {
    const avg = mean[i];
    if (avg === null) continue;
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += (values[j] - avg) ** 2;
    out[i] = Math.sqrt(sum / period);
  }
  return out;
}

export interface BollingerBands {
  middle: Series;
  upper: Series;
  lower: Series;
}

/** 布林带（默认 20 周期、2 倍标准差）。 */
export function bollinger(values: number[], period = 20, multiplier = 2): BollingerBands {
  const middle = sma(values, period);
  const deviation = stdev(values, period);
  const upper: Series = new Array(values.length).fill(null);
  const lower: Series = new Array(values.length).fill(null);
  for (let i = 0; i < values.length; i++) {
    const mid = middle[i];
    const dev = deviation[i];
    if (mid === null || dev === null) continue;
    upper[i] = mid + dev * multiplier;
    lower[i] = mid - dev * multiplier;
  }
  return { middle, upper, lower };
}

export interface MacdResult {
  /** 快慢均线之差。 */
  dif: Series;
  /** DIF 的信号线。 */
  dea: Series;
  /** 柱 = (DIF − DEA) × 2（国内终端的习惯倍数）。 */
  histogram: Series;
}

/** MACD（默认 12 / 26 / 9）。 */
export function macd(values: number[], fast = 12, slow = 26, signal = 9): MacdResult {
  const fastLine = ema(values, fast);
  const slowLine = ema(values, slow);
  const dif: Series = values.map((_, i) =>
    fastLine[i] === null || slowLine[i] === null ? null : (fastLine[i] as number) - (slowLine[i] as number)
  );
  // DEA 是 DIF 的 EMA，要把 null 段剔掉再算、再按位置填回
  const valid: number[] = [];
  const indexOfValid: number[] = [];
  for (let i = 0; i < dif.length; i++) {
    if (dif[i] !== null) {
      valid.push(dif[i] as number);
      indexOfValid.push(i);
    }
  }
  const deaValid = ema(valid, signal);
  const dea: Series = new Array(values.length).fill(null);
  for (let i = 0; i < deaValid.length; i++) dea[indexOfValid[i]] = deaValid[i];
  const histogram: Series = values.map((_, i) =>
    dif[i] === null || dea[i] === null ? null : ((dif[i] as number) - (dea[i] as number)) * 2
  );
  return { dif, dea, histogram };
}

/** 相对强弱指标（默认 14 周期，Wilder 平滑）。 */
export function rsi(values: number[], period = 14): Series {
  const out: Series = new Array(values.length).fill(null);
  if (period <= 0 || values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const up = diff > 0 ? diff : 0;
    const down = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + up) / period;
    avgLoss = (avgLoss * (period - 1) + down) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

/** 收盘价序列（指标的统一输入）。读不出的位置给前值填充，保证下标与 K 线对齐。 */
export function closeSeries(candles: TradingSeriesOption | undefined): number[] {
  if (!candles || !Array.isArray(candles.data)) return [];
  const out: number[] = [];
  let last = 0;
  for (const raw of candles.data) {
    const ohlc = readOhlc(raw, candles);
    if (ohlc) last = ohlc[1];
    out.push(last);
  }
  return out;
}
