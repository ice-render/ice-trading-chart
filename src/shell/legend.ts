import type { ICEChart } from '@damoqiongqiu/ice-chart';
import { formatPrice } from '../format';

/**
 * 主图叠加系列的图例（`名称 值`，值随读数走，点击切换显隐）。
 *
 * 值**不重算**：直接读图表 option 里那几条线（与画出来的是同一份 `data`），
 * 取当前读数下标那一项；下标对不上（x 不相等）时退到最后一个有效值。
 */
export interface SeriesLegendOptions {
  chart: () => ICEChart | null;
  container: HTMLElement;
  precision?: number;
  /** 当前读数的下标（`createOhlcReadout` 的 reading.index）；不给则取最后有效值。 */
  index?: () => number | null;
  /** 当前读数的类目值（与 `index` 配对校验 x）。 */
  xValue?: () => unknown;
  /** 自定义格式。 */
  format?: (value: number, series: Record<string, unknown>) => string;
  /** 跳过前几条系列（默认 1：第一条是主 K 线本身）。 */
  skip?: number;
  /** 点击某一项；默认走 `chart.toggleSeries(id)`。 */
  onClick?: (seriesId: string, chart: ICEChart) => void;
  /** 元素 class 覆盖（旧外壳传 `item` / `swatch` / `name` / `val` 复用原样式）。 */
  itemClassName?: string;
  swatchClassName?: string;
  nameClassName?: string;
  valueClassName?: string;
}

export interface SeriesLegendHandle {
  refresh(): void;
  destroy(): void;
}

/** 一条图例的复用节点（结构建一次，之后只改内容 / 类 / 顺序）。 */
interface LegendEntry {
  item: HTMLElement;
  swatch: HTMLElement;
  name: HTMLElement;
  val: HTMLElement;
  color: string;
  label: string;
  text: string;
  hidden: boolean | null;
}

export function createSeriesLegend(options: SeriesLegendOptions): SeriesLegendHandle {
  const { container } = options;
  const skip = options.skip === undefined ? 1 : options.skip;
  /**
   * 条目节点按 series id 复用：数值每一帧都在变，但**节点不用每帧重建**。
   *
   * 旧实现每次 `refresh()` 都 `innerHTML = ''` 再 `createElement` × 4 / 条 —— 指标叠加三两条就是
   * 十几个节点 + 内联样式整批重写，而图例是在每帧读数刷新里被调用的。现在只改真正变了的
   * 文本 / 类 / 颜色，节点顺序变了才 `insertBefore`。
   */
  const entries = new Map<string, LegendEntry>();
  const itemBase =
    options.itemClassName && options.itemClassName !== 'ice-shell-legend-item'
      ? `ice-shell-legend-item ${options.itemClassName}`
      : 'ice-shell-legend-item';
  const swatchBase = options.swatchClassName ? `ice-shell-legend-swatch ${options.swatchClassName}` : 'ice-shell-legend-swatch';
  const nameBase = options.nameClassName ? `ice-shell-legend-name ${options.nameClassName}` : 'ice-shell-legend-name';
  const valueBase = options.valueClassName ? `ice-shell-legend-value ${options.valueClassName}` : 'ice-shell-legend-value';
  const createEntry = (id: string): LegendEntry => {
    const item = document.createElement('span');
    item.style.display = 'inline-flex';
    item.style.alignItems = 'center';
    item.style.gap = '4px';
    item.style.cursor = 'pointer';
    item.setAttribute('data-series', id);
    const swatch = document.createElement('i');
    swatch.className = swatchBase;
    swatch.style.width = '8px';
    swatch.style.height = '2px';
    swatch.style.borderRadius = '1px';
    swatch.style.display = 'inline-block';
    const name = document.createElement('span');
    name.className = nameBase;
    const val = document.createElement('span');
    val.className = valueBase;
    item.append(swatch, name, val);
    return { item, swatch, name, val, color: '', label: '', text: '', hidden: null };
  };

  const onClick = (event: Event) => {
    const target = event.target as HTMLElement | null;
    const item = target && target.closest ? (target.closest('[data-series]') as HTMLElement | null) : null;
    if (!item) return;
    const id = item.getAttribute('data-series');
    const chart = options.chart();
    if (!id || !chart) return;
    if (options.onClick) options.onClick(id, chart);
    else chart.toggleSeries(id);
    refresh();
  };
  container.addEventListener('click', onClick);

  const refresh = () => {
    const chart = options.chart();
    const all = ((chart && (chart as any).option && (chart as any).option.series) || []) as Array<Record<string, any>>;
    const lines = all.slice(skip);
    if (!chart || !lines.length) {
      if (entries.size || container.firstChild) {
        container.textContent = '';
        entries.clear();
      }
      return;
    }
    const index = options.index ? options.index() : null;
    const xValue = options.xValue ? options.xValue() : undefined;
    const valueAt = (series: Record<string, any>): number | null => {
      const rows = Array.isArray(series.data) ? series.data : [];
      if (index !== null && index !== undefined && index >= 0) {
        const hit = rows[index];
        if (hit && (xValue === undefined || hit.x === xValue) && typeof hit.y === 'number' && isFinite(hit.y)) return hit.y;
      }
      for (let i = rows.length - 1; i >= 0; i--) {
        const y = rows[i] && rows[i].y;
        if (typeof y === 'number' && isFinite(y)) return y;
      }
      return null;
    };
    const norm = ((chart as any).norm && (chart as any).norm.series) || [];
    const used = new Set<string>();
    for (let index = 0; index < lines.length; index++) {
      const series = lines[index];
      const id = series.id === undefined || series.id === null ? '' : String(series.id);
      used.add(id);
      let entry = entries.get(id);
      if (!entry) {
        entry = createEntry(id);
        entries.set(id, entry);
      }
      const hidden = norm.some((item: any) => item.id === series.id && item.hidden);
      if (entry.hidden !== hidden) {
        entry.hidden = hidden;
        entry.item.className = `${itemBase}${hidden ? ' off' : ''}`;
        entry.item.style.opacity = hidden ? '0.35' : '';
      }
      const color = String(series.color || '#94a3b8');
      if (entry.color !== color) {
        entry.color = color;
        entry.swatch.style.background = color;
      }
      const label = String(series.name || series.id || '');
      if (entry.label !== label) {
        entry.label = label;
        entry.name.textContent = label;
      }
      const value = valueAt(series);
      const text =
        value === null
          ? '-'
          : options.format
            ? options.format(value, series)
            : formatPrice(value, options.precision);
      if (entry.text !== text) {
        entry.text = text;
        entry.val.textContent = text;
      }
      const slot = container.children[index];
      if (slot !== entry.item) container.insertBefore(entry.item, slot || null);
    }
    for (const [id, entry] of entries) {
      if (used.has(id)) continue;
      if (entry.item.parentNode === container) container.removeChild(entry.item);
      entries.delete(id);
    }
  };

  refresh();

  return {
    refresh,
    destroy() {
      container.removeEventListener('click', onClick);
    },
  };
}
