import type { ICEChart } from '@damoqiongqiu/ice-chart';
import { formatPrice } from '../format';
import { categoryToX, plotRect, priceToY, xToCategoryIndex, yToPrice } from '../project';
import type { PaneStack } from '../panes';
import { canvasOfChart, createChartSurface } from './surface';

/**
 * 自由跟随指针的十字准星（贯穿整摞 pane 的竖线 + 只属于当前 pane 的横线 + 两侧价签）。
 *
 * - 竖线是一条「时间标尺」：从最上面 pane 的绘图区顶一直画到最下面 pane 的底；
 * - 横线只画在**指针所在的那一块**里，读数按那一块的量纲（`formatValue`）；
 * - 指针在绘图区之外（含停在右侧标尺上）时整条隐藏；
 * - 支持磁吸：`magnetValue` 返回吸附后的值（如当前 K 的 OHLC 里最近的一个）。
 */
export interface CrosshairPointer {
  paneId: string;
  /** 指针在所在 pane 画布内的坐标（CSS 像素）。 */
  x: number;
  y: number;
  /** 最近的类目下标（不在类目带上时为 null）。 */
  index: number | null;
  /** 该下标对应的类目值（x）。 */
  xValue: unknown;
  /** 横线位置对应的数值（磁吸后）。 */
  value: number | null;
}

export interface CrosshairOptions {
  stack: PaneStack;
  /** 主（价格）pane id，默认 `price`。 */
  mainPaneId?: string;
  parent?: HTMLElement | null;
  lineColor?: string;
  /** 横线价签文字（按 pane 的量纲）。默认 `formatPrice(value)`。 */
  formatValue?: (paneId: string, value: number) => string;
  /** 时间轴签文字；不给则不画时间签。 */
  formatTime?: (xValue: unknown, paneId: string, index: number | null) => string;
  /** 磁吸：返回吸附后的价格（null / undefined 表示不吸附）。 */
  magnetValue?: (value: number, paneId: string, index: number | null) => number | null | undefined;
  /** 指针进入 / 移动 / 离开时回调（离开传 null）。 */
  onMove?: (pointer: CrosshairPointer | null) => void;
  /** 是否启用（返回 false 时隐藏并忽略指针；例如切到深度图视图）。 */
  enabled?: () => boolean;
  /** 元素 class 覆盖（旧外壳可传 `vline` / `hline` / `tag price` / `tag time` 复用原样式）。 */
  vlineClassName?: string;
  hlineClassName?: string;
  priceTagClassName?: string;
  timeTagClassName?: string;
}

export interface CrosshairHandle {
  readonly layer: HTMLDivElement;
  readonly vlineElement: HTMLElement;
  readonly hlineElement: HTMLElement;
  readonly priceTagElement: HTMLElement;
  readonly timeTagElement: HTMLElement;
  /** 视图 / 数据变化后重画（沿用上次指针位置）。 */
  refresh(): void;
  /** 立即隐藏（不触发 onMove？会触发 null）。 */
  hide(): void;
  pointer(): CrosshairPointer | null;
  destroy(): void;
}

export function createCrosshair(options: CrosshairOptions): CrosshairHandle {
  const { stack } = options;
  const mainPaneId = options.mainPaneId || 'price';
  const color = options.lineColor || 'rgba(138,147,166,0.75)';
  const surface = createChartSurface(() => stack.chartOf(mainPaneId), {
    className: 'ice-shell-crosshair',
    parent: options.parent,
    zIndex: 4,
  });

  const makeLine = (kind: 'v' | 'h') => {
    const el = document.createElement('div');
    el.className = kind === 'v' ? options.vlineClassName || 'ice-shell-crosshair-v' : options.hlineClassName || 'ice-shell-crosshair-h';
    el.style.position = 'absolute';
    el.style.pointerEvents = 'none';
    if (kind === 'v') {
      el.style.width = '0';
      el.style.borderLeft = `1px dashed ${color}`;
    } else {
      el.style.height = '0';
      el.style.borderTop = `1px dashed ${color}`;
    }
    el.style.display = 'none';
    return el;
  };
  const makeTag = (kind: 'price' | 'time') => {
    const el = document.createElement('div');
    el.className = kind === 'price' ? options.priceTagClassName || 'ice-shell-tag ice-shell-tag-price' : options.timeTagClassName || 'ice-shell-tag ice-shell-tag-time';
    el.style.position = 'absolute';
    el.style.display = 'none';
    el.style.height = '18px';
    el.style.lineHeight = '18px';
    el.style.font = '11px/18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    el.style.textAlign = 'center';
    el.style.whiteSpace = 'nowrap';
    el.style.overflow = 'hidden';
    el.style.borderRadius = '2px';
    el.style.pointerEvents = 'none';
    if (kind === 'price') {
      el.style.background = color;
      el.style.color = '#fff';
    } else {
      el.style.background = color;
      el.style.color = '#fff';
      el.style.transform = 'translateX(-50%)';
      el.style.padding = '0 4px';
    }
    return el;
  };

  const vline = makeLine('v');
  const hline = makeLine('h');
  const ptag = makeTag('price');
  const xtag = makeTag('time');
  surface.layer.append(vline, hline, ptag, xtag);

  let current: CrosshairPointer | null = null;
  let lastClient: { x: number; y: number } | null = null;

  const clearDom = () => {
    vline.style.display = 'none';
    hline.style.display = 'none';
    ptag.style.display = 'none';
    xtag.style.display = 'none';
  };

  const visibleIds = () => stack.ids.filter((id) => stack.isPaneVisible(id));

  const hide = () => {
    clearDom();
    lastClient = null;
    if (current) {
      current = null;
      if (options.onMove) options.onMove(null);
    } else if (options.onMove) {
      options.onMove(null);
    }
  };

  const update = (clientX: number, clientY: number) => {
    if (options.enabled && !options.enabled()) {
      clearDom();
      if (current) {
        current = null;
        if (options.onMove) options.onMove(null);
      }
      return;
    }
    lastClient = { x: clientX, y: clientY };
    const box = surface.refresh();
    const mainChart = stack.chartOf(mainPaneId);
    const mainCanvas = canvasOfChart(mainChart);
    if (!mainChart || !mainCanvas) {
      clearDom();
      return;
    }
    const mainRect = mainCanvas.getBoundingClientRect();
    const ids = visibleIds();
    type Hover = { id: string; chart: ICEChart; plot: { x: number; y: number; width: number; height: number }; rect: DOMRect; localX: number; localY: number };
    let hovered: Hover | null = null;
    for (const id of ids) {
      const chart = stack.chartOf(id);
      const canvas = canvasOfChart(chart);
      const plot = chart ? plotRect(chart) : null;
      if (!chart || !canvas || !plot) continue;
      const rect = canvas.getBoundingClientRect();
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      if (localX < plot.x || localX > plot.x + plot.width) continue;
      if (localY < plot.y || localY > plot.y + plot.height) continue;
      hovered = { id, chart, plot, rect, localX, localY };
      break;
    }
    if (!hovered) {
      clearDom();
      if (current) {
        current = null;
        if (options.onMove) options.onMove(null);
      }
      return;
    }

    const { id, chart, plot, rect, localX } = hovered;
    const offsetX = rect.left - mainRect.left;
    const offsetY = rect.top - mainRect.top;
    let {
      localY,
    } = hovered;
    const index = xToCategoryIndex(chart, localX);
    const domain = chart.getDomain ? chart.getDomain('x') : null;
    const xValue = index !== null && domain ? domain[index] : undefined;
    let value = yToPrice(chart, localY, 0);
    if (value !== null && options.magnetValue) {
      const snapped = options.magnetValue(value, id, index);
      if (snapped !== null && snapped !== undefined && isFinite(snapped)) {
        value = snapped;
        const snappedY = priceToY(chart, snapped, 0);
        if (snappedY !== null) localY = snappedY;
      }
    }

    // 竖线：贯穿整摞可见 pane 的绘图区
    const firstChart = stack.chartOf(ids[0]);
    const lastChart = stack.chartOf(ids[ids.length - 1]);
    const firstCanvas = canvasOfChart(firstChart);
    const lastCanvas = canvasOfChart(lastChart);
    const firstPlot = firstChart ? plotRect(firstChart) : null;
    const lastPlot = lastChart ? plotRect(lastChart) : null;
    if (firstCanvas && lastCanvas && firstPlot && lastPlot) {
      const top = firstCanvas.getBoundingClientRect().top - mainRect.top + firstPlot.y;
      const bottom = lastCanvas.getBoundingClientRect().top - mainRect.top + lastPlot.y + lastPlot.height;
      const x = offsetX + localX;
      vline.style.display = 'block';
      vline.style.left = `${x}px`;
      vline.style.top = `${top}px`;
      vline.style.height = `${Math.max(0, bottom - top)}px`;

      if (options.formatTime) {
        const text = options.formatTime(xValue, id, index);
        if (text) {
          xtag.style.display = 'block';
          xtag.style.left = `${x}px`;
          xtag.style.top = `${bottom + 2}px`;
          xtag.textContent = text;
        } else {
          xtag.style.display = 'none';
        }
      }
    }

    if (value !== null) {
      const y = offsetY + localY;
      hline.style.display = 'block';
      hline.style.left = `${offsetX + plot.x}px`;
      hline.style.top = `${y}px`;
      hline.style.width = `${plot.width}px`;

      const left = offsetX + plot.x + plot.width + 2;
      const width = Math.max(40, Math.min(92, box.width - left - 2));
      ptag.style.display = 'block';
      ptag.style.left = `${left}px`;
      ptag.style.width = `${width}px`;
      ptag.style.top = `${y - 9}px`;
      ptag.textContent = options.formatValue
        ? options.formatValue(id, value)
        : formatPrice(value);
    } else {
      hline.style.display = 'none';
      ptag.style.display = 'none';
    }

    current = { paneId: id, x: localX, y: localY, index, xValue, value };
    if (options.onMove) options.onMove(current);
  };

  const onPointerMove = (event: PointerEvent) => update(event.clientX, event.clientY);
  const onPointerLeave = () => hide();
  const host = surface.host;
  host.addEventListener('pointermove', onPointerMove as EventListener);
  host.addEventListener('pointerleave', onPointerLeave);

  return {
    layer: surface.layer,
    vlineElement: vline,
    hlineElement: hline,
    priceTagElement: ptag,
    timeTagElement: xtag,
    refresh() {
      if (lastClient) update(lastClient.x, lastClient.y);
    },
    hide,
    pointer: () => current,
    destroy() {
      host.removeEventListener('pointermove', onPointerMove as EventListener);
      host.removeEventListener('pointerleave', onPointerLeave);
      surface.destroy();
    },
  };
}
