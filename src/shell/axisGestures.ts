import type { ICEChart } from '@damoqiongqiu/ice-chart';
import { applyValueAxisScale, beginValueAxisScale, panTimeAxis, resetAutoScale, zoomValueAxis } from '../axisView';
import type { ValueAxisScale } from '../axisView';
import { plotRect } from '../project';
import type { PaneStack } from '../panes';
import { canvasOfChart } from './surface';

/**
 * 标尺手势（右侧数值轴 / 底部时间轴）—— 引擎的交互只认绘图区里的指针，标尺这一条带子归这里：
 *
 * | 手势 | 作用 |
 * |---|---|
 * | 右侧数值标尺双击 | 该 pane 的数值轴自适应（清掉手动量程） |
 * | 右侧数值标尺滚轮 | 以指针为锚点缩放该 pane 的数值轴 |
 * | 右侧数值标尺按住上下拖 | 拖拽缩放数值轴（快照口径，拖回出发点即原样） |
 * | 底部时间轴双击 | 重置时间轴（由 `onResetTime` 交还应用：回到默认根数 + 跟盘） |
 * | 触控板横向双指 | 平移时间轴（引擎只读 deltaY，会把横向手势误当缩小） |
 */

export interface ValueAxisHit {
  paneId: string;
  chart: ICEChart;
  /** 画布内 y（`beginValueAxisScale` 要的就是它）。 */
  y: number;
}

export interface TimeAxisHit {
  paneId: string;
  chart: ICEChart;
  /** 画布内 x。 */
  x: number;
}

export interface AxisGesturesOptions {
  stack: PaneStack;
  /** 监听挂到哪个元素上；默认取第一块可见 pane 的画布父元素。 */
  host?: HTMLElement;
  /** 滚轮/键盘缩放倍率，默认 1.2。 */
  zoomFactor?: number;
  /** 画线工具武装等场景下让位（返回 true 时不接管标尺手势）。 */
  isBlocked?: () => boolean;
  /** 时间轴双击。 */
  onResetTime?: () => void;
  /** 数值标尺右键。 */
  onContextMenu?: (hit: ValueAxisHit, event: MouseEvent) => void;
  /** 数值轴缩放 / 时间轴平移发生后通知应用（外壳重绘 / 跟盘状态切换）。 */
  onChange?: (kind: 'value-zoom' | 'time-pan') => void;
  /** 标尺拖拽开始 / 结束（宿主用于切换光标等状态）。 */
  onDragStart?: (hit: ValueAxisHit) => void;
  onDragEnd?: () => void;
  /** 数值标尺双击自适应成功（宿主按需重算刻度密度）。 */
  onResetValue?: () => void;
}

export interface AxisGestures {
  valueAxisAt(clientX: number, clientY: number): ValueAxisHit | null;
  timeAxisAt(clientX: number, clientY: number): TimeAxisHit | null;
  destroy(): void;
}

const DEFAULT_ZOOM_FACTOR = 1.2;

export function createAxisGestures(options: AxisGesturesOptions): AxisGestures {
  const { stack } = options;
  const zoomFactor = options.zoomFactor === undefined ? DEFAULT_ZOOM_FACTOR : options.zoomFactor;
  const visibleIds = () => stack.ids.filter((id) => stack.isPaneVisible(id));
  const firstVisibleId = () => visibleIds()[0] || stack.ids[0] || '';

  const initialChart = stack.chartOf(firstVisibleId());
  const initialCanvas = canvasOfChart(initialChart);
  const host = options.host || (initialCanvas && initialCanvas.parentElement) || document.body;

  const valueAxisAt = (clientX: number, clientY: number): ValueAxisHit | null => {
    for (const id of visibleIds()) {
      const chart = stack.chartOf(id);
      const canvas = canvasOfChart(chart);
      const plot = chart ? plotRect(chart) : null;
      if (!chart || !canvas || !plot) continue;
      const rect = canvas.getBoundingClientRect();
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      if (localX < 0 || localX > rect.width) continue;
      if (localY < plot.y || localY > plot.y + plot.height) continue;
      if (localX >= plot.x + plot.width) return { paneId: id, chart, y: localY };
      // 落在绘图区里 = 引擎的缩放/平移，不是标尺
      return null;
    }
    return null;
  };

  const timeAxisAt = (clientX: number, clientY: number): TimeAxisHit | null => {
    const ids = visibleIds();
    const id = ids[ids.length - 1];
    if (!id) return null;
    const chart = stack.chartOf(id);
    const canvas = canvasOfChart(chart);
    const plot = chart ? plotRect(chart) : null;
    if (!chart || !canvas || !plot) return null;
    const rect = canvas.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    if (localX < 0 || localX > rect.width) return null;
    if (localY <= plot.y + plot.height || localY > rect.height) return null;
    return { paneId: id, chart, x: localX };
  };

  const blocked = () => !!(options.isBlocked && options.isBlocked());

  // ---- 标尺拖拽缩放 ----
  let drag: { chart: ICEChart; scale: ValueAxisScale } | null = null;

  const onPointerDown = (raw: Event) => {
    const event = raw as PointerEvent;
    if (event.button !== 0 || blocked()) return;
    const hit = valueAxisAt(event.clientX, event.clientY);
    if (!hit) return;
    const scale = beginValueAxisScale(hit.chart, hit.y);
    if (!scale) return;
    drag = { chart: hit.chart, scale };
    if (options.onDragStart) options.onDragStart(hit);
    if (typeof (host as HTMLElement).setPointerCapture === 'function' && event.pointerId !== undefined) {
      try {
        host.setPointerCapture(event.pointerId);
      } catch (error) {
        // 合成事件 / 指针已抬起：不影响后续 move
      }
    }
  };

  const onPointerMove = (raw: Event) => {
    if (!drag) return;
    const event = raw as PointerEvent;
    event.preventDefault();
    const canvas = canvasOfChart(drag.chart);
    if (!canvas) return;
    const localY = event.clientY - canvas.getBoundingClientRect().top;
    if (applyValueAxisScale(drag.chart, drag.scale, localY)) {
      if (options.onChange) options.onChange('value-zoom');
    }
  };

  const onPointerUp = (raw?: Event) => {
    if (!drag) return;
    // 抬起事件也带最终坐标：补最后一笔（快速拖动时最后一个 pointermove 可能被合并/丢弃）
    const event = raw as PointerEvent | undefined;
    if (event && typeof event.clientY === 'number') {
      const canvas = canvasOfChart(drag.chart);
      if (canvas) {
        const localY = event.clientY - canvas.getBoundingClientRect().top;
        if (applyValueAxisScale(drag.chart, drag.scale, localY) && options.onChange) options.onChange('value-zoom');
      }
    }
    drag = null;
    if (options.onDragEnd) options.onDragEnd();
  };

  // ---- 双击：数值轴自适应 / 时间轴重置 ----
  const onDblClick = (raw: Event) => {
    const event = raw as MouseEvent;
    if (blocked()) return;
    const hit = valueAxisAt(event.clientX, event.clientY);
    if (hit) {
      event.preventDefault();
      if (resetAutoScale(hit.chart)) {
        if (options.onChange) options.onChange('value-zoom');
        if (options.onResetValue) options.onResetValue();
      }
      return;
    }
    if (timeAxisAt(event.clientX, event.clientY)) {
      event.preventDefault();
      if (options.onResetTime) options.onResetTime();
    }
  };

  // ---- 触控板横向双指 = 平移时间轴（捕获阶段先抢，别让引擎误读成缩小）----
  let wheelPanAcc = 0;
  const onWheelCapture = (raw: Event) => {
    const event = raw as WheelEvent;
    const deltaX = Number(event.deltaX) || 0;
    const deltaY = Number(event.deltaY) || 0;
    if (!deltaX || Math.abs(deltaX) <= Math.abs(deltaY)) return;
    const chart = stack.chartOf(firstVisibleId());
    if (!chart) return;
    event.preventDefault();
    event.stopPropagation();
    const plot = plotRect(chart);
    const domain = chart.getDomain ? chart.getDomain('x') : null;
    const count = domain ? domain.length : 0;
    const perBar = plot && plot.width > 0 && count > 1 ? plot.width / (count - 1) : 8;
    wheelPanAcc += deltaX / perBar;
    const bars = Math.trunc(wheelPanAcc);
    if (!bars) return;
    wheelPanAcc -= bars;
    if (panTimeAxis(chart, { bars })) {
      stack.syncDomains();
      if (options.onChange) options.onChange('time-pan');
    }
  };

  // ---- 标尺滚轮 = 缩放该 pane 的数值轴 ----
  const onWheel = (raw: Event) => {
    const event = raw as WheelEvent;
    if (blocked()) return;
    const hit = valueAxisAt(event.clientX, event.clientY);
    if (!hit) return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? zoomFactor : 1 / zoomFactor;
    if (zoomValueAxis(hit.chart, { factor, anchorY: hit.y }) && options.onChange) {
      options.onChange('value-zoom');
    }
  };

  const onContextMenu = (raw: Event) => {
    const event = raw as MouseEvent;
    if (blocked()) return;
    const hit = valueAxisAt(event.clientX, event.clientY);
    if (!hit || !options.onContextMenu) return;
    event.preventDefault();
    options.onContextMenu(hit, event);
  };

  host.addEventListener('dblclick', onDblClick);
  host.addEventListener('wheel', onWheelCapture, { passive: false, capture: true });
  host.addEventListener('wheel', onWheel, { passive: false });
  host.addEventListener('contextmenu', onContextMenu);
  host.addEventListener('pointerdown', onPointerDown as EventListener);
  host.addEventListener('pointermove', onPointerMove as EventListener);
  host.addEventListener('pointerup', onPointerUp as EventListener);
  host.addEventListener('pointercancel', onPointerUp as EventListener);

  return {
    valueAxisAt,
    timeAxisAt,
    destroy() {
      host.removeEventListener('dblclick', onDblClick);
      host.removeEventListener('wheel', onWheelCapture, { capture: true } as EventListenerOptions);
      host.removeEventListener('wheel', onWheel);
      host.removeEventListener('contextmenu', onContextMenu);
      host.removeEventListener('pointerdown', onPointerDown as EventListener);
      host.removeEventListener('pointermove', onPointerMove as EventListener);
      host.removeEventListener('pointerup', onPointerUp as EventListener);
      host.removeEventListener('pointercancel', onPointerUp as EventListener);
    },
  };
}
