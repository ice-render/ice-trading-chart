import type { ICEChart } from '@damoqiongqiu/ice-chart';
import { formatPrice } from '../format';
import { categoryToX, plotRect, priceToY } from '../project';
import { createChartSurface } from './surface';

/**
 * 可见窗口的最高 / 最低价标记（极值那一根上一条短横线 + 价格）。
 *
 * 口径：极值取**传入的可见窗口行**（不是全量）—— 窗口一动它就跟着换。
 */
export interface ExtremaRow {
  x: unknown;
  h: number;
  l: number;
}

export interface ExtremaMarkersOptions {
  chart: () => ICEChart | null;
  getRows: () => ExtremaRow[];
  precision?: number;
  /** 自定义数字格式（默认 `formatPrice(value, precision)`）。 */
  label?: (value: number) => string;
  parent?: HTMLElement | null;
  /** 覆盖层 class（默认 `ice-shell-extrema`）。 */
  className?: string;
  /** 标记的 class 前缀（默认 `ice-shell-extreme`；旧外壳可传 `extreme` 以复用 `.extreme.high/.low` 样式）。 */
  markerClass?: string;
}

export interface ExtremaMarkers {
  readonly layer: HTMLDivElement;
  refresh(force?: boolean): void;
  destroy(): void;
}

function makeMarker(kind: 'high' | 'low', prefix: string): { root: HTMLDivElement; value: HTMLElement; line: HTMLElement } {
  const root = document.createElement('div');
  root.className = prefix === 'ice-shell-extreme' ? `ice-shell-extreme ice-shell-extreme-${kind}` : `${prefix} ${kind}`;
  root.style.position = 'absolute';
  root.style.display = 'flex';
  root.style.alignItems = 'center';
  root.style.gap = '4px';
  root.style.font = '11px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  root.style.color = 'rgba(138,151,166,0.9)';
  root.style.whiteSpace = 'nowrap';
  root.style.pointerEvents = 'none';
  root.style.transform = 'translateY(-50%)';
  const value = document.createElement('b');
  value.style.fontWeight = '400';
  value.textContent = '-';
  const line = document.createElement('i');
  line.style.display = 'block';
  line.style.width = '22px';
  line.style.height = '1px';
  line.style.background = 'currentColor';
  line.style.opacity = '0.55';
  root.appendChild(value);
  root.appendChild(line);
  return { root, value, line };
}

export function createExtremaMarkers(options: ExtremaMarkersOptions): ExtremaMarkers {
  const surface = createChartSurface(options.chart, { className: options.className || 'ice-shell-extrema', parent: options.parent });
  const prefix = options.markerClass || 'ice-shell-extreme';
  const high = makeMarker('high', prefix);
  const low = makeMarker('low', prefix);
  surface.layer.appendChild(high.root);
  surface.layer.appendChild(low.root);
  let signature = '';

  const hide = () => {
    high.root.style.display = 'none';
    low.root.style.display = 'none';
  };

  const refresh = (force = false) => {
    const box = surface.refresh();
    const chart = options.chart();
    const plot = chart ? plotRect(chart) : null;
    const rows = (options.getRows() || []).filter(
      (row) => row && typeof row.h === 'number' && typeof row.l === 'number' && isFinite(row.h) && isFinite(row.l)
    );
    if (!chart || !plot || rows.length < 2) {
      hide();
      signature = '';
      return;
    }
    let top = rows[0];
    let bottom = rows[0];
    for (const row of rows) {
      if (row.h > top.h) top = row;
      if (row.l < bottom.l) bottom = row;
    }
    const next = `${String(top.x)}:${top.h}|${String(bottom.x)}:${bottom.l}|${box.width}|${plot.x}|${plot.y}`;
    if (!force && next === signature) return;
    signature = next;

    const place = (node: ReturnType<typeof makeMarker>, row: ExtremaRow, value: number) => {
      const x = categoryToX(chart, row.x);
      const y = priceToY(chart, value, 0);
      if (x === null || y === null || !isFinite(x) || !isFinite(y)) {
        node.root.style.display = 'none';
        return;
      }
      node.root.style.display = 'flex';
      node.value.textContent = options.label ? options.label(value) : formatPrice(value, options.precision);
      node.root.style.right = `${Math.max(0, box.width - x)}px`;
      node.root.style.top = `${y}px`;
    };
    place(high, top, top.h);
    place(low, bottom, bottom.l);
  };

  refresh();

  return {
    layer: surface.layer,
    refresh,
    destroy() {
      high.root.remove();
      low.root.remove();
      surface.destroy();
    },
  };
}
