import { linkCharts } from '@damoqiongqiu/ice-chart';
import type { ChartLinkHandle, ICEChart } from '@damoqiongqiu/ice-chart';
import { createTradingChart } from './chart';
import type { TradingChartExtras } from './chart';
import type { TradingChartOption } from './types';

/**
 * 多图网格布局：1 / 2 / 3 / 4 / 6 / 8 格；每格一个独立交易图表，默认按时间轴联动
 * （`linkCharts` 的 `axis:'x'` 同时带悬停 / 缩放联动）。
 */

export type GridPreset = '1' | '2' | '3' | '4' | '6' | '8';

const PRESETS: Record<GridPreset, { rows: number; cols: number }> = {
  '1': { rows: 1, cols: 1 },
  '2': { rows: 1, cols: 2 },
  '3': { rows: 1, cols: 3 },
  '4': { rows: 2, cols: 2 },
  '6': { rows: 2, cols: 3 },
  '8': { rows: 2, cols: 4 },
};

export function gridDims(preset: GridPreset | string): { rows: number; cols: number } {
  const found = PRESETS[preset as GridPreset];
  return found ? { ...found } : { rows: 1, cols: 1 };
}

export interface ChartCellSpec {
  id?: string;
  /** 延迟求值：每格的数据源 / option 可以是各自独立的。 */
  option: () => TradingChartOption;
  extras?: TradingChartExtras;
}

export interface ChartLayoutOptions {
  container: HTMLElement;
  preset?: GridPreset;
  rows?: number;
  cols?: number;
  gap?: number;
  cells: ChartCellSpec[];
  /** 是否按时间轴联动（默认 true）。 */
  sync?: boolean;
  /** 测试 / 无布局环境下的固定单格尺寸（不给则读 holder 的实际尺寸）。 */
  cellWidth?: number;
  cellHeight?: number;
}

export interface ChartLayoutHandle {
  readonly charts: ICEChart[];
  readonly ids: string[];
  chartOf(id: string): ICEChart | null;
  holderOf(id: string): HTMLElement | null;
  /** 改网格维度（例如 1 图 ↔ 4 图）并重排。 */
  setGrid(rows: number, cols: number): void;
  /** 应用预设布局（'1' | '2' | '3' | '4' | '6' | '8'）。 */
  setPreset(preset: GridPreset): void;
  dims(): { rows: number; cols: number };
  /** 把指定图（默认第一张）的可见时间窗口同步到其余图。 */
  syncDomains(fromId?: string): void;
  resize(): void;
  readonly link: ChartLinkHandle | null;
  destroy(): void;
}

export function createChartLayout(options: ChartLayoutOptions): ChartLayoutHandle {
  const host = options.container;
  const gap = options.gap === undefined ? 4 : options.gap;
  const initial = options.rows && options.cols ? { rows: options.rows, cols: options.cols } : gridDims(options.preset || '1');
  let rows = Math.max(1, initial.rows);
  let cols = Math.max(1, initial.cols);

  host.style.display = 'grid';
  host.style.gap = `${gap}px`;

  const entries: Array<{ id: string; spec: ChartCellSpec; holder: HTMLDivElement; chart: ICEChart }> = [];
  const total = Math.max(rows * cols, options.cells.length);

  host.innerHTML = '';
  for (let i = 0; i < total; i++) {
    const spec = options.cells[i];
    const holder = document.createElement('div');
    holder.dataset.chartCell = String(i);
    holder.style.position = 'relative';
    holder.style.minWidth = '0';
    holder.style.minHeight = '0';
    holder.style.overflow = 'hidden';
    host.appendChild(holder);
    if (!spec) {
      holder.dataset.emptyCell = 'true';
      continue;
    }
    const id = spec.id || `chart-${i + 1}`;
    holder.dataset.chartId = id;
    const canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    holder.appendChild(canvas);
    const chart = createTradingChart(canvas, spec.option(), spec.extras || {});
    entries.push({ id, spec, holder, chart });
  }

  const applyGrid = () => {
    host.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    host.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
    host.dataset.gridRows = String(rows);
    host.dataset.gridCols = String(cols);
  };

  const resize = () => {
    for (const entry of entries) {
      const width = options.cellWidth || entry.holder.clientWidth || 320;
      const height = options.cellHeight || entry.holder.clientHeight || 240;
      entry.chart.resize(width, height);
    }
  };

  let handle: ChartLinkHandle | null = null;
  const relink = () => {
    if (handle) handle.unlink();
    const charts = entries.map((entry) => entry.chart);
    handle = options.sync === false || charts.length < 2 ? null : linkCharts(charts, { axis: 'x', hover: true, zoom: true, brush: true });
  };

  const syncDomains = (fromId?: string) => {
    const source = fromId ? entries.find((entry) => entry.id === fromId) : entries[0];
    if (!source) return;
    const domain = source.chart.getDomain('x');
    if (!domain || domain.length < 2) return;
    for (const entry of entries) {
      if (entry === source) continue;
      const chart = entry.chart;
      if (chart.getDomain('x')[0] === domain[0] && chart.getDomain('x')[chart.getDomain('x').length - 1] === domain[domain.length - 1]) continue;
      chart.silent(() => chart.setDomain('x', [domain[0], domain[domain.length - 1]]));
    }
  };

  applyGrid();
  resize();
  relink();

  return {
    charts: entries.map((entry) => entry.chart),
    ids: entries.map((entry) => entry.id),
    chartOf: (id) => {
      const found = entries.find((entry) => entry.id === id);
      return found ? found.chart : null;
    },
    holderOf: (id) => {
      const found = entries.find((entry) => entry.id === id);
      return found ? found.holder : null;
    },
    setGrid(nextRows, nextCols) {
      rows = Math.max(1, Math.floor(nextRows) || 1);
      cols = Math.max(1, Math.floor(nextCols) || 1);
      applyGrid();
      resize();
    },
    setPreset(preset) {
      const dims = gridDims(preset);
      rows = dims.rows;
      cols = dims.cols;
      applyGrid();
      resize();
    },
    dims: () => ({ rows, cols }),
    syncDomains,
    resize,
    get link() {
      return handle;
    },
    destroy() {
      if (handle) handle.unlink();
      handle = null;
      for (const entry of entries) entry.chart.destroy();
      entries.length = 0;
      host.innerHTML = '';
    },
  };
}
