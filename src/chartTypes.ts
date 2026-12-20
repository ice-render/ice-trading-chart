import type { SeriesOption } from '@damoqiongqiu/ice-chart';
import { readOhlc } from './ohlc';
import type { TradingSeriesOption } from './types';

/**
 * 图表类型注册表：把 `renderAs` 翻译成真正的系列（或一组系列）。
 *
 * 交易语义（影线量程、成交量、OHLC 提示框 / 抬头）永远按 K 线算 —— 这里只决定**画成什么**。
 * - `seriesType` 为内置类型（line / area）时走引擎原生系列；
 * - 为自定义类型（candlestick / ohlc_bars / hlc_bars / columns）时走本包注册的系列组件；
 * - `transformData` 做数据派生（Heikin Ashi）；`extraSeries` 追加辅助系列（带标记折线的散点）。
 */
export interface ChartTypeDescriptor {
  id: string;
  title: string;
  seriesType: string;
  /** 数据派生（在渲染前把原始 K 数据变换一份新数组，不改调用方数据）。 */
  transformData?: (data: any[], series: TradingSeriesOption) => any[];
  /** 附加系列（与主系列同图；例如带标记折线在折线上叠一层散点）。 */
  extraSeries?: (series: TradingSeriesOption) => SeriesOption[];
  /** 阳线空心（与 candle.hollowUp 等价；hollow 类型用）。 */
  hollowUp?: boolean;
}

const registry = new Map<string, ChartTypeDescriptor>();

export function registerChartType(descriptor: ChartTypeDescriptor): void {
  if (!descriptor || !descriptor.id || !descriptor.seriesType) {
    throw new Error('[ice-trading-chart] registerChartType：需要 id 与 seriesType');
  }
  registry.set(descriptor.id, descriptor);
}

export function getChartType(id: string): ChartTypeDescriptor | null {
  return registry.get(id) || null;
}

export function listChartTypes(): ChartTypeDescriptor[] {
  return Array.from(registry.values());
}

const CUSTOM_TYPES = new Set(['candlestick', 'ohlc_bars', 'hlc_bars', 'columns', 'step_line', 'baseline', 'hlc_area']);

function xOf(raw: any, index: number, series: TradingSeriesOption): unknown {
  const field = series.xField || 'x';
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    if (raw[field] !== undefined) return raw[field];
    if (raw.name !== undefined) return raw.name;
  }
  return index;
}

/** Heikin Ashi：HA 收 = (O+H+L+C)/4，HA 开 = 前一根 HA 开/收均值，HA 高/低取极值。 */
export function heikinAshiData(data: any[], series: TradingSeriesOption): any[] {
  const openField = series.openField || 'o';
  const closeField = series.closeField || 'c';
  const lowField = series.lowField || 'l';
  const highField = series.highField || 'h';
  const out: any[] = [];
  let prevOpen = 0;
  let prevClose = 0;
  let seeded = false;
  for (let i = 0; i < data.length; i++) {
    const raw = data[i];
    const ohlc = readOhlc(raw, series);
    if (!ohlc) {
      out.push(raw);
      continue;
    }
    const [o, c, l, h] = ohlc;
    const haClose = (o + h + l + c) / 4;
    const haOpen = seeded ? (prevOpen + prevClose) / 2 : (o + c) / 2;
    const haHigh = Math.max(h, haOpen, haClose);
    const haLow = Math.min(l, haOpen, haClose);
    prevOpen = haOpen;
    prevClose = haClose;
    seeded = true;
    if (Array.isArray(raw)) {
      const copy = raw.slice();
      copy[0] = haOpen;
      copy[1] = haClose;
      copy[2] = haLow;
      copy[3] = haHigh;
      out.push(copy);
    } else if (raw && typeof raw === 'object') {
      out.push({ ...raw, [openField]: haOpen, [closeField]: haClose, [lowField]: haLow, [highField]: haHigh });
    } else {
      out.push(raw);
    }
  }
  return out;
}

function lineMarkers(series: TradingSeriesOption): SeriesOption[] {
  const data: any[] = [];
  if (Array.isArray(series.data)) {
    series.data.forEach((raw, index) => {
      const ohlc = readOhlc(raw, series);
      if (!ohlc) return;
      data.push({ x: xOf(raw, index, series), y: ohlc[1] });
    });
  }
  const color = (series as any).color || (series.candle && series.candle.upColor) || '#f0b90b';
  return [
    {
      id: `${series.id || 'k'}__markers`,
      type: 'scatter',
      name: `${series.name || ''} 标记`.trim(),
      yAxisIndex: Number((series as any).yAxisIndex) || 0,
      color,
      data,
    } as SeriesOption,
  ];
}

const BUILTINS: ChartTypeDescriptor[] = [
  { id: 'candlestick', title: '蜡烛图', seriesType: 'candlestick' },
  { id: 'candle', title: '蜡烛图', seriesType: 'candlestick' },
  { id: 'hollow', title: '空心蜡烛', seriesType: 'candlestick', hollowUp: true },
  { id: 'ohlc', title: '美国线 (OHLC)', seriesType: 'ohlc_bars' },
  { id: 'hlc', title: '收盘线 (HLC)', seriesType: 'hlc_bars' },
  { id: 'columns', title: '柱状图', seriesType: 'columns' },
  { id: 'heikin', title: '平均 K 线 (Heikin Ashi)', seriesType: 'candlestick', transformData: heikinAshiData },
  { id: 'line', title: '折线', seriesType: 'line' },
  { id: 'step', title: '阶梯线', seriesType: 'step_line' },
  { id: 'baseline', title: '基线图', seriesType: 'baseline' },
  { id: 'hlc_area', title: 'HLC 面积', seriesType: 'hlc_area' },
  { id: 'area', title: '面积', seriesType: 'area' },
  { id: 'line_markers', title: '带标记折线', seriesType: 'line', extraSeries: lineMarkers },
];

for (const descriptor of BUILTINS) registerChartType(descriptor);

/**
 * 把一个交易系列展开成图表实际要渲染的系列（1 条 → 1 条或 2 条）。
 * 非 K 线系列（没有 renderAs 且 type 不是 candlestick）原样透传。
 */
export function expandTradingSeries(series: TradingSeriesOption): SeriesOption[] {
  const id = series.renderAs || 'candlestick';
  const descriptor = getChartType(String(id)) || getChartType('candlestick')!;
  const base: TradingSeriesOption = { ...series };
  if (descriptor.hollowUp) base.candle = { ...(series.candle || {}), hollowUp: true };
  if (descriptor.transformData && Array.isArray(series.data)) {
    base.data = descriptor.transformData(series.data, series);
  }
  base.type = descriptor.seriesType as TradingSeriesOption['type'];
  if (CUSTOM_TYPES.has(descriptor.seriesType)) {
    // 自定义系列走列存：大系列默认开惰性原始点（与旧 candlestick 同一口径）
    if (base.virtual === undefined) base.virtual = true;
  } else {
    // 内置 line / area 不吃列存虚拟（类目轴 + 数值列会冲突）
    delete (base as any).virtual;
  }
  if (base.yField === undefined) base.yField = series.closeField || 'c';
  const built = base as unknown as SeriesOption;
  if (descriptor.extraSeries) return [built, ...descriptor.extraSeries(base)];
  return [built];
}
