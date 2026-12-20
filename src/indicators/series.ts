import type { SeriesOption } from '@damoqiongqiu/ice-chart';
import { bollinger, closeSeries, ema, macd, rsi, sma } from './math';
import type { Series } from './math';
import { resolveTerminalMessages } from '../messages';
import type { TerminalMessages } from '../messages';
import { resolveCandleStyle } from '../series/CandlestickSeries';
import type { TradingSeriesOption } from '../types';

/**
 * 指标 → 系列 option 的装配（原有公开 API 的落点）。
 *
 * ⚠️ 派生系列的数据项必须**带上与 K 线相同的 x 值**：ice-chart 的类目轴按字符串
 * 匹配类目（`BandScale.indexOf` 刻意不做「数值当角标」的退化），不带 x 的点会映射到 NaN。
 */

/** 每根 K 线的 x（类目标签）。派生系列必须带上它。 */
export function xSeries(candles: TradingSeriesOption | undefined): unknown[] {
  if (!candles || !Array.isArray(candles.data)) return [];
  const field = candles.xField || 'x';
  return candles.data.map((raw: any, i) => {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      if (raw[field] !== undefined) return raw[field];
      if (raw.name !== undefined) return raw.name;
    }
    return i;
  });
}

export interface SeriesDataOptions {
  /**
   * 去掉首尾的 null（默认 `false`）。
   *
   * 默认**不裁**：上游已按断点抬笔；裁掉会让派生系列的类目表与 K 线错位，
   * 类目轴只能走「多来源合并」的慢路（1M × 5 张表实测 ≈175ms/次归一化）。
   */
  trim?: boolean;
  /** 只保留指定区间（含头部对齐用），一般不用传。 */
  from?: number;
  to?: number;
}

/**
 * 把一条指标数列变成图表的数据项（带上与 K 线相同的 x）。
 */
export function seriesData(
  candles: TradingSeriesOption | undefined,
  values: Series,
  extra: Record<string, unknown> = {},
  options: SeriesDataOptions = {}
) {
  const xs = xSeries(candles);
  const trim = options.trim === true;
  let from = 0;
  let to = xs.length - 1;
  if (trim) {
    while (from <= to && values[from] === null) from++;
    while (to >= from && values[to] === null) to--;
  }
  if (options.from !== undefined) from = Math.max(from, options.from);
  if (options.to !== undefined) to = Math.min(to, options.to);
  const out: Array<Record<string, unknown>> = [];
  for (let i = from; i <= to; i++) {
    out.push({ x: xs[i], y: values[i] === null ? null : values[i], ...extra });
  }
  return out;
}

export interface OverlaySpec {
  /** 叠加哪几种：均线（可多周期）、布林带。 */
  ma?: number[];
  emaPeriods?: number[];
  boll?: { period?: number; multiplier?: number } | false;
  /** 均线线宽（CSS px），默认 1.2。 */
  lineWidth?: number;
  /** 均线配色（按 MA、EMA 依次取），不给就用内置色板。 */
  palette?: string[];
  /** 文案目录（序列名从它取，图例可见）。 */
  messages?: Partial<TerminalMessages> | 'zh' | 'en';
}

/** 派生系列自动开 `virtual` 的最小点数（小图保持原样：`getOption()` 里照旧带着 data）。 */
const DERIVED_VIRTUAL_MIN = 4096;

/**
 * 大系列 + **类目 x** 时，给派生系列开 `virtual`（引擎的**惰性原始点**）。
 */
export function derivedVirtual(candles: TradingSeriesOption | undefined, count: number): true | undefined {
  if (!candles || !Array.isArray(candles.data) || count <= DERIVED_VIRTUAL_MIN) return undefined;
  const field = candles.xField || 'x';
  const sample: any = candles.data[0];
  const x = sample && typeof sample === 'object' && !Array.isArray(sample) ? sample[field] : undefined;
  return typeof x === 'string' ? true : undefined;
}

/**
 * 派生系列的「**我的 x 与主系列逐项相同**」声明（引擎的 `xFrom`）。
 *
 * 两个前提，缺一不声明：主系列有 `id`、且两者**点数相同**。引擎借此跳过类目合并。
 */
export function xFromOf(candles: TradingSeriesOption | undefined, count: number): string | undefined {
  if (!candles || typeof candles.id !== 'string' || !candles.id) return undefined;
  const sourceCount = Array.isArray(candles.data) ? candles.data.length : 0;
  return sourceCount === count ? candles.id : undefined;
}

/**
 * 主图叠加系列（均线 / 布林带）。
 *
 * 叠加系列绑在价格轴上、不参与柱位分配（类型是 `line`），并且**不带 tooltip 行**——
 * 抬头已经在报四个价，再塞几行均线会喧宾夺主（要看数值就传给 readout 之外的用法）。
 */
export function createOverlaySeries(
  candles: TradingSeriesOption | undefined,
  spec: OverlaySpec = {}
): SeriesOption[] {
  if (!candles || !Array.isArray(candles.data) || !candles.data.length) return [];
  const closes = closeSeries(candles);
  const out: SeriesOption[] = [];
  const axisIndex = Number((candles as any).yAxisIndex) || 0;
  const width = spec.lineWidth === undefined ? 1.2 : spec.lineWidth;

  const push = (id: string, name: string, values: Series, color: string, dashed = false) => {
    const data = seriesData(candles, values) as any[];
    out.push({
      id,
      type: 'line',
      name,
      yAxisIndex: axisIndex,
      smooth: false,
      lineWidth: width,
      color,
      lineDash: dashed ? [4, 3] : undefined,
      // 大系列 + 类目 x：走惰性原始点（不建「每点一个 DataPoint」、绘制按像素列抽样）
      virtual: derivedVirtual(candles, data.length),
      // 类目轴：x 抄自主系列 → 声明出去，轴不必把这张表再合并一遍
      xFrom: xFromOf(candles, data.length),
      data,
    } as SeriesOption);
  };

  const palette = spec.palette && spec.palette.length ? spec.palette : ['#f5a524', '#3b82f6', '#a78bfa', '#22c55e', '#ec4899'];
  // 序列名走文案目录：图例开着时用户看到的就是这几个名字
  const messages = resolveTerminalMessages(spec.messages);
  (spec.ma || []).forEach((period, i) => {
    push(`${candles.id}__ma${period}`, messages.indicators.ma(period), sma(closes, period), palette[i % palette.length]);
  });
  (spec.emaPeriods || []).forEach((period, i) => {
    push(`${candles.id}__ema${period}`, messages.indicators.ema(period), ema(closes, period), palette[(i + 2) % palette.length], true);
  });
  if (spec.boll) {
    const period = spec.boll.period || 20;
    const band = bollinger(closes, period, spec.boll.multiplier || 2);
    push(`${candles.id}__boll-mid`, messages.indicators.boll(period), band.middle, '#94a3b8', true);
    push(`${candles.id}__boll-up`, `${messages.indicators.boll(period)}+`, band.upper, 'rgba(148,163,184,0.75)');
    push(`${candles.id}__boll-low`, `${messages.indicators.boll(period)}-`, band.lower, 'rgba(148,163,184,0.75)');
  }
  return out;
}

/** MACD pane 的 option 片段：柱 + DIF + DEA，柱按正负上色。 */
export function createMacdPaneOption(
  candles: TradingSeriesOption | undefined,
  spec: {
    fast?: number;
    slow?: number;
    signal?: number;
    upColor?: string;
    downColor?: string;
    /** 文案目录（MACD / DIF / DEA 三个序列名从它取）。 */
    messages?: Partial<TerminalMessages> | 'zh' | 'en';
  } = {}
): { series: SeriesOption[] } {
  const style = resolveCandleStyle(candles);
  const up = spec.upColor || style.upColor;
  const down = spec.downColor || style.downColor;
  const closes = closeSeries(candles);
  const result = macd(closes, spec.fast || 12, spec.slow || 26, spec.signal || 9);
  const messages = resolveTerminalMessages(spec.messages);
  const xs = xSeries(candles);
  const histogram = xs.map((x, i) => {
    const value = result.histogram[i];
    return { x, y: value, color: (value ?? 0) >= 0 ? up : down };
  });
  // 百万点的柱 / 线：与叠加系列同一条口径（类目 x + 大系列 → 惰性原始点）
  const virtual = derivedVirtual(candles, histogram.length);
  const xFrom = xFromOf(candles, histogram.length);
  return {
    series: [
      {
        id: `${candles?.id || 'k'}__macd-hist`,
        type: 'bar',
        name: messages.indicators.macd,
        barWidth: 0.42,
        virtual,
        xFrom,
        data: histogram as any[],
      } as SeriesOption,
      {
        id: `${candles?.id || 'k'}__macd-dif`,
        type: 'line',
        name: messages.indicators.dif,
        lineWidth: 1.1,
        color: '#f5a524',
        virtual,
        xFrom,
        data: seriesData(candles, result.dif) as any[],
      } as SeriesOption,
      {
        id: `${candles?.id || 'k'}__macd-dea`,
        type: 'line',
        name: messages.indicators.dea,
        lineWidth: 1.1,
        color: '#3b82f6',
        virtual,
        xFrom,
        data: seriesData(candles, result.dea) as any[],
      } as SeriesOption,
    ],
  };
}

/** RSI pane 的 option 片段：一条 RSI + 30 / 50 / 70 三条参考线（用标注画）。 */
export function createRsiPaneOption(
  candles: TradingSeriesOption | undefined,
  spec: {
    period?: number;
    color?: string;
    /** 文案目录（RSI 序列名从它取）。 */
    messages?: Partial<TerminalMessages> | 'zh' | 'en';
  } = {}
): { series: SeriesOption[]; annotation: { lines: Array<Record<string, unknown>> } } {
  const closes = closeSeries(candles);
  const values = rsi(closes, spec.period || 14);
  const data = seriesData(candles, values) as any[];
  const guides = [70, 50, 30].map((value) => ({
    axis: 'y',
    value,
    dashed: true,
    color: 'rgba(138,151,166,0.45)',
    lineWidth: 1,
  }));
  return {
    series: [
      {
        id: `${candles?.id || 'k'}__rsi`,
        type: 'line',
        name: resolveTerminalMessages(spec.messages).indicators.rsi(spec.period || 14),
        lineWidth: 1.3,
        color: spec.color || '#a78bfa',
        virtual: derivedVirtual(candles, data.length),
        xFrom: xFromOf(candles, data.length),
        data,
      } as SeriesOption,
    ],
    annotation: { lines: guides },
  };
}

/**
 * 指标 pane 的固定 y 轴范围（让副图不随数据抖动）。
 * RSI 天生 0~100；MACD 需要按数据算对称的上下界。
 */
export function macdRange(
  candles: TradingSeriesOption | undefined,
  spec: { fast?: number; slow?: number; signal?: number; messages?: Partial<TerminalMessages> | 'zh' | 'en' } = {}
) {
  const closes = closeSeries(candles);
  const result = macd(closes, spec.fast || 12, spec.slow || 26, spec.signal || 9);
  let peak = 0;
  for (const series of [result.dif, result.dea, result.histogram]) {
    for (const value of series) {
      if (value === null) continue;
      peak = Math.max(peak, Math.abs(value));
    }
  }
  if (!peak) return null;
  const span = peak * 1.25;
  return { min: -span, max: span };
}
