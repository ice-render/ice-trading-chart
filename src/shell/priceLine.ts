import type { ICEChart } from '@damoqiongqiu/ice-chart';
import { formatPrice } from '../format';
import { plotRect, priceToY } from '../project';
import { createChartSurface } from './surface';

/**
 * 最新价线 + 右轴价签（覆盖层 DOM）。
 *
 * 最新价被推出视野时：**虚线不画**（它是整摞 pane 的覆盖层，画出去会落到副图上）、
 * **价签钉在价格轴的上/下沿** —— 用户还能看到最新价、也知道它在视野的哪一侧。
 */
export interface PriceLineOptions {
  chart: () => ICEChart | null;
  /** 最新一根的真实价格与涨跌方向；null 时整条隐藏。 */
  getLast: () => { price: number; rising: boolean } | null;
  /** 报价小数位（见 `formatPrice`）。 */
  precision?: number;
  upColor?: string | (() => string);
  downColor?: string | (() => string);
  /** 自定义标签文字（默认 `formatPrice(price, precision)`）。 */
  label?: (price: number) => string;
  /** 覆盖层挂到哪个容器（默认画布父元素）。 */
  parent?: HTMLElement | null;
  /** 线元素 class（默认 `ice-shell-lastline`；旧外壳可传 `lastline` 复用原样式）。 */
  lineClassName?: string;
  /** 价签元素 class（默认 `ice-shell-tag ice-shell-tag-last`；旧外壳可传 `tag last`）。 */
  tagClassName?: string;
}

export interface PriceLineHandle {
  readonly layer: HTMLDivElement;
  /** 虚线元素（宿主需要做与准星价签的避让时直接操作它）。 */
  readonly lineElement: HTMLElement;
  /** 右轴价签元素。 */
  readonly tagElement: HTMLElement;
  /** 数据 / 视图变化后调（只在签名变化时写 DOM 更好，由宿主控制频率）。 */
  refresh(): void;
  destroy(): void;
}

const resolveColor = (value: string | (() => string) | undefined, fallback: string): string => {
  if (typeof value === 'function') return value();
  return value || fallback;
};

export function createPriceLine(options: PriceLineOptions): PriceLineHandle {
  const surface = createChartSurface(options.chart, { className: 'ice-shell-price-line', parent: options.parent });
  const line = document.createElement('div');
  line.className = options.lineClassName || 'ice-shell-lastline';
  line.style.position = 'absolute';
  line.style.height = '0';
  line.style.pointerEvents = 'none';
  const tag = document.createElement('div');
  tag.className = options.tagClassName || 'ice-shell-tag ice-shell-tag-last';
  tag.style.position = 'absolute';
  tag.style.height = '18px';
  tag.style.lineHeight = '18px';
  tag.style.font = '11px/18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  tag.style.textAlign = 'center';
  tag.style.color = '#fff';
  tag.style.borderRadius = '2px';
  tag.style.whiteSpace = 'nowrap';
  tag.style.overflow = 'hidden';
  tag.style.pointerEvents = 'none';
  surface.layer.appendChild(line);
  surface.layer.appendChild(tag);

  const hide = () => {
    line.style.display = 'none';
    tag.style.display = 'none';
  };

  const refresh = () => {
    const box = surface.refresh();
    const chart = options.chart();
    const last = options.getLast();
    const plot = chart ? plotRect(chart) : null;
    if (!chart || !plot || !last || typeof last.price !== 'number' || !isFinite(last.price)) {
      hide();
      return;
    }
    const y = priceToY(chart, last.price, 0);
    if (y === null || !isFinite(y)) {
      hide();
      return;
    }
    const color = last.rising
      ? resolveColor(options.upColor, '#0ecb81')
      : resolveColor(options.downColor, '#f6465d');
    const visible = y >= plot.y && y <= plot.y + plot.height;
    const pinned = Math.min(Math.max(y, plot.y), plot.y + plot.height);

    line.style.display = visible ? 'block' : 'none';
    line.style.left = `${plot.x}px`;
    line.style.top = `${y}px`;
    line.style.width = `${plot.width}px`;
    line.style.borderTop = `1px dashed ${color}`;

    const left = plot.x + plot.width + 2;
    const width = Math.max(40, Math.min(92, box.width - left - 2));
    tag.style.display = 'block';
    tag.style.left = `${left}px`;
    tag.style.width = `${width}px`;
    tag.style.top = `${pinned - 9}px`;
    tag.style.background = color;
    tag.textContent = options.label ? options.label(last.price) : formatPrice(last.price, options.precision);
  };

  refresh();

  return {
    layer: surface.layer,
    lineElement: line,
    tagElement: tag,
    refresh,
    destroy() {
      line.remove();
      tag.remove();
      surface.destroy();
    },
  };
}
