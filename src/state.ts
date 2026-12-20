import type { ChartOption, ICEChart } from '@damoqiongqiu/ice-chart';
import type { Drawing, DrawingDocument } from './drawing';

/**
 * 图表状态快照与布局存储。
 *
 * 底层直接吃上游 0.30.19 的 `chart.toJSON()` / `chart.fromJSONObject()`（option + 视图窗口 +
 * 图例显隐）；本层在其上补一个**交易层信封**：版本号、画线、元数据（品种 / 周期 / 主题 / 语言等）。
 */
export interface ChartSnapshotState {
  version: 1;
  /** 上游快照（ICEChart.toJSON() 的返回值；函数字段已被剥离，还原时用 patch 补）。 */
  chart: Record<string, any>;
  /** 交易层扩展状态。 */
  meta: {
    symbol?: string;
    interval?: string;
    theme?: string;
    language?: string;
    drawings?: DrawingDocument;
    [key: string]: unknown;
  };
}

export interface CaptureChartStateOptions {
  symbol?: string;
  interval?: string;
  theme?: string;
  language?: string;
  drawings?: Drawing[] | DrawingDocument;
  extra?: Record<string, unknown>;
}

export interface ApplyChartStateOptions {
  /** 还原时补回无法 JSON 化的配置（formatter、回调等），按上游 `optionPatch` 语义合并。 */
  patch?: Partial<ChartOption> & { series?: any[] };
  /** 在交易层 meta 上覆盖 / 补充字段（还原后需要重新接数据源时用）。 */
  metaPatch?: Record<string, unknown>;
}

function normalizeDrawings(drawings: Drawing[] | DrawingDocument | undefined): DrawingDocument | undefined {
  if (!drawings) return undefined;
  if (Array.isArray(drawings)) return { version: 2, items: drawings.map((item) => ({ ...item, points: item.points.map((p) => ({ ...p })) })) };
  return { version: 2, items: (drawings.items || []).map((item) => ({ ...item, points: item.points.map((p) => ({ ...p })) })) };
}

/** 抓一份可 JSON 化的状态（画线可传数组或 v2 文档）。 */
export function captureChartState(chart: ICEChart, options: CaptureChartStateOptions = {}): ChartSnapshotState {
  const meta: ChartSnapshotState['meta'] = { ...(options.extra || {}) };
  if (options.symbol !== undefined) meta.symbol = options.symbol;
  if (options.interval !== undefined) meta.interval = options.interval;
  if (options.theme !== undefined) meta.theme = options.theme;
  if (options.language !== undefined) meta.language = options.language;
  const drawings = normalizeDrawings(options.drawings);
  if (drawings) meta.drawings = drawings;
  return { version: 1, chart: chart.toJSON() as Record<string, any>, meta };
}

/** 校验是不是本层吐出的状态。 */
export function isChartState(value: any): value is ChartSnapshotState {
  return !!value && typeof value === 'object' && value.version === 1 && !!value.chart && typeof value.chart === 'object';
}

/**
 * 把状态还原到已有图表实例上（不重建图表）。返回是否成功。
 * 先把快照 JSON 化一遍：调用方传进来的可能是共用对象，避免上游就地改动它。
 */
export function applyChartState(chart: ICEChart, state: ChartSnapshotState, options: ApplyChartStateOptions = {}): boolean {
  if (!isChartState(state)) return false;
  const snapshot = JSON.parse(JSON.stringify(state.chart));
  const restoreOptions: Record<string, unknown> = {};
  if (options.patch) restoreOptions.optionPatch = options.patch;
  try {
    (chart as any).fromJSONObject(snapshot, restoreOptions);
    return true;
  } catch (error) {
    return false;
  }
}

/** 深拷贝一份状态（存盘 / 放进布局之前消掉引用共享）。 */
export function cloneChartState(state: ChartSnapshotState): ChartSnapshotState {
  return JSON.parse(JSON.stringify(state));
}

// ---------------------------------------------------------------------------------------------
// 布局存储
// ---------------------------------------------------------------------------------------------

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ChartLayoutState {
  version: 1;
  name?: string;
  savedAt?: number;
  /** 各图状态（按格子顺序）。 */
  charts: ChartSnapshotState[];
  grid?: { rows: number; cols: number };
  meta?: Record<string, unknown>;
}

export interface LayoutStore {
  save(name: string, layout: Omit<ChartLayoutState, 'version' | 'name' | 'savedAt'>, storage?: KeyValueStorage | null): ChartLayoutState | null;
  load(name: string): ChartLayoutState | null;
  list(): string[];
  remove(name: string): boolean;
  clear(): void;
}

const LAYOUT_KEY = 'ice-trading-chart:layouts';
const LAYOUT_VERSION = 1;

/** 布局存储：默认 localStorage；无 DOM 环境 / 注入 store 时走内存。 */
export function createLayoutStore(storage?: KeyValueStorage | null, key: string = LAYOUT_KEY): LayoutStore {
  const backend = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  let memory: string | null = null;
  const read = () => (backend ? backend.getItem(key) : memory);
  const write = (value: string) => (backend ? backend.setItem(key, value) : (memory = value));
  const removeRaw = () => (backend ? backend.removeItem(key) : (memory = null));

  const parse = (): Record<string, ChartLayoutState> => {
    try {
      const raw = read();
      if (!raw) return {};
      const data = JSON.parse(raw);
      if (!data || data.version !== 1 || typeof data.items !== 'object' || !data.items) return {};
      return data.items as Record<string, ChartLayoutState>;
    } catch (error) {
      return {};
    }
  };
  const persist = (items: Record<string, ChartLayoutState>) => write(JSON.stringify({ version: 1, items }));

  return {
    save(name, layout, override) {
      const trimmed = String(name || '').trim();
      if (!trimmed) return null;
      const isCustomStorage = override && override !== backend;
      const item: ChartLayoutState = JSON.parse(
        JSON.stringify({
          version: LAYOUT_VERSION,
          name: trimmed,
          savedAt: Date.now(),
          charts: layout.charts || [],
          grid: layout.grid,
          meta: layout.meta,
        })
      );
      if (isCustomStorage) {
        // 覆盖一个外部/临时存储：只在那个存储里写（测试 / 导出文件场景）
        try {
          const raw = override!.getItem(key);
          const data = raw ? JSON.parse(raw) : {};
          const items = data && data.version === 1 && data.items ? data.items : {};
          items[trimmed] = item;
          override!.setItem(key, JSON.stringify({ version: 1, items }));
        } catch (error) {
          return null;
        }
        return item;
      }
      const items = parse();
      items[trimmed] = item;
      persist(items);
      return item;
    },
    load(name) {
      const found = parse()[String(name || '').trim()];
      return found ? (JSON.parse(JSON.stringify(found)) as ChartLayoutState) : null;
    },
    list() {
      return Object.keys(parse()).sort();
    },
    remove(name) {
      const items = parse();
      const trimmed = String(name || '').trim();
      if (!(trimmed in items)) return false;
      delete items[trimmed];
      persist(items);
      return true;
    },
    clear() {
      removeRaw();
    },
  };
}
