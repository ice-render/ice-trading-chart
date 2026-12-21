import type { SeriesOption } from '@damoqiongqiu/ice-chart';
import { readOhlc } from '../ohlc';
import { readVolume } from '../volume';
import { resolveCandleStyle } from '../series/CandlestickSeries';
import type { TradingSeriesOption } from '../types';
import type { TerminalMessages } from '../messages';
import { derivedVirtual, xFromOf, xSeries } from './series';
import { getIndicator, listIndicators } from './registry';
import './builtin';
import type {
  IndicatorDescriptor,
  IndicatorInput,
  IndicatorOutput,
  IndicatorParamSpec,
  IndicatorParams,
  IndicatorParamValue,
  IndicatorSeriesSpec,
} from './types';

/** 控制器里的一条指标实例。 */
export interface IndicatorInstance {
  /** 实例唯一 id（同一指标可挂多份）。 */
  uid: string;
  /** 指标描述符 id。 */
  id: string;
  /** 已归一化的参数。 */
  params: IndicatorParams;
  visible: boolean;
  /** 副图指标挂到哪一块 pane；叠加指标为 null。 */
  paneId: string | null;
}

export interface IndicatorControllerState {
  instances: IndicatorInstance[];
  version: number;
}

export interface IndicatorControllerOptions {
  /** 指标数据源：**只喂真实 K**（不要带未来空位）。 */
  getCandles: () => TradingSeriesOption | undefined;
  /**
   * 可见窗口的数据（可选）：副图轴域按它算，避免远景把量程压扁
   * （MACD 的对称轴域就是这条）。
   */
  getVisibleCandles?: () => TradingSeriesOption | undefined;
  /** 文案目录（保留给后续带多语言名称的指标）。 */
  messages?: Partial<TerminalMessages> | 'zh' | 'en';
  upColor?: string | (() => string);
  downColor?: string | (() => string);
  palette?: string[];
  /** 状态变化回调（增删 / 显隐 / 切参）。宿主在这里刷新图表与工具条。 */
  onChange?: (state: IndicatorControllerState) => void;
}

export interface IndicatorPaneBuild {
  series: SeriesOption[];
  annotation?: { lines: Array<Record<string, unknown>> };
  axis?: { min?: number; max?: number };
}

export interface IndicatorController {
  add(id: string, options?: { params?: Partial<IndicatorParams>; visible?: boolean; paneId?: string | null }): IndicatorInstance | null;
  remove(uidOrId: string): boolean;
  /** 开/关某指标；缺省取反。返回操作后该指标是否处于激活状态。 */
  toggle(id: string, next?: boolean): boolean;
  has(id: string): boolean;
  isActive(id: string): boolean;
  setVisible(uidOrId: string, visible: boolean): boolean;
  setParams(uidOrId: string, params: Partial<IndicatorParams>): boolean;
  getParams(uidOrId: string): IndicatorParams | null;
  get(uidOrId: string): IndicatorInstance | null;
  list(): IndicatorInstance[];
  state(): IndicatorControllerState;
  /** 主图叠加系列的 option 片段。 */
  overlaySeries(): SeriesOption[];
  /** 某块副图上可见指标的系列。 */
  paneSeries(paneId?: string): SeriesOption[];
  /** 某块副图的标注线（参考线）。 */
  paneAnnotation(paneId?: string): { lines: Array<Record<string, unknown>> } | undefined;
  /** 某块副图的轴域（固定或按数据算）。 */
  paneAxis(paneId?: string): { min?: number; max?: number } | undefined;
  /** 一次性拿某块副图的三件套（series / annotation / axis）。 */
  paneBuild(paneId?: string): IndicatorPaneBuild;
  /** 某个实例当前的输出（图例读数 / 测试用）。 */
  resultOf(uid: string): IndicatorOutput | null;
  subscribe(listener: (state: IndicatorControllerState) => void): () => void;
  destroy(): void;
}

const DEFAULT_PALETTE = ['#f5a524', '#3b82f6', '#a78bfa', '#22c55e', '#ec4899'];
const DEFAULT_PANE_ID = 'indicator';

let instanceSeq = 0;

function cloneParams(params: IndicatorParams): IndicatorParams {
  const out: IndicatorParams = {};
  for (const key of Object.keys(params)) {
    const value = params[key];
    out[key] = Array.isArray(value) ? value.slice() : value;
  }
  return out;
}

function cloneInstance(instance: IndicatorInstance): IndicatorInstance {
  return { ...instance, params: cloneParams(instance.params) };
}

/** 按描述符的参数表补齐缺省值并做轻校验（非法值回退到当前值）。 */
export function resolveIndicatorParams(
  descriptor: IndicatorDescriptor,
  patch?: Partial<IndicatorParams>,
  base?: IndicatorParams
): IndicatorParams {
  const out: IndicatorParams = base ? cloneParams(base) : defaultIndicatorParams(descriptor);
  if (!patch) return out;
  for (const spec of descriptor.params) {
    if (!(spec.id in patch)) continue;
    const value = coerceParam(spec, patch[spec.id]);
    if (value !== undefined) out[spec.id] = value;
  }
  return out;
}

export function defaultIndicatorParams(descriptor: IndicatorDescriptor): IndicatorParams {
  const out: IndicatorParams = {};
  for (const spec of descriptor.params) {
    out[spec.id] = Array.isArray(spec.default) ? spec.default.slice() : spec.default;
  }
  return out;
}

function coerceParam(spec: IndicatorParamSpec, raw: IndicatorParamValue | undefined): IndicatorParamValue | undefined {
  if (raw === undefined) return undefined;
  if (spec.type === 'boolean') return !!raw;
  if (spec.type === 'select') {
    const value = String(raw);
    if (spec.options && spec.options.length && !spec.options.some((option) => option.value === value)) return undefined;
    return value;
  }
  if (spec.type === 'numbers') {
    const list = Array.isArray(raw)
      ? raw.map(Number)
      : String(raw)
          .split(/[,\s]+/)
          .filter(Boolean)
          .map(Number);
    const clean = list
      .filter((value) => isFinite(value) && value > 0)
      .map((value) => {
        let next = spec.integer === false ? value : Math.floor(value);
        if (spec.min !== undefined) next = Math.max(spec.min, next);
        if (spec.max !== undefined) next = Math.min(spec.max, next);
        return next;
      });
    return clean.length ? clean : undefined;
  }
  // number
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!isFinite(value)) return undefined;
  const next = spec.integer ? Math.floor(value) : value;
  // 越界一律拒绝（回退旧值），不做静默夹取 —— 用户填 0 周期就该看到窗口没变，而不是偷偷变成 1
  if (spec.min !== undefined && next < spec.min) return undefined;
  if (spec.max !== undefined && next > spec.max) return undefined;
  if (spec.min === undefined && next <= 0) return undefined;
  return next;
}

/**
 * 把 K 线系列读成**按列**的指标输入（开放/最高/最低/收盘/量/类目 x）。
 */
export function buildIndicatorInput(candles: TradingSeriesOption | undefined): IndicatorInput {
  if (!candles || !Array.isArray(candles.data) || !candles.data.length) {
    return { count: 0, open: [], high: [], low: [], close: [], volume: [], x: [] };
  }
  const n = candles.data.length;
  const open = new Array<number>(n);
  const high = new Array<number>(n);
  const low = new Array<number>(n);
  const close = new Array<number>(n);
  const volume: Array<number | null> = new Array(n);
  const x = xSeries(candles);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const raw = candles.data[i];
    const ohlc = readOhlc(raw, candles);
    if (ohlc) {
      open[i] = ohlc[0];
      close[i] = ohlc[1];
      low[i] = ohlc[2];
      high[i] = ohlc[3];
      last = ohlc[1];
    } else {
      // 读不出的位置沿用上一个收盘（与 closeSeries 同一口径），不让指标出现 NaN
      open[i] = last;
      close[i] = last;
      low[i] = last;
      high[i] = last;
    }
    volume[i] = readVolume(raw);
  }
  return { count: n, open, high, low, close, volume, x };
}

function pickColor(
  spec: IndicatorSeriesSpec,
  palette: string[],
  up: string,
  down: string
): string | undefined {
  if (spec.color) return spec.color;
  if (spec.colorKey) {
    const map: Record<string, string> = {
      up,
      down,
      neutral: '#94a3b8',
      accent: '#f5a524',
      cool: '#3b82f6',
      violet: '#a78bfa',
      warm: '#ec4899',
    };
    return map[spec.colorKey];
  }
  if (spec.paletteIndex !== undefined) return palette[spec.paletteIndex % palette.length];
  return undefined;
}

function resolveAxisRange(
  descriptor: IndicatorDescriptor,
  output: IndicatorOutput
): { min?: number; max?: number } | undefined {
  if (output.axis && (output.axis.min !== undefined || output.axis.max !== undefined)) {
    return { ...output.axis };
  }
  const axis = descriptor.axis;
  if (!axis) return undefined;
  if (axis.min !== undefined && axis.max !== undefined) return { min: axis.min, max: axis.max };

  let dataMin = Infinity;
  let dataMax = -Infinity;
  for (const spec of output.series) {
    for (const value of spec.data) {
      if (value === null || !isFinite(value)) continue;
      if (value < dataMin) dataMin = value;
      if (value > dataMax) dataMax = value;
    }
  }
  if (!isFinite(dataMin) || !isFinite(dataMax)) return undefined;

  if (axis.symmetricZero) {
    const peak = Math.max(Math.abs(dataMin), Math.abs(dataMax));
    if (!peak) return undefined;
    const span = peak * (1 + (axis.padding ?? 0.25));
    return { min: -span, max: span };
  }
  let lo = axis.includeZero ? Math.min(0, dataMin) : dataMin;
  let hi = axis.includeZero ? Math.max(0, dataMax) : dataMax;
  const pad = axis.padding ?? 0;
  if (pad > 0) {
    const span = hi - lo || Math.abs(hi) || 1;
    lo -= span * pad;
    hi += span * pad;
  }
  return {
    min: axis.min !== undefined ? axis.min : lo,
    max: axis.max !== undefined ? axis.max : hi,
  };
}

/**
 * 数据快照的廉价校验：把每行 OHLCV 加进两个累加和，再抽 8 行 x 拼成字符串。
 * 用途：当「行对象引用全都没变」时识别原地改了字段（例如直接把最后一根的 `c` 改掉），
 * 避免缓存返回旧结果。10k 行实测 ~0.1ms 量级（无对象分配、无 imul 依赖链）。
 */
function rowsChecksum(candles: TradingSeriesOption, rows: any[]): { checksum: number; xSample: string } {
  const n = rows.length;
  const openField = candles.openField;
  const closeField = candles.closeField;
  const lowField = candles.lowField;
  const highField = candles.highField;
  const xField = candles.xField || 'x';
  let s1 = 0;
  let s2 = 0;
  const step = Math.max(1, Math.floor(n / 8));
  let xSample = '';
  for (let i = 0; i < n; i++) {
    const raw = rows[i];
    let o: any;
    let c: any;
    let l: any;
    let h: any;
    let v: any;
    let x: any;
    if (Array.isArray(raw)) {
      o = raw[0];
      c = raw[1];
      l = raw[2];
      h = raw[3];
      v = undefined;
      x = i;
    } else if (raw && typeof raw === 'object') {
      o = openField && raw[openField] !== undefined ? raw[openField] : raw.open !== undefined ? raw.open : raw.o;
      c = closeField && raw[closeField] !== undefined ? raw[closeField] : raw.close !== undefined ? raw.close : raw.c;
      l = lowField && raw[lowField] !== undefined ? raw[lowField] : raw.low !== undefined ? raw.low : raw.l;
      h = highField && raw[highField] !== undefined ? raw[highField] : raw.high !== undefined ? raw.high : raw.h;
      v = raw.v !== undefined ? raw.v : raw.volume;
      x = raw[xField] !== undefined ? raw[xField] : raw.name !== undefined ? raw.name : i;
    } else {
      continue;
    }
    const no = typeof o === 'number' ? o : o === null || o === undefined || o === '' ? 0.123456789 : Number(o) || 0;
    const nc = typeof c === 'number' ? c : c === null || c === undefined || c === '' ? 0.234567891 : Number(c) || 0;
    const nl = typeof l === 'number' ? l : l === null || l === undefined || l === '' ? 0.345678912 : Number(l) || 0;
    const nh = typeof h === 'number' ? h : h === null || h === undefined || h === '' ? 0.456789123 : Number(h) || 0;
    const nv = typeof v === 'number' ? v : v === null || v === undefined || v === '' ? 0.567891234 : Number(v) || 0;
    s1 += no * 1.13 + nc * 1.71 + nl * 2.37 + nh * 3.19 + nv * 4.43;
    s2 += no * no * 0.31 + nc * nc * 0.57 + nl * nl * 0.79 + nh * nh * 1.03 + nv * nv * 1.29;
    if (i % step === 0) xSample += String(x) + '|';
  }
  return { checksum: s1 * 1e6 + s2, xSample };
}

/**
 * 指标控制器：管理实例、参数与按需生成的 series option。
 *
 * 控制器**不直接改图表**，只把系列 / 标注 / 轴域按需算出来；宿主把它接进 option getter，
 * 在 `onChange` 里刷新图表与工具条（与现有 `PaneStack.refresh()` 的取值函数模型一致）。
 */
export function createIndicatorController(options: IndicatorControllerOptions): IndicatorController {
  const opts = options;
  let instances: IndicatorInstance[] = [];
  let version = 0;
  const listeners = new Set<(state: IndicatorControllerState) => void>();

  /**
   * 计算缓存（2026-12-21）：
   * - `sourceSnapshots`：按「行对象引用数组 + 轻量字段校验」识别同一份数据快照 → 复用
   *   `buildIndicatorInput` 结果（10k 根 × 6 列数组的物化只做一次）；
   * - `builtCache`：`uid|快照 key` → 指标输出（同一帧里 paneBuild 的 series / annotation / paneAxis
   *   与 resultOf 共用一份输出，不再各算一遍）。
   * 二者都是**派生缓存**；任何实例 / 参数 / 显隐变更（都会走 `notify()`）与 `destroy()` 时清空。
   * 数据变更识别：行对象被替换 / 增删（引用数组变化）或行字段原地改动（校验和变化）都会命中新快照。
   */
  interface SourceSnapshot {
    length: number;
    refs: unknown[];
    checksum: number;
    xSample: string;
    key: string;
    input: IndicatorInput;
  }
  let sourceSeq = 0;
  const sourceSnapshots: SourceSnapshot[] = [];
  const builtCache = new Map<string, { descriptor: IndicatorDescriptor; input: IndicatorInput; output: IndicatorOutput }>();
  const invalidateCaches = () => {
    sourceSnapshots.length = 0;
    builtCache.clear();
  };
  const prepareSource = (candles: TradingSeriesOption | undefined): { key: string; input: IndicatorInput } => {
    const rows = candles && Array.isArray(candles.data) ? (candles.data as any[]) : null;
    if (!rows || !rows.length) {
      return { key: 'empty', input: buildIndicatorInput(candles) };
    }
    const n = rows.length;
    for (let s = 0; s < sourceSnapshots.length; s++) {
      const snap = sourceSnapshots[s];
      if (snap.length !== n) continue;
      const refs = snap.refs;
      let sameRefs = true;
      for (let i = 0; i < n; i++) {
        if (refs[i] !== rows[i]) {
          sameRefs = false;
          break;
        }
      }
      if (!sameRefs) continue;
      const sig = rowsChecksum(candles as TradingSeriesOption, rows);
      if (sig.checksum === snap.checksum && sig.xSample === snap.xSample) {
        // 提到最近使用：把命中的快照挪到末尾，避免多视图交替时被 FIFO 淘汰
        if (s !== sourceSnapshots.length - 1) {
          sourceSnapshots.splice(s, 1);
          sourceSnapshots.push(snap);
        }
        return { key: snap.key, input: snap.input };
      }
    }
    const key = `s${++sourceSeq}`;
    const input = buildIndicatorInput(candles);
    const sig = rowsChecksum(candles as TradingSeriesOption, rows);
    const refs = new Array(n);
    for (let i = 0; i < n; i++) refs[i] = rows[i];
    const snap: SourceSnapshot = { length: n, refs, checksum: sig.checksum, xSample: sig.xSample, key, input };
    if (sourceSnapshots.length >= 4) sourceSnapshots.shift();
    sourceSnapshots.push(snap);
    return { key, input };
  };

  const palette = () => (opts.palette && opts.palette.length ? opts.palette : DEFAULT_PALETTE);
  const upColor = (candles?: TradingSeriesOption | undefined): string => {
    if (typeof opts.upColor === 'function') return opts.upColor();
    if (typeof opts.upColor === 'string') return opts.upColor;
    return resolveCandleStyle(candles).upColor;
  };
  const downColor = (candles?: TradingSeriesOption | undefined): string => {
    if (typeof opts.downColor === 'function') return opts.downColor();
    if (typeof opts.downColor === 'string') return opts.downColor;
    return resolveCandleStyle(candles).downColor;
  };

  const state = (): IndicatorControllerState => ({ instances: instances.map(cloneInstance), version });

  const notify = () => {
    version++;
    invalidateCaches();
    const snapshot = state();
    if (opts.onChange) opts.onChange(snapshot);
    for (const listener of Array.from(listeners)) listener(snapshot);
  };

  const matches = (instance: IndicatorInstance, uidOrId: string) => instance.uid === uidOrId || instance.id === uidOrId;

  const findOne = (uidOrId: string): IndicatorInstance | null =>
    instances.find((instance) => instance.uid === uidOrId) || instances.find((instance) => instance.id === uidOrId) || null;

  const descriptorOf = (instance: IndicatorInstance): IndicatorDescriptor | null => getIndicator(instance.id);

  const computeInstance = (
    instance: IndicatorInstance,
    source: { key: string; input: IndicatorInput }
  ): { descriptor: IndicatorDescriptor; input: IndicatorInput; output: IndicatorOutput } | null => {
    const descriptor = descriptorOf(instance);
    if (!descriptor) return null;
    const cacheKey = `${instance.uid}|${source.key}`;
    const hit = builtCache.get(cacheKey);
    if (hit && hit.descriptor === descriptor) return hit;
    const output = descriptor.compute(source.input, cloneParams(instance.params));
    const built = { descriptor, input: source.input, output };
    if (builtCache.size >= 64) builtCache.clear();
    builtCache.set(cacheKey, built);
    return built;
  };

  const seriesFor = (
    instance: IndicatorInstance,
    candles: TradingSeriesOption | undefined,
    built: { descriptor: IndicatorDescriptor; input: IndicatorInput; output: IndicatorOutput }
  ): SeriesOption[] => {
    if (!candles || !Array.isArray(candles.data) || !candles.data.length) return [];
    const { input, output } = built;
    const pal = palette();
    const up = upColor(candles);
    const down = downColor(candles);
    const baseId = `${candles.id || 'k'}__${instance.uid}`;
    const axisIndex = Number((candles as any).yAxisIndex) || 0;
    const out: SeriesOption[] = [];

    output.series.forEach((spec) => {
      if (!spec || !Array.isArray(spec.data)) return;
      const color = pickColor(spec, pal, up, down);
      const isHistogram = spec.style === 'histogram';
      const isScatter = spec.style === 'scatter';
      const type = isHistogram ? 'bar' : spec.style === 'area' ? 'area' : isScatter ? 'scatter' : 'line';
      let data: any[];
      const xs = input.x;
      if (isHistogram && spec.colorBySign) {
        data = xs.map((x, i) => {
          const value = spec.data[i] === undefined ? null : spec.data[i];
          return { x, y: value, color: (value ?? 0) >= 0 ? up : down };
        });
      } else {
        // 直接吃 `input.x`（`buildIndicatorInput` 已物化一次 x 数组）：不再每条线各跑一遍
        // `seriesData → xSeries → data.map`（BOLL 三条线就是 3 遍 10k 行映射）。
        data = new Array(xs.length);
        for (let i = 0; i < xs.length; i++) {
          const value = spec.data[i];
          data[i] = { x: xs[i], y: value === null ? null : value };
        }
      }
      const option: Record<string, unknown> = {
        id: `${baseId}__${spec.key}`,
        type,
        name: spec.label,
        data,
        virtual: derivedVirtual(candles, data.length),
        xFrom: xFromOf(candles, data.length),
      };
      if (built.descriptor.kind === 'overlay') option.yAxisIndex = axisIndex;
      if (isHistogram) {
        option.barWidth = spec.barWidth === undefined ? 0.5 : spec.barWidth;
      } else if (isScatter) {
        if (color) option.color = color;
      } else {
        option.lineWidth = spec.lineWidth === undefined ? 1.2 : spec.lineWidth;
        option.lineDash = spec.dashed ? [4, 3] : undefined;
        if (color) option.color = color;
        if (spec.style === 'area') option.areaOpacity = 0.18;
      }
      out.push(option as unknown as SeriesOption);
    });
    return out;
  };

  const instancesFor = (predicate: (instance: IndicatorInstance, descriptor: IndicatorDescriptor) => boolean) => {
    const out: Array<{ instance: IndicatorInstance; descriptor: IndicatorDescriptor }> = [];
    for (const instance of instances) {
      const descriptor = descriptorOf(instance);
      if (descriptor && predicate(instance, descriptor)) out.push({ instance, descriptor });
    }
    return out;
  };

  const paneInstances = (paneId: string) =>
    instancesFor(
      (instance, descriptor) => instance.visible && descriptor.kind === 'pane' && (instance.paneId || DEFAULT_PANE_ID) === paneId
    );

  const annotationsFrom = (
    selected: Array<{ instance: IndicatorInstance; descriptor: IndicatorDescriptor }>,
    source: { key: string; input: IndicatorInput }
  ): { lines: Array<Record<string, unknown>> } | undefined => {
    const lines: Array<Record<string, unknown>> = [];
    for (const { instance } of selected) {
      const built = computeInstance(instance, source);
      if (!built) continue;
      for (const guide of built.output.guides || []) {
        const item = typeof guide === 'number' ? { value: guide } : guide;
        lines.push({
          axis: 'y',
          value: item.value,
          dashed: item.dashed !== false,
          color: item.color || 'rgba(138,151,166,0.45)',
          lineWidth: item.lineWidth === undefined ? 1 : item.lineWidth,
        });
      }
    }
    return lines.length ? { lines } : undefined;
  };

  const annotationsFor = (paneId: string): { lines: Array<Record<string, unknown>> } | undefined => {
    const selected = paneInstances(paneId);
    if (!selected.length) return undefined;
    return annotationsFrom(selected, prepareSource(opts.getCandles()));
  };

  const axisFor = (
    selected: Array<{ instance: IndicatorInstance; descriptor: IndicatorDescriptor }>
  ): { min?: number; max?: number } | undefined => {
    if (!selected.length) return undefined;
    const fullCandles = opts.getCandles();
    const visible = opts.getVisibleCandles ? opts.getVisibleCandles() : undefined;
    const sourceCandles = visible && Array.isArray(visible.data) && visible.data.length ? visible : fullCandles;
    const source = prepareSource(sourceCandles);
    let min: number | undefined;
    let max: number | undefined;
    for (const { instance, descriptor } of selected) {
      const built = computeInstance(instance, source);
      if (!built) continue;
      const range = resolveAxisRange(descriptor, built.output);
      if (!range) continue;
      if (range.min !== undefined) min = min === undefined ? range.min : Math.min(min, range.min);
      if (range.max !== undefined) max = max === undefined ? range.max : Math.max(max, range.max);
    }
    if (min === undefined && max === undefined) return undefined;
    return { min, max };
  };

  const paneAxis = (paneId: string): { min?: number; max?: number } | undefined => axisFor(paneInstances(paneId));

  const buildPane = (paneId: string): IndicatorPaneBuild => {
    const selected = paneInstances(paneId);
    if (!selected.length) return { series: [] };
    const candles = opts.getCandles();
    const source = prepareSource(candles);
    const series: SeriesOption[] = [];
    for (const { instance } of selected) {
      const built = computeInstance(instance, source);
      if (built) series.push(...seriesFor(instance, candles, built));
    }
    const result: IndicatorPaneBuild = { series };
    const annotation = annotationsFrom(selected, source);
    if (annotation) result.annotation = annotation;
    const axis = axisFor(selected);
    if (axis) result.axis = axis;
    return result;
  };

  const controller: IndicatorController = {
    add(id, addOptions = {}) {
      const descriptor = getIndicator(id);
      if (!descriptor) return null;
      const paneId =
        addOptions.paneId !== undefined
          ? addOptions.paneId
          : descriptor.kind === 'pane'
            ? DEFAULT_PANE_ID
            : null;
      const instance: IndicatorInstance = {
        uid: `ind-${++instanceSeq}`,
        id,
        params: resolveIndicatorParams(descriptor, addOptions.params),
        visible: addOptions.visible !== false,
        paneId,
      };
      instances.push(instance);
      notify();
      return cloneInstance(instance);
    },

    remove(uidOrId) {
      const before = instances.length;
      instances = instances.filter((instance) => !matches(instance, uidOrId));
      if (instances.length === before) return false;
      notify();
      return true;
    },

    toggle(id, next) {
      const descriptor = getIndicator(id);
      if (!descriptor) return false;
      const active = controller.isActive(id);
      const desired = next === undefined ? !active : !!next;
      if (desired) {
        const existing = instances.find((instance) => instance.id === id);
        if (existing) {
          if (!existing.visible) {
            existing.visible = true;
            notify();
          }
          return true;
        }
        return controller.add(id) !== null;
      }
      let changed = false;
      for (const instance of instances) {
        if (instance.id === id && instance.visible) {
          instance.visible = false;
          changed = true;
        }
      }
      if (changed) notify();
      return false;
    },

    has(id) {
      return instances.some((instance) => instance.id === id);
    },

    isActive(id) {
      return instances.some((instance) => instance.id === id && instance.visible);
    },

    setVisible(uidOrId, visible) {
      const targets = instances.filter((instance) => matches(instance, uidOrId));
      if (!targets.length) return false;
      let changed = false;
      for (const instance of targets) {
        if (instance.visible !== !!visible) {
          instance.visible = !!visible;
          changed = true;
        }
      }
      if (changed) notify();
      return true;
    },

    setParams(uidOrId, params) {
      const targets = instances.filter((instance) => matches(instance, uidOrId));
      if (!targets.length) return false;
      let changed = false;
      for (const instance of targets) {
        const descriptor = descriptorOf(instance);
        if (!descriptor) continue;
        const next = resolveIndicatorParams(descriptor, params, instance.params);
        if (JSON.stringify(next) !== JSON.stringify(instance.params)) {
          instance.params = next;
          changed = true;
        }
      }
      if (changed) notify();
      return true;
    },

    getParams(uidOrId) {
      const instance = findOne(uidOrId);
      return instance ? cloneParams(instance.params) : null;
    },

    get(uidOrId) {
      const instance = findOne(uidOrId);
      return instance ? cloneInstance(instance) : null;
    },

    list() {
      return instances.map(cloneInstance);
    },

    state,

    overlaySeries() {
      const candles = opts.getCandles();
      if (!candles || !Array.isArray(candles.data) || !candles.data.length) return [];
      const source = prepareSource(candles);
      const series: SeriesOption[] = [];
      const selected = instancesFor(
        (instance, descriptor) => instance.visible && descriptor.kind === 'overlay'
      );
      for (const { instance } of selected) {
        const built = computeInstance(instance, source);
        if (built) series.push(...seriesFor(instance, candles, built));
      }
      return series;
    },

    paneSeries(paneId = DEFAULT_PANE_ID) {
      const result = buildPane(paneId);
      return result.series;
    },

    paneAnnotation(paneId = DEFAULT_PANE_ID) {
      return annotationsFor(paneId);
    },

    paneAxis,

    paneBuild: buildPane,

    resultOf(uid) {
      const instance = instances.find((item) => item.uid === uid);
      if (!instance) return null;
      const built = computeInstance(instance, prepareSource(opts.getCandles()));
      return built ? built.output : null;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    destroy() {
      listeners.clear();
      instances = [];
      invalidateCaches();
      version++;
    },
  };

  return controller;
}

/** 已注册指标清单（给选择器 / 工具条用）。 */
export function listIndicatorDescriptors(): IndicatorDescriptor[] {
  return listIndicators();
}
