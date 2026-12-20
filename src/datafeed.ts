/**
 * 数据接口契约 + 历史分页器（向左加载更早的 K 线）。
 *
 * 应用实现 `TradingDataProvider`（REST / WS / 本地模拟都行），分页器负责：
 * 去重、并发保护（同一次加载不会发两次请求）、上限裁剪（只留最近 `maxBars` 根）、
 * 游标推进（`nextBefore` 或最老一根的 key/时间）。
 */

export interface HistoryRequest {
  symbol: string;
  interval: string;
  /** 向更早方向翻页的游标（通常是当前最老一根的 x / 时间戳）；首次加载不传。 */
  before?: unknown;
  limit: number;
}

export interface HistoryPage {
  /** 历史 K 线（假定按时间升序，最老在前）。 */
  bars: any[];
  hasMore?: boolean;
  nextBefore?: unknown;
}

export interface BarsSubscriptionParams {
  symbol: string;
  interval: string;
  onBar: (bar: any) => void;
}

export interface TradingDataProvider {
  loadHistory(request: HistoryRequest): Promise<HistoryPage> | HistoryPage;
  subscribeBars?(params: BarsSubscriptionParams): () => void;
  subscribeDepth?(params: { symbol: string; callback: (message: any) => void }): () => void;
  searchSymbols?(query: string): Promise<any[]> | any[];
}

export interface HistoryPagerOptions {
  provider: TradingDataProvider;
  symbol: string;
  interval: string;
  /** 每页根数，默认 200。 */
  pageSize?: number;
  /** 内存里最多保留多少根（只留最近的那一段），默认不限。 */
  maxBars?: number;
  /** 去重键，默认 `x ?? at ?? time`。 */
  keyOf?: (bar: any) => string;
  /** 翻页游标取值，默认 `x ?? at ?? time`。 */
  cursorOf?: (bar: any) => unknown;
  /** 首次加载的 before 游标（一般不用传）。 */
  initialBefore?: unknown;
}

export interface HistoryPagerHandle {
  loadInitial(): Promise<any[]>;
  /** 向更早加载一页，返回新并入（去重后）的根数；正在加载 / 没有更多时返回 0。 */
  loadMore(): Promise<number>;
  bars(): any[];
  hasMore(): boolean;
  loading(): boolean;
  /** 下一次翻页要带的 before 游标。 */
  cursor(): unknown;
  reset(): void;
}

function defaultKey(bar: any): string {
  if (bar && typeof bar === 'object') {
    if (bar.x !== undefined) return String(bar.x);
    if (bar.at !== undefined) return String(bar.at);
    if (bar.time !== undefined) return String(bar.time);
    return JSON.stringify(bar);
  }
  return String(bar);
}

function defaultCursor(bar: any): unknown {
  if (bar && typeof bar === 'object') {
    if (bar.x !== undefined) return bar.x;
    if (bar.at !== undefined) return bar.at;
    if (bar.time !== undefined) return bar.time;
  }
  return bar;
}

export function createHistoryPager(options: HistoryPagerOptions): HistoryPagerHandle {
  const pageSize = options.pageSize && options.pageSize > 0 ? Math.floor(options.pageSize) : 200;
  const maxBars = options.maxBars && options.maxBars > 0 ? Math.floor(options.maxBars) : Infinity;
  const keyOf = options.keyOf || defaultKey;
  const cursorOf = options.cursorOf || defaultCursor;

  let items: any[] = [];
  let keys = new Set<string>();
  let more = true;
  let busy = false;
  let nextCursor: unknown = options.initialBefore;

  const trim = () => {
    if (items.length > maxBars) items = items.slice(items.length - maxBars);
  };

  return {
    async loadInitial() {
      if (busy) return items.slice();
      busy = true;
      try {
        const page = await options.provider.loadHistory({
          symbol: options.symbol,
          interval: options.interval,
          before: options.initialBefore,
          limit: pageSize,
        });
        const bars = (page && Array.isArray(page.bars) ? page.bars : []).slice();
        items = [];
        keys = new Set<string>();
        for (const bar of bars) {
          const key = keyOf(bar);
          if (keys.has(key)) continue;
          keys.add(key);
          items.push(bar);
        }
        trim();
        keys = new Set<string>(items.map((bar) => keyOf(bar)));
        more = page ? page.hasMore !== false && bars.length > 0 : false;
        nextCursor = page && page.nextBefore !== undefined ? page.nextBefore : bars.length ? cursorOf(bars[0]) : options.initialBefore;
        return items.slice();
      } catch (error) {
        items = [];
        keys = new Set<string>();
        more = false;
        return [];
      } finally {
        busy = false;
      }
    },

    async loadMore() {
      if (busy || !more || !items.length) return 0;
      busy = true;
      try {
        const page = await options.provider.loadHistory({
          symbol: options.symbol,
          interval: options.interval,
          before: nextCursor,
          limit: pageSize,
        });
        const bars = page && Array.isArray(page.bars) ? page.bars.slice() : [];
        const fresh: any[] = [];
        for (const bar of bars) {
          const key = keyOf(bar);
          if (keys.has(key)) continue;
          keys.add(key);
          fresh.push(bar);
        }
        if (fresh.length) {
          items = fresh.concat(items);
          trim();
          keys = new Set<string>(items.map((bar) => keyOf(bar)));
        }
        more = !!page && page.hasMore !== false && bars.length > 0;
        if (page && page.nextBefore !== undefined) nextCursor = page.nextBefore;
        else if (bars.length) nextCursor = cursorOf(fresh.length ? fresh[0] : bars[0]);
        return fresh.length;
      } catch (error) {
        return 0;
      } finally {
        busy = false;
      }
    },

    bars: () => items.slice(),
    hasMore: () => more,
    loading: () => busy,
    cursor: () => nextCursor,
    reset() {
      items = [];
      keys = new Set<string>();
      more = true;
      busy = false;
      nextCursor = options.initialBefore;
    },
  };
}
