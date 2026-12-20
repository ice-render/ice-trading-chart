import { readOhlc } from '../ohlc';
import { readVolume } from '../volume';
import type { TradingSeriesOption } from '../types';
import type { IndicatorInput } from './types';

/**
 * 成交量分布（Volume Profile）：按价格区间分桶统计成交量（买卖拆分），
 * 输出 POC（最大成交量桶）与价值区（默认覆盖 70% 成交量的连续桶带）。
 *
 * 这是**价格水平上的统计**（不是时间轴指标），所以不注册进时间对齐的指标注册表；
 * 结果可直接交给横向柱状图 / 自定义渲染使用。
 */

export interface VolumeProfileBin {
  priceLow: number;
  priceHigh: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
}

export interface VolumeProfileResult {
  bins: VolumeProfileBin[];
  /** 成交量最大的桶（并列取价格较低的）。 */
  poc: VolumeProfileBin | null;
  /** 价值区（从 POC 向两侧扩展，直到累计成交量 ≥ ratio × 总量）。 */
  valueArea: { low: number; high: number; ratio: number; bins: VolumeProfileBin[] } | null;
  totalVolume: number;
  priceMin: number;
  priceMax: number;
  binSize: number;
}

export interface VolumeProfileOptions {
  /** 分桶数量，默认 24。 */
  bins?: number;
  /** 只看最近多少根（默认全部）。 */
  lookback?: number;
  /** 价值区占比，默认 0.7。 */
  valueAreaRatio?: number;
}

interface ProfileRow {
  high: number;
  low: number;
  close: number;
  volume: number;
  buy: boolean;
}

function rowsOf(source: TradingSeriesOption | IndicatorInput): { count: number; rows: ProfileRow[] } {
  if (!source) return { count: 0, rows: [] };
  if (typeof (source as IndicatorInput).count === 'number' && Array.isArray((source as IndicatorInput).high)) {
    const input = source as IndicatorInput;
    const rows: ProfileRow[] = [];
    for (let i = 0; i < input.count; i++) {
      const vol = input.volume[i];
      if (vol === null || vol === undefined || !isFinite(vol) || vol <= 0) continue;
      const high = input.high[i];
      const low = input.low[i];
      if (!isFinite(high) || !isFinite(low)) continue;
      rows.push({
        high: Math.max(high, low),
        low: Math.min(high, low),
        close: input.close[i],
        volume: vol,
        buy: input.close[i] >= input.open[i],
      });
    }
    return { count: input.count, rows };
  }
  const series = source as TradingSeriesOption;
  if (!Array.isArray(series.data)) return { count: 0, rows: [] };
  const rows: ProfileRow[] = [];
  for (const raw of series.data) {
    const ohlc = readOhlc(raw, series);
    const vol = readVolume(raw);
    if (!ohlc || vol === null || !isFinite(vol) || vol <= 0) continue;
    rows.push({ high: ohlc[3], low: ohlc[2], close: ohlc[1], volume: vol, buy: ohlc[1] >= ohlc[0] });
  }
  return { count: series.data.length, rows };
}

export function volumeProfile(
  source: TradingSeriesOption | IndicatorInput | undefined,
  options: VolumeProfileOptions = {}
): VolumeProfileResult {
  const empty: VolumeProfileResult = {
    bins: [],
    poc: null,
    valueArea: null,
    totalVolume: 0,
    priceMin: 0,
    priceMax: 0,
    binSize: 0,
  };
  const parsed = rowsOf(source as TradingSeriesOption | IndicatorInput);
  let rows = parsed.rows;
  if (!rows.length) return empty;
  const lookback = options.lookback && options.lookback > 0 ? Math.floor(options.lookback) : rows.length;
  if (lookback < rows.length) rows = rows.slice(rows.length - lookback);
  const binCount = Math.max(1, Math.floor(options.bins || 24));
  const ratio = options.valueAreaRatio && options.valueAreaRatio > 0 ? Math.min(1, options.valueAreaRatio) : 0.7;

  let priceMin = Infinity;
  let priceMax = -Infinity;
  for (const row of rows) {
    if (row.low < priceMin) priceMin = row.low;
    if (row.high > priceMax) priceMax = row.high;
  }
  if (!isFinite(priceMin) || !isFinite(priceMax)) return empty;
  if (priceMax === priceMin) priceMax = priceMin + 1e-9;
  const binSize = (priceMax - priceMin) / binCount;

  const bins: VolumeProfileBin[] = [];
  for (let i = 0; i < binCount; i++) {
    const priceLow = priceMin + i * binSize;
    const priceHigh = i === binCount - 1 ? priceMax : priceMin + (i + 1) * binSize;
    bins.push({ priceLow, priceHigh, volume: 0, buyVolume: 0, sellVolume: 0 });
  }

  for (const row of rows) {
    const span = row.high - row.low;
    if (span <= 0) {
      // 一字线：全部量落在包含收盘价的桶
      const idx = Math.min(binCount - 1, Math.max(0, Math.floor((row.close - priceMin) / binSize)));
      bins[idx].volume += row.volume;
      if (row.buy) bins[idx].buyVolume += row.volume;
      else bins[idx].sellVolume += row.volume;
      continue;
    }
    // 按与各桶的重叠长度分摊
    for (let i = 0; i < binCount; i++) {
      const overlap = Math.min(row.high, bins[i].priceHigh) - Math.max(row.low, bins[i].priceLow);
      if (overlap <= 0) continue;
      const share = (overlap / span) * row.volume;
      bins[i].volume += share;
      if (row.buy) bins[i].buyVolume += share;
      else bins[i].sellVolume += share;
    }
  }

  let totalVolume = 0;
  let pocIndex = 0;
  for (let i = 0; i < binCount; i++) {
    totalVolume += bins[i].volume;
    if (bins[i].volume > bins[pocIndex].volume) pocIndex = i;
  }
  if (!(totalVolume > 0)) return empty;
  const poc = bins[pocIndex];

  // 价值区：从 POC 往两侧扩，每次并入相邻更大的那一桶，直到 ≥ ratio × total
  let left = pocIndex;
  let right = pocIndex;
  let covered = bins[pocIndex].volume;
  const target = totalVolume * ratio;
  while (covered < target && (left > 0 || right < binCount - 1)) {
    const leftVol = left > 0 ? bins[left - 1].volume : -1;
    const rightVol = right < binCount - 1 ? bins[right + 1].volume : -1;
    if (rightVol >= leftVol && right < binCount - 1) {
      right += 1;
      covered += bins[right].volume;
    } else if (left > 0) {
      left -= 1;
      covered += bins[left].volume;
    } else break;
  }
  const vaBins = bins.slice(left, right + 1);

  return {
    bins,
    poc,
    valueArea: { low: vaBins[0].priceLow, high: vaBins[vaBins.length - 1].priceHigh, ratio, bins: vaBins },
    totalVolume,
    priceMin,
    priceMax,
    binSize,
  };
}
