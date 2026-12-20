import type { SeriesOption } from '@damoqiongqiu/ice-chart';
import { readOhlc } from '../ohlc';
import { readVolume } from '../volume';
import { resolveCandleStyle } from '../series/CandlestickSeries';
import type { TradingSeriesOption } from '../types';
import type { TerminalMessages } from '../messages';
import { derivedVirtual, seriesData, xFromOf, xSeries } from './series';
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
    candles: TradingSeriesOption | undefined,
    input?: IndicatorInput
  ): { descriptor: IndicatorDescriptor; input: IndicatorInput; output: IndicatorOutput } | null => {
    const descriptor = descriptorOf(instance);
    if (!descriptor) return null;
    const builtInput = input || buildIndicatorInput(candles);
    const output = descriptor.compute(builtInput, cloneParams(instance.params));
    return { descriptor, input: builtInput, output };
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
      if (isHistogram && spec.colorBySign) {
        data = input.x.map((x, i) => {
          const value = spec.data[i] === undefined ? null : spec.data[i];
          return { x, y: value, color: (value ?? 0) >= 0 ? up : down };
        });
      } else {
        data = seriesData(candles, spec.data) as any[];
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

  const annotationsFor = (paneId: string): { lines: Array<Record<string, unknown>> } | undefined => {
    const selected = paneInstances(paneId);
    if (!selected.length) return undefined;
    const candles = opts.getCandles();
    const input = buildIndicatorInput(candles);
    const lines: Array<Record<string, unknown>> = [];
    for (const { instance } of selected) {
      const built = computeInstance(instance, candles, input);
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

  const buildPane = (paneId: string): IndicatorPaneBuild => {
    const selected = paneInstances(paneId);
    if (!selected.length) return { series: [] };
    const candles = opts.getCandles();
    const input = buildIndicatorInput(candles);
    const series: SeriesOption[] = [];
    for (const { instance } of selected) {
      const built = computeInstance(instance, candles, input);
      if (built) series.push(...seriesFor(instance, candles, built));
    }
    const result: IndicatorPaneBuild = { series };
    const annotation = annotationsFor(paneId);
    if (annotation) result.annotation = annotation;
    const axis = paneAxis(paneId);
    if (axis) result.axis = axis;
    return result;
  };

  const paneAxis = (paneId: string): { min?: number; max?: number } | undefined => {
    const selected = paneInstances(paneId);
    if (!selected.length) return undefined;
    const fullCandles = opts.getCandles();
    const visible = opts.getVisibleCandles ? opts.getVisibleCandles() : undefined;
    const source = visible && Array.isArray(visible.data) && visible.data.length ? visible : fullCandles;
    const input = buildIndicatorInput(source);
    let min: number | undefined;
    let max: number | undefined;
    for (const { instance, descriptor } of selected) {
      const built = computeInstance(instance, source, input);
      if (!built) continue;
      const range = resolveAxisRange(descriptor, built.output);
      if (!range) continue;
      if (range.min !== undefined) min = min === undefined ? range.min : Math.min(min, range.min);
      if (range.max !== undefined) max = max === undefined ? range.max : Math.max(max, range.max);
    }
    if (min === undefined && max === undefined) return undefined;
    return { min, max };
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
      const input = buildIndicatorInput(candles);
      const series: SeriesOption[] = [];
      const selected = instancesFor(
        (instance, descriptor) => instance.visible && descriptor.kind === 'overlay'
      );
      for (const { instance } of selected) {
        const built = computeInstance(instance, candles, input);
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
      const built = computeInstance(instance, opts.getCandles());
      return built ? built.output : null;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    destroy() {
      listeners.clear();
      instances = [];
      version++;
    },
  };

  return controller;
}

/** 已注册指标清单（给选择器 / 工具条用）。 */
export function listIndicatorDescriptors(): IndicatorDescriptor[] {
  return listIndicators();
}
