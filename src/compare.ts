import type { SeriesOption } from '@damoqiongqiu/ice-chart';
import { readOhlc } from './ohlc';
import type { TradingSeriesOption } from './types';

/**
 * 品种对比叠加：把对比标的的收盘价按主系列的类目对齐后，产出可叠加的折线系列。
 *
 * - `absolute`：对比标的原始收盘价（同轴叠加；不同量级建议给独立轴 `axisIndex`）；
 * - `percent`：以对比标的第一个有效收盘为 100 的指数；
 * - `invert`：反向指数（100 × 基期 / 当前价）。
 */

export type CompareMode = 'absolute' | 'percent' | 'invert';

export interface CompareSeriesSpec {
  id?: string;
  name?: string;
  color?: string;
  mode?: CompareMode;
  /** 对比系列的基期（对比标的自身数据下标）；默认第一个有效收盘。 */
  baseIndex?: number;
  /** 绑到哪个 y 轴，默认 0。 */
  axisIndex?: number;
  lineWidth?: number;
}

export interface CompareSeriesResult {
  series: SeriesOption;
  meta: {
    mode: CompareMode;
    base: number;
    points: number;
    /** 对齐到的类目数量（= 主系列根数）。 */
    total: number;
  };
}

function xOf(raw: any, index: number, series: TradingSeriesOption): unknown {
  const field = series.xField || 'x';
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    if (raw[field] !== undefined) return raw[field];
    if (raw.name !== undefined) return raw.name;
  }
  return index;
}

function closeMap(series: TradingSeriesOption | undefined): Map<string, number> {
  const map = new Map<string, number>();
  if (!series || !Array.isArray(series.data)) return map;
  series.data.forEach((raw, index) => {
    const ohlc = readOhlc(raw, series);
    if (!ohlc || !isFinite(ohlc[1])) return;
    map.set(String(xOf(raw, index, series)), ohlc[1]);
  });
  return map;
}

export function buildCompareSeries(
  main: TradingSeriesOption | undefined,
  target: TradingSeriesOption | undefined,
  spec: CompareSeriesSpec = {}
): CompareSeriesResult | null {
  if (!main || !target || !Array.isArray(main.data) || !Array.isArray(target.data)) return null;
  const mode: CompareMode = spec.mode || 'percent';
  const targetMap = closeMap(target);
  if (!targetMap.size) return null;

  let base: number | null = null;
  if (spec.baseIndex !== undefined) {
    const raw = target.data[spec.baseIndex];
    const ohlc = readOhlc(raw, target);
    if (ohlc && isFinite(ohlc[1]) && ohlc[1] > 0) base = ohlc[1];
  }
  if (base === null) {
    for (const value of targetMap.values()) {
      if (value > 0) {
        base = value;
        break;
      }
    }
  }
  if (base === null || base <= 0) return null;

  const data: Array<{ x: unknown; y: number | null }> = [];
  let points = 0;
  main.data.forEach((raw, index) => {
    const x = xOf(raw, index, main);
    const close = targetMap.get(String(x));
    let y: number | null = null;
    if (close !== undefined && isFinite(close)) {
      if (mode === 'absolute') y = close;
      else if (mode === 'percent') y = (close / base) * 100;
      else y = close > 0 ? (base / close) * 100 : null;
      if (y !== null && isFinite(y)) points++;
      else y = null;
    }
    data.push({ x, y });
  });

  const series = {
    id: spec.id || `${main.id || 'k'}__compare__${target.id || 't'}`,
    type: 'line',
    name: spec.name || target.name || '对比',
    color: spec.color || '#a78bfa',
    lineWidth: spec.lineWidth === undefined ? 1.3 : spec.lineWidth,
    yAxisIndex: spec.axisIndex === undefined ? 0 : spec.axisIndex,
    smooth: false,
    data,
  } as SeriesOption;

  return { series, meta: { mode, base, points, total: main.data.length } };
}

/** 主系列按其第一个有效收盘归一成 100 的指数（与 percent 对比系列同轴用）。 */
export function indexTo100(candles: TradingSeriesOption | undefined, base?: number): Array<{ x: unknown; y: number | null }> {
  if (!candles || !Array.isArray(candles.data)) return [];
  let anchor = base;
  if (anchor === undefined) {
    for (let i = 0; i < candles.data.length; i++) {
      const ohlc = readOhlc(candles.data[i], candles);
      if (ohlc && isFinite(ohlc[1]) && ohlc[1] > 0) {
        anchor = ohlc[1];
        break;
      }
    }
  }
  const baseValue = anchor && anchor > 0 ? anchor : 1;
  return candles.data.map((raw, index) => {
    const ohlc = readOhlc(raw, candles);
    return { x: xOf(raw, index, candles), y: ohlc && isFinite(ohlc[1]) ? (ohlc[1] / baseValue) * 100 : null };
  });
}
