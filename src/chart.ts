import { createChart } from '@damoqiongqiu/ice-chart';
import type { AxisOption, ChartOption, ICEChart, ICEChartOptions, SeriesOption, TooltipOption } from '@damoqiongqiu/ice-chart';
import { computePriceRange } from './axisRange';
import { resolveDpr } from './device';
import { formatPrice } from './format';
import { DEFAULT_NUMBER_FORMAT } from './messages';
import type { TerminalMessages, TerminalNumberFormat, TerminalVolumeFormat } from './messages';
import { CANDLESTICK_TYPE, registerTradingSeries } from './register';
import { expandTradingSeries } from './chartTypes';
import { createOhlcTooltipFormatter } from './tooltip';
import type { CandleLabels, OhlcTooltipOptions } from './tooltip';
import { buildVolumeItem, buildVolumeSeries, collectVolumes, computeVolumeRange, readCandleX, volumeAxisIndexOf } from './volume';
import type { TradingChartOption, TradingSeriesOption, VolumeOption } from './types';

/** `createTradingChart` 的第三参：本包自己的开关。 */
export interface TradingChartExtras {
  /** 价格轴范围（含影线）的留白比例，默认 0.06。 */
  pricePadding?: number;
  /**
   * **显式价格轴范围**（含影线），给了就不再从 `series.data` 推算。
   *
   * 什么时候需要它：数据走**窗口式数据源**时（`virtual: true` + `appendData(..., { maxPoints })`
   * 的环形缓冲），`series.data` 会从 option 里摘掉（原始数据归存储所有）——
   * 这时库没法再扫一遍原始数组算影线极值，量程得由应用给（它自己那份窗口数据里就能算，
   * 也可以直接用 `computePriceRange()`）。
   * 不给且读不出数据时，退回 ice-chart 的自动量程（只看收盘价，影线可能被裁）。
   */
  priceRange?: { min: number; max: number } | null;
  /** 提示框里四个价（与量）的行名。 */
  priceLabels?: CandleLabels;
  /**
   * 报价的**小数位**（价格轴刻度 + 提示框里的四个价），例如 `2` → `42300.00`。
   *
   * 不给就保持引擎原来的自适应写法（整数刻度就写整数、最多 6 位小数、去尾随 0）。
   * 给了就**固定位数、不去尾随 0** —— 价格轴要的是一列对齐的报价，
   * `42300` 和 `42300.5` 混在一起反而难读。用户自己写了 `yAxis.formatter` 时不覆盖。
   */
  pricePrecision?: number;
  /**
   * 文案目录（'zh' / 'en' 预设或自定义片段）：提示框的行名从它取。
   *
   * 库自己渲染的文案都在这里，见 `src/messages.ts`；应用自己的界面文案不归库管。
   */
  messages?: Partial<TerminalMessages> | 'zh' | 'en';
  /**
   * 数字格式化（价格轴刻度 + 提示框）；要按 locale 走就传 `createIntlNumberFormat('de-DE')`。
   */
  numberFormat?: TerminalNumberFormat;
  /** 成交量格式化（提示框里的量）。 */
  volumeFormat?: TerminalVolumeFormat;
  /**
   * 是否自动钉住价格轴范围，默认 `true`。
   *
   * 关掉就完全由 ice-chart 自动量程 —— 而它只看收盘价（`yField`），影线会被裁。
   * 只有当你要自己按可见窗口做「价格轴自适应」时才该关。
   */
  autoPriceRange?: boolean;
  /** 是否自动配成交量副图，默认 `true`。关掉相当于把 option 里的 `volume` 当不存在。 */
  autoVolume?: boolean;
  /**
   * 设备像素比。**不传就用 `window.devicePixelRatio`**（上限 3）。
   *
   * 引擎的 dpr 默认是 1，不传的话高分屏上画布是 1x 位图被浏览器放大，整张图发虚。
   * 传 1 可以退回旧行为（比如截图对比或低端设备省显存）。
   */
  dpr?: number;
}

function isCandle(series: SeriesOption | undefined): series is TradingSeriesOption {
  // `renderAs` 也算 K 线：换了渲染类型（线 / 面积）之后，交易语义还得按 K 线走
  return !!series && (series.type === CANDLESTICK_TYPE || !!(series as TradingSeriesOption).renderAs);
}

/**
 * 按 `renderAs` 把 K 线系列展开成真正渲染的系列（语义不动）。
 *
 * 具体映射在 `chartTypes.ts` 的注册表里：烛台 / 空心 / OHLC 美国线 / HLC 收盘线 / 柱状 /
 * Heikin Ashi / 折线 / 面积 / 带标记折线（主折线 + 散点）。非 K 线系列原样透传。
 */
function renderSeriesList(seriesList: TradingSeriesOption[]): SeriesOption[] {
  const out: SeriesOption[] = [];
  for (const series of seriesList) {
    if (!isCandle(series)) {
      out.push(series as SeriesOption);
      continue;
    }
    out.push(...expandTradingSeries(series));
  }
  return out;
}

/** 只补没写的 min / max，用户显式给的那一侧不动。 */
function withPriceRange(axis: AxisOption | undefined, range: { min: number; max: number }): AxisOption {
  const merged: AxisOption = { ...(axis || {}) };
  if (merged.min === undefined) merged.min = range.min;
  if (merged.max === undefined) merged.max = range.max;
  return merged;
}

/**
 * 把交易图表的 option 补齐成 ice-chart 能吃的形式。
 *
 * 六件事，都只填**没写**的字段：
 * 1. K 线系列的 `yField` 默认指向收盘价字段。
 * 2. `xAxis` 默认 `category` —— 等宽 K 线、跳过非交易时段。
 * 3. `yAxis.min` / `max` 按**含影线的全量极值**钉住（ice-chart 的自动量程只看收盘价）。
 * 4. **成交量副图**：数据里读得出量就加一个绑到第二 y 轴的 `bar` 系列，并把该轴钉成
 *    `[0, ratio×最大量]` 且 `show:false`、`nice:false` —— 柱子落在底部 `1/ratio`，
 *    隐藏的轴不占横向空间（`layout.ts` 里 `show:false` 直接 `offset = 0`）。
 * 5. 装上 OHLC（+量）提示框 formatter（用户自带 formatter 时不覆盖）。
 * 6. 用户自己声明的其余 y 轴原样保留。
 */
/** 自动量柱与 K 线源的对应关系（`createTradingChart` 在 `appendData` 上挂跟随用）。 */
interface AutoVolumeLink {
  sourceId: string;
  sourceName?: string;
  volumeId: string;
  source: TradingSeriesOption;
  volume: VolumeOption;
}

function buildTradingOption(
  option: TradingChartOption,
  extras: TradingChartExtras = {}
): { option: ChartOption; volumeLinks: AutoVolumeLink[] } {
  const volumeLinks: AutoVolumeLink[] = [];
  const seriesList = (option.series || []).map((series) => {
    if (!isCandle(series)) return series;
    const closeField = series.closeField || 'c';
    return { ...series, yField: series.yField || closeField };
  }) as TradingSeriesOption[];

  // 只展开一次：有自动量柱时旧实现在下面把 renderSeriesList(seriesList) 又跑了一遍
  //（Heikin Ashi / 带标记折线的 transformData/extraSeries 会对全量数据再转换一次）。
  const renderedSeries = renderSeriesList(seriesList);
  const next: ChartOption = { ...option, series: renderedSeries as SeriesOption[] };
  delete (next as unknown as Record<string, unknown>).volume;

  if (!next.xAxis) {
    next.xAxis = { type: 'category' };
  }

  // ---- 成交量副图（先算，因为要决定 yAxis 的形状）
  const volumeConfig: VolumeOption | null =
    extras.autoVolume === false || option.volume === false
      ? null
      : option.volume && typeof option.volume === 'object'
        ? option.volume
        : {};
  let volumeSeries: SeriesOption | null = null;
  let volumeSource: TradingSeriesOption | undefined;
  if (volumeConfig) {
    for (const series of seriesList) {
      if (!isCandle(series)) continue;
      const built = buildVolumeSeries(series, volumeConfig);
      if (built) {
        volumeSeries = built;
        volumeSource = series;
        break;
      }
    }
  }
  if (volumeSeries) {
    next.series = [...renderedSeries, volumeSeries] as SeriesOption[];
    if (volumeSource && typeof volumeSource.id === 'string' && volumeSource.id) {
      volumeLinks.push({
        sourceId: volumeSource.id,
        sourceName: typeof volumeSource.name === 'string' ? volumeSource.name : undefined,
        volumeId: String(volumeSeries.id),
        source: volumeSource,
        volume: volumeConfig || {},
      });
    }
  }

  // ---- y 轴：价格轴（钉含影线的范围）+ 成交量轴（钉带宽）
  const userAxes: AxisOption[] = Array.isArray(option.yAxis)
    ? option.yAxis.slice()
    : option.yAxis
      ? [option.yAxis]
      : [];
  const axes: AxisOption[] = [userAxes[0] ? { ...userAxes[0] } : {}];
  let axesTouched = false;

  if (extras.autoPriceRange !== false) {
    // 显式给了就赢过推算（窗口式数据源下 series.data 会被摘掉，只能由应用给）
    const range = extras.priceRange || computePriceRange(seriesList, { padding: extras.pricePadding });
    if (range) {
      axes[0] = withPriceRange(axes[0], range);
      axesTouched = true;
    }
  }

  // 报价小数位：只填没写 formatter 的价格轴（用户自己格式化时不抢）
  const precision = Number(extras.pricePrecision);
  const numberFormat = extras.numberFormat || DEFAULT_NUMBER_FORMAT;
  if (extras.pricePrecision !== undefined && isFinite(precision) && !axes[0].formatter) {
    const digits = Math.min(8, Math.max(0, Math.round(precision)));
    axes[0].formatter = (value: unknown) => numberFormat(Number(value), digits);
    axesTouched = true;
  }

  if (volumeSeries && volumeSource) {
    const axisIndex = volumeAxisIndexOf(volumeConfig || {});
    const volumeRange = computeVolumeRange(collectVolumes(volumeSource, volumeConfig || {}), (volumeConfig || {}).ratio);
    const axis: AxisOption = { ...(userAxes[axisIndex] || {}), show: false, nice: false };
    if (volumeRange) {
      if (axis.min === undefined) axis.min = volumeRange.min;
      if (axis.max === undefined) axis.max = volumeRange.max;
    }
    while (axes.length <= axisIndex) axes.push({});
    axes[axisIndex] = axis;
    axesTouched = true;
  }

  // 用户自己声明的其余轴原样补回
  for (let i = 1; i < userAxes.length; i++) {
    if (axes[i] === undefined) axes[i] = userAxes[i];
  }

  // 只在真的动过轴时才写回去 —— 没写 yAxis 的场景不该凭空多出一个空轴
  if (axesTouched || Array.isArray(option.yAxis)) {
    next.yAxis = Array.isArray(option.yAxis) || axes.length > 1 ? axes : axes[0];
  }

  // ---- 提示框
  const candleOption = seriesList.find(isCandle);
  if (candleOption && (!next.tooltip || !next.tooltip.formatter)) {
    // 默认 `axis` 触发器：整列读数（十字光标到哪一根、抬头就显示哪一根）。
    // 这与引擎自己的默认一致；引擎的 `item` 触发器要求指针正好压在数据图元上，
    // 交易图表里那样会「时有时无」。
    const tooltip: TooltipOption = { trigger: 'axis', ...(next.tooltip || {}) };
    const formatterOptions: OhlcTooltipOptions = {
      seriesOption: candleOption,
      labels: extras.priceLabels,
      pricePrecision: extras.pricePrecision,
      messages: extras.messages,
      numberFormat: extras.numberFormat,
      volumeFormat: extras.volumeFormat,
      volumeSeriesId: volumeSeries ? String(volumeSeries.id) : undefined,
    };
    // ice-chart 把 `tooltip.formatter` 的返回类型声明成了 `string | string[]`，
    // 而运行时支持的还有 `{ title?, rows? }`（`InteractionController` 里那三个分支）。
    // 这里按运行时的真实契约转型，不去动上游的类型声明。
    tooltip.formatter = createOhlcTooltipFormatter(formatterOptions) as unknown as TooltipOption['formatter'];
    next.tooltip = tooltip;
  }

  return { option: next, volumeLinks };
}

export function toTradingOption(option: TradingChartOption, extras: TradingChartExtras = {}): ChartOption {
  return buildTradingOption(option, extras).option;
}

/**
 * 让自动量柱跟随 K 线的 `appendData`：追加一根 K 时，在**同一个 batch** 里把量柱一起追加
 * （`xFrom` 点数始终对齐，类目域不会退回 O(N) 合并；量柱数据也不会停在初始快照上）。
 *
 * 只挂在 `createTradingChart` 产出的实例上（方法替换为实例属性），且仅在源系列带 `id` 时生效。
 * 兼容旧写法：同一 tick 里先推 K、再手动推 `k__volume` 时，量柱末尾已经是同一根 x 且量值相同 →
 * 手动那次视为重复同步直接忽略，不会把量柱推成两倍。
 */
function attachAutoVolumeFollow(chart: ICEChart, links: AutoVolumeLink[]): void {
  if (!links.length) return;
  const original = chart.appendData.bind(chart);
  /** 最近一次自动跟进的量柱（x + 量值）：批内 norm 还没刷新，不能靠读图表状态判重。 */
  const lastAuto = new Map<string, { x: string; value: number | null }>();
  const itemValue = (item: any): number | null => {
    const raw = Array.isArray(item) ? item[1] : item && typeof item === 'object' ? (item.value !== undefined ? item.value : item.y) : item;
    if (raw === undefined || raw === null || raw === '') return null;
    const n = Number(raw);
    return isFinite(n) ? n : null;
  };
  const resolveKey = (seriesIdOrIndex: string | number): string | number => {
    if (typeof seriesIdOrIndex !== 'number') return seriesIdOrIndex;
    const target: any = (chart.getOption().series || [])[seriesIdOrIndex];
    return target && target.id ? String(target.id) : seriesIdOrIndex;
  };
  chart.appendData = ((seriesIdOrIndex: string | number, items: any[], appendOptions?: any) => {
    const key = resolveKey(seriesIdOrIndex);
    const volumeLink = links.find((item) => key === item.volumeId);
    if (volumeLink) {
      const appended = Array.isArray(items) ? items : [];
      const lastItem = appended.length ? appended[appended.length - 1] : undefined;
      const x = lastItem === undefined ? undefined : readCandleX(lastItem, volumeLink.source);
      const seen = lastAuto.get(volumeLink.volumeId);
      // 自动跟随刚追加过同一根（x 与量值都相同的手动同步）→ 忽略，避免重复
      if (seen && x !== undefined && x !== null && seen.x === String(x) && seen.value === itemValue(lastItem)) {
        return chart;
      }
      return original(seriesIdOrIndex, items, appendOptions);
    }
    const link = links.find((item) => key === item.sourceId || (item.sourceName !== undefined && key === item.sourceName));
    if (!link) return original(seriesIdOrIndex, items, appendOptions);
    const appended = Array.isArray(items) ? items : [];
    if (!appended.length) return original(seriesIdOrIndex, items, appendOptions);
    const volumeItems = appended.map((raw) => buildVolumeItem(raw, link.source, link.volume));
    const lastBar = appended[appended.length - 1];
    const lastX = readCandleX(lastBar, link.source);
    if (lastX !== undefined && lastX !== null) {
      lastAuto.set(link.volumeId, { x: String(lastX), value: itemValue(volumeItems[volumeItems.length - 1]) });
    }
    return chart.batch(() => {
      original(seriesIdOrIndex, appended, appendOptions);
      original(link.volumeId, volumeItems, appendOptions);
    });
  }) as ICEChart['appendData'];
}

/**
 * 创建一张交易图表。
 *
 * 内部先注册 `candlestick` 系列（幂等），再按 `toTradingOption` 补齐 option，
 * 最后交给 ice-chart 的 `createChart`。返回的是标准的 `ICEChart` 实例 ——
 * 交互、联动、序列化全部沿用 ice-chart 的既有能力。
 *
 * **自动量柱会跟随 K 线的 `appendData`**：对 K 线源调用 `appendData(id, bars, opts)` 时，
 * 同一批里自动追加 `id__volume`（`maxPoints` 等选项原样带上）。通过 `autoVolume: false`
 * 或 `volume: false` 关掉自动量柱时没有跟随。
 */
export function createTradingChart(
  target: string | HTMLCanvasElement,
  option: TradingChartOption,
  extras: TradingChartExtras = {},
  chartOptions?: ICEChartOptions
): ICEChart {
  registerTradingSeries();
  const options: ICEChartOptions = {
    ...(chartOptions || {}),
    dpr: resolveDpr(chartOptions && chartOptions.dpr !== undefined ? chartOptions.dpr : extras.dpr),
  };
  const built = buildTradingOption(option, extras);
  const chart = createChart(target, built.option as ChartOption, options);
  attachAutoVolumeFollow(chart, built.volumeLinks);
  return chart;
}
