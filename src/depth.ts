import type { SeriesOption } from '@damoqiongqiu/ice-chart';
import { resolveTerminalMessages } from './messages';
import type { TerminalMessages } from './messages';
import type { OrderBookLevel } from './orderBook';

/**
 * 深度图（盘口累计深度）。
 *
 * 上游 `ice-chart` 没有「深度图」这个概念，本包只做交易语义 —— 所以这里只产出**两条面积系列**
 * （买 / 卖），坐标轴与 pane 由调用方拼（与 `createRsiPaneOption` 那批 helper 同一分工）。
 *
 * 口径（与主流盘面一致，实测对过）：
 * - 输入是**从最优价开始**的盘口梯子（与 `OrderBookData` 的约定一致，见 `orderBook.ts`）；
 * - 累计量**从最优价往外**累加；
 * - 输出按**价格升序**排好：买盘升序时累计量递减、卖盘递增，于是两条面积在中间价交汇。
 */

export interface DepthBook {
  asks?: OrderBookLevel[];
  bids?: OrderBookLevel[];
}

/**
 * 一侧的累计深度：从最优价往外累加，按**价格升序**返回（`x` = 价格、`y` = 累计量）。
 *
 * 为什么必须排序：面积 / 折线系列按点的顺序连线，而盘口梯子给的是「最优价在前」
 * （买盘价格降序、卖盘升序），照原样画出来买盘那条线会左右翻转。
 * 价格非法的档直接跳过，别让它污染整条线。
 */
export function cumulativeDepth(levels: OrderBookLevel[] | undefined): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  let running = 0;
  for (const level of levels || []) {
    const price = Number(level && level.price);
    if (!isFinite(price)) continue;
    const size = Number(level && level.size);
    running += isFinite(size) ? size : 0;
    out.push({ x: price, y: running });
  }
  return out.sort((a, b) => a.x - b.x);
}

/**
 * 深度图的两条面积系列（买 / 卖）。
 *
 * 返回的是**系列数组**，调用方自己去拼 pane 的 option —— 并且记得把 x 轴设成**数值轴**：
 * 深度图的横轴是价格、不是时间，写成类目轴的话数值 x 会映射到 NaN，整张图空白。
 */
export function createDepthSeries(
  book: DepthBook,
  spec: {
    upColor?: string;
    downColor?: string;
    /** 文案目录（两条序列名从它取，见 `indicators.depthBid` / `depthAsk`）。 */
    messages?: Partial<TerminalMessages> | 'zh' | 'en';
  } = {}
): SeriesOption[] {
  const text = resolveTerminalMessages(spec.messages).indicators;
  return [
    {
      id: 'depth-bid',
      type: 'area',
      name: text.depthBid,
      color: spec.upColor || '#0ecb81',
      lineWidth: 1.4,
      data: cumulativeDepth(book && book.bids),
    },
    {
      id: 'depth-ask',
      type: 'area',
      name: text.depthAsk,
      color: spec.downColor || '#f6465d',
      lineWidth: 1.4,
      data: cumulativeDepth(book && book.asks),
    },
  ] as SeriesOption[];
}

/**
 * 深度图横轴的**价格区间**（把两条系列合起来取 min / max）。
 *
 * 调用方在「切进深度图」和「盘口每推一次」时用它 `setDomain('x', …)`：数值轴的视图是**保留**的，
 * 不贴合的话横轴会停在上一份数据（或干脆停在切换前那套类目域）上，画面整个空掉。
 * 区间退化（只有一个价位 / 全是非法值）时返回 `null`，调用方跳过即可。
 */
export function depthPriceRange(series: SeriesOption[]): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const item of series || []) {
    for (const row of ((item && item.data) || []) as Array<{ x?: unknown }>) {
      const x = Number(row && row.x);
      if (!isFinite(x)) continue;
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
  }
  return isFinite(lo) && isFinite(hi) && hi > lo ? [lo, hi] : null;
}
