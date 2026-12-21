import type { CandleDatum } from '../types';

/**
 * **交易语义的 topic 存储**：K 线、深度（盘口）、仓位。
 *
 * 这一层解决的是「同一条流反复推同一份数据」的合并语义，也就是把原始报文变成**可渲染的状态**：
 *
 * - K 线：**同一根反复推**（只有 h/l/c/v 变）→ 就地改；**换了 x** → 接一根新的（上一根算收盘）；
 *   比当前最后一根**更旧**的 → 忽略（乱序报文不能回退画面）。REST 历史与重连回补走 `load()` 按 x 去重合并。
 * - 深度：**快照 + 增量**，增量必须带序列号；**跳号就报 `resync`**（应用据此重取快照 ——
 *   这是盘口协议里最关键的一条，跳过它盘口会悄悄错下去）。
 * - 仓位：数组 upsert（key = symbol + 方向），`size <= 0` 视为平掉。
 */

/** K 线流的一次变更。 */
export interface CandleStreamEvent {
  /** update = 同一根在变；close = 这一根收盘；append = 来了一根新的（前一根即收盘）；ignored = 乱序，丢弃；load = 快照合并。 */
  type: 'update' | 'close' | 'append' | 'ignored' | 'load';
  bar: CandleDatum;
}

export interface CandleStream {
  /** 当前全部 K 线（升序，**拷贝**：改返回值不影响流）。 */
  bars(): CandleDatum[];
  /**
   * 最近 `count` 根（升序，拷贝）。
   *
   * 只要「最后两根」时别用 `bars().slice(-2)` —— 那个会先把整个流复制一遍（2 万根就是 2 万次
   * 引用搬运，每帧一次）；`recent(2)` 只复制要的那几根。
   */
  recent(count: number): CandleDatum[];
  last(): CandleDatum | null;
  size(): number;
  /** 应用一条推送：就地改 / 接新的 / 丢弃乱序。 */
  apply(bar: CandleDatum, closed?: boolean): CandleStreamEvent;
  /** 合并一段快照（历史 / 重连回补）：按 x 去重，`replace` 为真时整体替换。 */
  load(bars: CandleDatum[], options?: { replace?: boolean }): CandleDatum[];
  on(listener: (event: CandleStreamEvent) => void): () => void;
  clear(): void;
}

function barKey(bar: CandleDatum): string {
  return String(bar && bar.x);
}

/**
 * 建一个 K 线流（内存里最近 `limit` 根，默认 20000）。
 *
 * 不碰图表、不碰网络 —— 只管「这条流现在是什么」。应用拿 `apply()` 的返回值或 `on()` 事件
 * 决定要不要刷新图表（通常配合 hub 的按帧合并）。
 */
export function createCandleStream(options: { limit?: number } = {}): CandleStream {
  const limit = Math.max(1, options.limit ?? 20000);
  let bars: CandleDatum[] = [];
  /**
   * 头部已淘汰的偏移：超出 `limit` 时只把 `head` 往前挪（O(1)），不每根 `splice(0, n)`
   * 搬整个数组；攒够一批（或过半）再压实。
   */
  let head = 0;
  const listeners = new Set<(event: CandleStreamEvent) => void>();

  const size = () => bars.length - head;
  const snapshot = () => (head === 0 ? bars.slice() : bars.slice(head));
  const compact = () => {
    if (head > 0 && (head >= 4096 || head * 2 >= bars.length)) {
      bars = bars.slice(head);
      head = 0;
    }
  };
  const trim = () => {
    if (size() > limit) {
      head = bars.length - limit;
      compact();
    }
  };

  const emit = (event: CandleStreamEvent) => {
    for (const listener of Array.from(listeners)) {
      try {
        listener(event);
      } catch {
        /* 单个监听器出错不影响别人 */
      }
    }
    return event;
  };

  const apply = (bar: CandleDatum, closed = false): CandleStreamEvent => {
    if (!bar || bar.x === undefined || bar.x === null) return emit({ type: 'ignored', bar });
    const last = size() ? bars[bars.length - 1] : null;
    if (!last) {
      // 清空之后 head 可能还留着旧偏移（`clear()` 已归零，这里兜个底）
      if (head > 0) {
        bars = [];
        head = 0;
      }
      bars.push(bar);
      return emit({ type: closed ? 'close' : 'update', bar });
    }
    const incoming = barKey(bar);
    const current = barKey(last);
    if (incoming === current) {
      bars[bars.length - 1] = bar;
      return emit({ type: closed ? 'close' : 'update', bar });
    }
    // 乱序（类目 key 是稳定的字符串，直接比字符串即可；数值轴场景请自行换成数值比较）
    if (incoming < current) return emit({ type: 'ignored', bar });
    bars.push(bar);
    trim();
    return emit({ type: 'append', bar });
  };

  const load = (incoming: CandleDatum[], loadOptions: { replace?: boolean } = {}): CandleDatum[] => {
    const list = Array.isArray(incoming) ? incoming.filter((bar) => bar && bar.x !== undefined && bar.x !== null) : [];
    if (!list.length) return snapshot();
    if (loadOptions.replace) {
      bars = list.slice(-limit);
      head = 0;
      return snapshot();
    }
    // 快照通常是「一段历史 / 回补」—— 按 x 升序（REST 一般也是升序或整体倒序过一次）。
    // 两段都有序时走线性归并（O(n+m)），不再整表 Map + 全量 sort（O(n log n) + 两次分配）；
    // 乱序快照仍退回旧算法，结果完全一致（同 x 以后到的为准）。
    let sorted = true;
    for (let i = 1; i < list.length; i++) {
      if (barKey(list[i]) < barKey(list[i - 1])) {
        sorted = false;
        break;
      }
    }
    const base = snapshot();
    if (sorted) {
      const merged: CandleDatum[] = [];
      let i = 0;
      let j = 0;
      while (i < base.length && j < list.length) {
        const a = barKey(base[i]);
        const b = barKey(list[j]);
        if (a < b) merged.push(base[i++]);
        else if (a > b) merged.push(list[j++]);
        else {
          merged.push(list[j++]);
          i++;
        }
      }
      while (i < base.length) merged.push(base[i++]);
      while (j < list.length) merged.push(list[j++]);
      bars = merged.length > limit ? merged.slice(merged.length - limit) : merged;
      head = 0;
    } else {
      const map = new Map<string, CandleDatum>();
      for (const bar of base) map.set(barKey(bar), bar);
      for (const bar of list) map.set(barKey(bar), bar);
      const merged = Array.from(map.values()).sort((a, b) => (barKey(a) < barKey(b) ? -1 : barKey(a) > barKey(b) ? 1 : 0));
      bars = merged.length > limit ? merged.slice(merged.length - limit) : merged;
      head = 0;
    }
    emit({ type: 'load', bar: list[list.length - 1] });
    return snapshot();
  };

  return {
    bars: snapshot,
    recent: (count) => {
      const n = Math.max(0, Math.floor(Number(count) || 0));
      if (!n || !size()) return [];
      return bars.slice(Math.max(head, bars.length - n));
    },
    last: () => (size() ? bars[bars.length - 1] : null),
    size,
    apply,
    load,
    on: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clear: () => {
      bars = [];
      head = 0;
    },
  };
}

/** 深度（盘口）的一档。 */
export interface DepthLevel {
  price: number;
  size: number;
}

export interface DepthSnapshotMessage {
  type: 'snapshot';
  /** 快照序列号。 */
  seq: number;
  bids: DepthLevel[];
  asks: DepthLevel[];
}

export interface DepthDiffMessage {
  type: 'diff';
  /** 本条增量的序列号。 */
  seq: number;
  /** 上一条的序列号（对不上就说明中间丢包，要重取快照）。 */
  prevSeq?: number;
  bids: DepthLevel[];
  asks: DepthLevel[];
}

export type DepthMessage = DepthSnapshotMessage | DepthDiffMessage;

export interface DepthStoreEvent {
  /** applied = 增量接上了；snapshot = 换了快照；resync = 序列号跳号，请重取快照；ignored = 丢弃。 */
  type: 'applied' | 'snapshot' | 'resync' | 'ignored';
  seq?: number;
}

export interface DepthStore {
  book(): { bids: DepthLevel[]; asks: DepthLevel[]; seq: number } | null;
  apply(message: DepthMessage): DepthStoreEvent;
  on(listener: (event: DepthStoreEvent) => void): () => void;
  clear(): void;
}

/** 建一个深度存储（默认只留每侧 50 档）。 */
export function createDepthStore(options: { depth?: number } = {}): DepthStore {
  const depth = Math.max(1, options.depth ?? 50);
  let store: { bids: Map<number, number>; asks: Map<number, number>; seq: number } | null = null;
  const listeners = new Set<(event: DepthStoreEvent) => void>();
  const emit = (event: DepthStoreEvent) => {
    for (const listener of Array.from(listeners)) {
      try {
        listener(event);
      } catch {
        /* ignore */
      }
    }
    return event;
  };
  const applyLevels = (target: Map<number, number>, levels: DepthLevel[]) => {
    for (const level of levels || []) {
      const price = Number(level.price);
      const size = Number(level.size);
      if (!isFinite(price)) continue;
      if (!isFinite(size) || size <= 0) target.delete(price);
      else target.set(price, size);
    }
  };
  const sorted = () => {
    if (!store) return null;
    const bids = Array.from(store.bids.entries())
      .sort((a, b) => b[0] - a[0])
      .slice(0, depth)
      .map(([price, size]) => ({ price, size }));
    const asks = Array.from(store.asks.entries())
      .sort((a, b) => a[0] - b[0])
      .slice(0, depth)
      .map(([price, size]) => ({ price, size }));
    return { bids, asks, seq: store.seq };
  };

  return {
    book: sorted,
    apply: (message) => {
      if (!message || !isFinite(Number(message.seq))) return emit({ type: 'ignored' });
      if (message.type === 'snapshot') {
        store = { bids: new Map(), asks: new Map(), seq: Number(message.seq) };
        applyLevels(store.bids, message.bids);
        applyLevels(store.asks, message.asks);
        return emit({ type: 'snapshot', seq: store.seq });
      }
      if (!store) return emit({ type: 'resync', seq: Number(message.seq) });
      const seq = Number(message.seq);
      // 允许两种常见口径：显式 prevSeq 对账，或「差 1」的连续编号
      const expected = message.prevSeq === undefined ? store.seq + 1 : Number(message.prevSeq);
      if (expected !== store.seq) return emit({ type: 'resync', seq });
      applyLevels(store.bids, message.bids);
      applyLevels(store.asks, message.asks);
      store.seq = seq;
      return emit({ type: 'applied', seq });
    },
    on: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clear: () => {
      store = null;
    },
  };
}

/** 仓位（不同交易所字段差异很大，所以只约定「按 symbol + 方向 upsert」这一层）。 */
export interface PositionDatum {
  symbol: string;
  side: 'long' | 'short';
  size: number;
  entryPrice?: number;
  [key: string]: unknown;
}

export interface PositionStore {
  list(): PositionDatum[];
  apply(message: PositionDatum | PositionDatum[] | { positions: PositionDatum[] }): PositionDatum[];
  on(listener: (positions: PositionDatum[]) => void): () => void;
  clear(): void;
}

/** 建一个仓位存储（`size <= 0` 视为平掉，直接从列表里摘掉）。 */
export function createPositionStore(): PositionStore {
  const items = new Map<string, PositionDatum>();
  const listeners = new Set<(positions: PositionDatum[]) => void>();
  const snapshot = () => Array.from(items.values());
  const publish = () => {
    const list = snapshot();
    for (const listener of Array.from(listeners)) {
      try {
        listener(list);
      } catch {
        /* ignore */
      }
    }
    return list;
  };
  return {
    list: snapshot,
    apply: (message) => {
      const list = Array.isArray(message) ? message : message && Array.isArray((message as any).positions) ? (message as any).positions : [message];
      for (const item of list as PositionDatum[]) {
        if (!item || !item.symbol) continue;
        const key = `${item.symbol}|${item.side}`;
        if (!isFinite(Number(item.size)) || Number(item.size) <= 0) items.delete(key);
        else items.set(key, { ...item, size: Number(item.size) });
      }
      return publish();
    },
    on: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clear: () => {
      items.clear();
      publish();
    },
  };
}
