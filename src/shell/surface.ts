import type { ICEChart } from '@damoqiongqiu/ice-chart';

/**
 * 图表画布上的**外壳覆盖层**（DOM 覆盖在 canvas 之上）。
 *
 * 交易图表里的最新价线、价签、十字准星、极值标记、会话分隔线都由应用用 DOM 画在画布上方，
 * 而不是画进 canvas。这一层把「覆盖层怎么对齐画布、怎么随容器缩放重新定位」固化下来：
 * 覆盖层挂在 `host` 上，位置与尺寸按画布相对 host 的包围盒实时计算。
 */

export function canvasOfChart(chart: ICEChart | null | undefined): HTMLCanvasElement | null {
  const ice = chart && (chart as unknown as { ice?: { canvasEl?: HTMLCanvasElement } }).ice;
  const el = ice && ice.canvasEl;
  return el ? el : null;
}

export interface SurfaceBox {
  /** 画布相对 host 的偏移（CSS 像素）。 */
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ChartSurface {
  host: HTMLElement;
  layer: HTMLDivElement;
  refresh(): SurfaceBox;
  destroy(): void;
}

export interface ChartSurfaceOptions {
  /** 挂到哪个容器里（默认画布的父元素）。 */
  parent?: HTMLElement | null;
  /** 覆盖层的 class（默认 `ice-shell-layer`）。 */
  className?: string;
  /** z-index（默认 2；画线层之类要压过它时自己调）。 */
  zIndex?: number;
  /** 是否响应指针（默认 false：只做展示）。 */
  interactive?: boolean;
}

/**
 * 建一个与画布对齐的覆盖层。
 *
 * `getChart` 每次 `refresh()` 都重新取（副图栈换过图表/重建之后也能跟上）。
 */
export function createChartSurface(
  getChart: () => ICEChart | null,
  options: ChartSurfaceOptions = {}
): ChartSurface {
  const initialCanvas = canvasOfChart(getChart());
  const host = options.parent || (initialCanvas && initialCanvas.parentElement) || document.body;
  if (!host.style.position) host.style.position = 'relative';

  const layer = document.createElement('div');
  layer.className = options.className || 'ice-shell-layer';
  layer.style.position = 'absolute';
  layer.style.pointerEvents = options.interactive ? 'auto' : 'none';
  layer.style.zIndex = String(options.zIndex === undefined ? 2 : options.zIndex);
  layer.style.overflow = 'hidden';
  host.appendChild(layer);

  const refresh = (): SurfaceBox => {
    const chart = getChart();
    const canvas = canvasOfChart(chart) || initialCanvas;
    if (!canvas) {
      const box = { left: 0, top: 0, width: host.clientWidth || 0, height: host.clientHeight || 0 };
      layer.style.left = '0px';
      layer.style.top = '0px';
      layer.style.width = `${box.width}px`;
      layer.style.height = `${box.height}px`;
      return box;
    }
    const hostRect = host.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    const left = canvasRect.left - hostRect.left;
    const top = canvasRect.top - hostRect.top;
    const width = canvasRect.width || canvas.width || 0;
    const height = canvasRect.height || canvas.height || 0;
    layer.style.left = `${left}px`;
    layer.style.top = `${top}px`;
    layer.style.width = `${width}px`;
    layer.style.height = `${height}px`;
    return { left, top, width, height };
  };

  refresh();

  return {
    host,
    layer,
    refresh,
    destroy() {
      if (layer.parentNode) layer.parentNode.removeChild(layer);
    },
  };
}
