import type { ICEChart } from '@damoqiongqiu/ice-chart';
import { categoryToX, plotRect } from '../project';
import { createChartSurface } from './surface';

/**
 * 会话分隔线：每个新交易日的第一根上画一条极淡的竖线。
 *
 * 引擎没有「第二套竖线」的能力，所以画在画布上方的覆盖层里。颜色刻意很淡（默认 0.055），
 * 落在 K 线上几乎看不出来。关掉（`getKeys()` 返回空）时清干净 DOM。
 */
export interface SessionLinesOptions {
  chart: () => ICEChart | null;
  /** 可见窗口里按时间顺序排列的类目 key。空数组 = 不画。 */
  getKeys: () => string[];
  parent?: HTMLElement | null;
  color?: string;
  /** 线从哪画到哪；默认本 pane 的绘图区（多 pane 栈由宿主给 span）。 */
  span?: () => { top: number; height: number } | null;
  /** 怎么判断「新的一天」，默认取 key 前 8 个字符。 */
  groupOf?: (key: string) => string;
  /** 覆盖层 class（默认 `ice-shell-session-lines`；旧外壳可传 `session-layer` 复用原样式）。 */
  className?: string;
}

export interface SessionLinesHandle {
  readonly layer: HTMLDivElement;
  refresh(force?: boolean): void;
  destroy(): void;
}

export function createSessionLines(options: SessionLinesOptions): SessionLinesHandle {
  const surface = createChartSurface(options.chart, { className: options.className || 'ice-shell-session-lines', parent: options.parent });
  // 分隔线要贯穿整摞 pane：覆盖层只量了主图画布高度，超出的线靠 overflow:visible 露出
  surface.layer.style.overflow = 'visible';
  surface.layer.style.zIndex = '1';
  const color = options.color || `rgba(255,255,255,0.055)`;
  const groupOf = options.groupOf || ((key: string) => String(key).slice(0, 8));
  let signature = '';

  const clear = () => {
    surface.layer.innerHTML = '';
    surface.layer.style.display = 'none';
    signature = '';
  };

  const refresh = (force = false) => {
    const box = surface.refresh();
    const chart = options.chart();
    const plot = chart ? plotRect(chart) : null;
    const keys = options.getKeys() || [];
    if (!chart || !plot || !keys.length) {
      clear();
      return;
    }
    const picked: string[] = [];
    let lastGroup = '';
    for (const key of keys) {
      const group = groupOf(String(key));
      if (group !== lastGroup) {
        lastGroup = group;
        picked.push(String(key));
      }
    }
    const span = options.span ? options.span() : { top: plot.y, height: plot.height };
    if (!span || span.height <= 0) {
      clear();
      return;
    }
    const next = `${picked.join('|')}|${span.top}|${span.height}|${box.width}|${plot.x}|${color}`;
    if (!force && next === signature) return;
    signature = next;

    const parts: string[] = [];
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    for (const key of picked) {
      const x = categoryToX(chart, key);
      if (x === null || !isFinite(x)) continue;
      const snapped = Math.round(x * dpr) / dpr;
      parts.push(
        `<i style="position:absolute;width:0;border-left:1px solid ${color};left:${snapped}px;top:${span.top}px;height:${span.height}px"></i>`
      );
    }
    surface.layer.innerHTML = parts.join('');
    surface.layer.style.display = parts.length ? 'block' : 'none';
  };

  refresh();

  return {
    layer: surface.layer,
    refresh,
    destroy() {
      clear();
      surface.destroy();
    },
  };
}
