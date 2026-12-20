import type { CandleDatum } from '../types';
import type { DepthLevel, DepthMessage, PositionDatum } from './topics';
import { RealtimeParseError, asArray, parseNumber } from './parse';
import type { ParsedPayload, TopicParser } from './parse';

/**
 * **领域解析器工厂**：内置 topic（K 线 / 深度 / 仓位）的统一解析抽象。
 *
 * 每个工厂产出一个 `TopicParser`（`message` + `snapshot`）：
 * - `message`：WS 帧 → 已规范的载荷（可一帧多条 / 多条 key）；
 * - `snapshot`：REST 响应体 → 同一套规范的快照载荷。
 * WS 与 REST 可以共用同一份字段映射（`bar` / `rows`、`level`、`item`），也可以各自给 `snapshot`；
 * 字段映射本身用 `createRecordParser`（见 `parse.ts`）声明，产出物可单测、可复用。
 *
 * 用法：`createCandleTopic({ subscribe, parser: createCandleParser({...}) })`；
 * 自定义 topic 用 `attachTopicParser(topic, parser)`。
 */

export interface ParserItemContext<TParams = any> {
  /** 订阅 key（topic 内 key，如 `BTCUSDT:1m`）。 */
  key: string;
  /** 数据来源：WS 推送 `'ws'` / REST 轮询 `'rest'`。 */
  source: 'ws' | 'rest';
  /** 订阅参数（REST snapshot 一定有；WS message 解析阶段 hub 还不知道订阅参数，为 undefined）。 */
  params?: TParams;
}

function ensureCandleBar(bar: any, context: { key: string }): CandleDatum {
  if (!bar || typeof bar !== 'object' || Array.isArray(bar)) {
    throw new RealtimeParseError(`K 线数据不是对象（key=${context.key}）`);
  }
  const x = (bar as any).x;
  if (x === undefined || x === null || x === '') {
    throw new RealtimeParseError(`K 线缺少 x（key=${context.key}）`, { field: 'x' });
  }
  const o = parseNumber((bar as any).o);
  const h = parseNumber((bar as any).h);
  const l = parseNumber((bar as any).l);
  const c = parseNumber((bar as any).c);
  if (o === null || h === null || l === null || c === null) {
    throw new RealtimeParseError(`K 线的 o/h/l/c 不是有效数字（key=${context.key}）`, { field: 'o' });
  }
  const v = parseNumber((bar as any).v);
  return { ...(bar as any), x, o, h, l, c, v: v === null ? 0 : v };
}

/** WS 事件（`bar` 是原始 K 线源，或已规范的 `CandleDatum`——取决于是否给了 `spec.bar`）。 */
export interface CandleRawEvent {
  key: string;
  bar: any;
  /** 这一根是否已收盘（可选）。 */
  closed?: boolean;
}

/** K 线 topic 的规范载荷：单根事件或 REST 快照。 */
export type CandlePayload = { bar: CandleDatum; closed?: boolean } | { bars: CandleDatum[] };

export type CandleParser<TParams = any> = TopicParser<TParams, CandlePayload>;

export interface CandleParserSpec<TParams = any> {
  /** WS 帧过滤（返回 false 直接忽略该帧；可选）。 */
  match?: (message: unknown) => boolean;
  /** WS 帧 → 一条或多条事件（key + `bar` 原始源 + `closed?`）；不是本协议的帧返回 null。 */
  message: (message: any) => CandleRawEvent | CandleRawEvent[] | null | undefined;
  /**
   * 原始 K 线源 → `CandleDatum`（**WS 与 REST 共用**，用 `context.source` 区分两侧字段形状）。
   * 给了它，`message` 里的 `bar` 应是原始源；不给则 `message` 里直接给 `CandleDatum`。
   */
  bar?: (rawBar: any, context: ParserItemContext<TParams>) => CandleDatum | null;
  /** REST 响应体 → 原始 K 线源列表（与 `bar` 搭配；不给 `bar` 则列表项须已是 `CandleDatum`）。 */
  rows?: (body: any, context: { params: TParams; key: string }) => unknown[] | null | undefined;
  /** REST 响应体 → 已规范 K 线数组（优先于 `rows + bar`）。 */
  snapshot?: (body: any, context: { params: TParams; key: string }) => CandleDatum[] | null | undefined;
  /** 统一后处理（WS / REST 的每一根都经过）；返回 null 显式丢弃该根。 */
  refine?: (bar: CandleDatum, context: ParserItemContext<TParams>) => CandleDatum | null;
}

/**
 * 建一个 K 线解析器：
 *
 * ```ts
 * const candles = createCandleParser<{ symbol: string; interval: string }>({
 *   match: (m) => m?.e === 'kline',
 *   message: (m) => ({ key: `${m.s}:${m.k.i}`, bar: m.k, closed: m.k.x === true }),
 *   bar: parseBar,                       // 字段映射（WS 的 k 对象 / REST 元组，按 source 分支或共用 schema）
 *   rows: (body) => body,                // REST 数组 → 原始 K 线源 → 复用同一个 bar
 * });
 * ```
 */
export function createCandleParser<TParams = any>(spec: CandleParserSpec<TParams>): CandleParser<TParams> {
  const parseBar = (raw: any, context: ParserItemContext<TParams>, mode: 'raw' | 'normalized'): CandleDatum | null => {
    let candidate = raw;
    if (mode === 'raw' && spec.bar) {
      candidate = spec.bar(raw, context);
      if (candidate === null || candidate === undefined) return null;
    }
    let bar = ensureCandleBar(candidate, { key: context.key });
    if (spec.refine) {
      const refined = spec.refine(bar, context);
      if (refined === null || refined === undefined) return null;
      bar = ensureCandleBar(refined, { key: context.key });
    }
    return bar;
  };
  return {
    message(message: unknown) {
      if (spec.match && !spec.match(message)) return null;
      const events = spec.message(message);
      if (events === null || events === undefined) return null;
      const out: ParsedPayload<CandlePayload>[] = [];
      for (const event of asArray(events)) {
        if (!event || event.key === undefined || event.key === null) continue;
        const key = String(event.key);
        const bar = parseBar(event.bar, { key, source: 'ws' }, 'raw');
        if (!bar) continue;
        out.push({ key, payload: event.closed === true ? { bar, closed: true } : { bar } });
      }
      return out.length ? out : null;
    },
    snapshot(body: unknown, context: { params: TParams; key: string }) {
      let list: unknown[] | null | undefined;
      let normalized = false;
      if (spec.snapshot) {
        list = spec.snapshot(body, context);
        normalized = true;
      } else if (spec.rows) {
        list = spec.rows(body, context);
        normalized = !spec.bar;
      } else {
        return null;
      }
      if (list === null || list === undefined) return null;
      const bars: CandleDatum[] = [];
      for (const raw of asArray(list)) {
        const bar = parseBar(raw, { params: context.params, key: context.key, source: 'rest' }, normalized ? 'normalized' : 'raw');
        if (bar) bars.push(bar);
      }
      return { bars };
    },
  };
}

/** WS 深度事件（原始档位 / 原始序列号）；`type` 缺省为 `'diff'`。 */
export interface DepthRawEvent {
  key: string;
  type?: 'snapshot' | 'diff';
  seq: unknown;
  prevSeq?: unknown;
  bids?: unknown;
  asks?: unknown;
}

export type DepthParser<TParams = any> = TopicParser<TParams, DepthMessage>;

export interface DepthParserSpec<TParams = any> {
  match?: (message: unknown) => boolean;
  /** WS 帧 → 一条或多条深度事件；不是本协议返回 null。 */
  message: (message: any) => DepthRawEvent | DepthRawEvent[] | null | undefined;
  /** REST 响应体 → 快照源 `{ seq, bids, asks }`（原始档位同样过 `level`）；返回 null 忽略。 */
  snapshot?: (body: any, context: { params: TParams; key: string }) => { seq: unknown; bids?: unknown; asks?: unknown } | null | undefined;
  /** 单档解析：默认自动识别 `[price, size]` 与 `{ price, size }`；自定义 `{p,s}` 等字段名时传 `createRecordParser`。 */
  level?: (rawLevel: any, context: ParserItemContext<TParams>) => DepthLevel | null;
  /** 统一后处理（WS / REST 都经过）；返回 null 显式丢弃。 */
  refine?: (message: DepthMessage, context: ParserItemContext<TParams>) => DepthMessage | null;
}

/** 默认单档解析：认 `[price, size]` 元组与 `{ price, size }` 对象（数值字符串可以）。 */
export function parseDepthLevel(raw: any): DepthLevel | null {
  const price = parseNumber(Array.isArray(raw) ? raw[0] : raw && raw.price);
  const size = parseNumber(Array.isArray(raw) ? raw[1] : raw && raw.size);
  return price === null || size === null ? null : { price, size };
}

/** 解析一组档位（非法档位跳过）。 */
export function parseDepthLevels(rawList: unknown, parseLevel: (raw: any) => DepthLevel | null = parseDepthLevel): DepthLevel[] {
  if (!Array.isArray(rawList)) return [];
  const out: DepthLevel[] = [];
  for (const item of rawList) {
    const level = parseLevel(item);
    if (level) out.push(level);
  }
  return out;
}

/**
 * 建一个深度解析器：WS 的快照 / 增量与 REST 快照都归一化成 `DepthMessage`
 * （`{ type:'snapshot'|'diff', seq, prevSeq?, bids, asks }`，档位 `{price,size}`）。
 *
 * ```ts
 * const depth = createDepthParser({
 *   match: (m) => m?.e === 'depthUpdate',
 *   message: (m) => ({ key: m.s, type: 'diff', seq: m.u, prevSeq: m.pu, bids: m.b, asks: m.a }),
 *   snapshot: (body) => ({ seq: body.lastUpdateId, bids: body.bids, asks: body.asks }),
 * });
 * ```
 */
export function createDepthParser<TParams = any>(spec: DepthParserSpec<TParams>): DepthParser<TParams> {
  const levelFn = spec.level || parseDepthLevel;
  const toLevels = (rawList: unknown, context: ParserItemContext<TParams>): DepthLevel[] => {
    if (!Array.isArray(rawList)) return [];
    const out: DepthLevel[] = [];
    for (const item of rawList) {
      const level = levelFn(item, context);
      if (level && isFinite(level.price) && isFinite(level.size)) out.push(level);
    }
    return out;
  };
  const applyRefine = (message: DepthMessage, context: ParserItemContext<TParams>): DepthMessage | null => {
    if (!spec.refine) return message;
    const refined = spec.refine(message, context);
    return refined === null || refined === undefined ? null : refined;
  };
  const buildSnapshot = (seqRaw: unknown, bidsRaw: unknown, asksRaw: unknown, context: ParserItemContext<TParams>): DepthMessage => {
    const seq = parseNumber(seqRaw);
    if (seq === null) throw new RealtimeParseError(`深度快照的 seq 不是有效数字（key=${context.key}）`, { field: 'seq' });
    return { type: 'snapshot', seq, bids: toLevels(bidsRaw, context), asks: toLevels(asksRaw, context) };
  };
  return {
    message(message: unknown) {
      if (spec.match && !spec.match(message)) return null;
      const events = spec.message(message);
      if (events === null || events === undefined) return null;
      const out: ParsedPayload<DepthMessage>[] = [];
      for (const event of asArray(events)) {
        if (!event || event.key === undefined || event.key === null) continue;
        const key = String(event.key);
        const context: ParserItemContext<TParams> = { key, source: 'ws' };
        let built: DepthMessage;
        if ((event.type || 'diff') === 'snapshot') {
          built = buildSnapshot(event.seq, event.bids, event.asks, context);
        } else {
          const seq = parseNumber(event.seq);
          if (seq === null) throw new RealtimeParseError(`深度增量的 seq 不是有效数字（key=${key}）`, { field: 'seq' });
          let prevSeq: number | undefined;
          if (event.prevSeq !== undefined && event.prevSeq !== null) {
            const parsed = parseNumber(event.prevSeq);
            if (parsed === null) throw new RealtimeParseError(`深度增量的 prevSeq 不是有效数字（key=${key}）`, { field: 'prevSeq' });
            prevSeq = parsed;
          }
          built =
            prevSeq === undefined
              ? { type: 'diff', seq, bids: toLevels(event.bids, context), asks: toLevels(event.asks, context) }
              : { type: 'diff', seq, prevSeq, bids: toLevels(event.bids, context), asks: toLevels(event.asks, context) };
        }
        const payload = applyRefine(built, context);
        if (payload) out.push({ key, payload });
      }
      return out.length ? out : null;
    },
    snapshot(body: unknown, context: { params: TParams; key: string }) {
      if (!spec.snapshot) return null;
      const source = spec.snapshot(body, context);
      if (source === null || source === undefined) return null;
      const itemContext: ParserItemContext<TParams> = { params: context.params, key: context.key, source: 'rest' };
      const built = buildSnapshot(source.seq, source.bids, source.asks, itemContext);
      return applyRefine(built, itemContext);
    },
  };
}

/** WS 仓位事件（`positions` 可以是单条 / 数组 / `{positions}`）。 */
export interface PositionRawEvent {
  key: string;
  positions: unknown;
  /** 是否按「全量快照」处理（先清空再写入）；WS 增量默认不替换。 */
  replace?: boolean;
}

/** 仓位 topic 的规范载荷：数组（增量 upsert）或 `{ positions, replace? }`。 */
export type PositionPayload = PositionDatum[] | { positions: PositionDatum[]; replace?: boolean };

export type PositionParser<TParams = any> = TopicParser<TParams, PositionPayload>;

export interface PositionParserSpec<TParams = any> {
  match?: (message: unknown) => boolean;
  message: (message: any) => PositionRawEvent | PositionRawEvent[] | null | undefined;
  /** REST 响应体 → 原始仓位记录（单条 / 数组 / `{positions}`）；轮询结果总是整体替换。 */
  snapshot?: (body: any, context: { params: TParams; key: string }) => unknown;
  /** 原始单条仓位记录 → `PositionDatum`；默认校验 `{ symbol, side, size }`（side 认 long/short、buy/sell、1/-1）。 */
  item?: (raw: any, context: ParserItemContext<TParams>) => PositionDatum | null;
  refine?: (datum: PositionDatum, context: ParserItemContext<TParams>) => PositionDatum | null;
}

function defaultPositionItem(raw: any): PositionDatum | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const symbolRaw = (raw as any).symbol;
  if (symbolRaw === undefined || symbolRaw === null || symbolRaw === '') return null;
  const sideText = String((raw as any).side === undefined || (raw as any).side === null ? '' : (raw as any).side).toLowerCase();
  let side: 'long' | 'short' | null = null;
  if (sideText === 'long' || sideText === 'buy' || sideText === '1' || sideText === 'b') side = 'long';
  else if (sideText === 'short' || sideText === 'sell' || sideText === '-1' || sideText === 's') side = 'short';
  if (!side) return null;
  const size = parseNumber((raw as any).size);
  if (size === null) return null;
  return { ...(raw as any), symbol: String(symbolRaw), side, size };
}

function extractPositionRows(raw: unknown): unknown[] {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'object' && Array.isArray((raw as any).positions)) return (raw as any).positions;
  return [raw];
}

/**
 * 建一个仓位解析器：WS upsert 事件与 REST 全量快照共用同一份 `item` 字段映射；
 * REST 快照产出 `{ positions, replace: true }`（仓位 topic 的 `apply` 会先清空再写入）。
 */
export function createPositionParser<TParams = any>(spec: PositionParserSpec<TParams>): PositionParser<TParams> {
  const parseList = (raw: unknown, context: ParserItemContext<TParams>): PositionDatum[] => {
    const out: PositionDatum[] = [];
    const itemFn = spec.item || defaultPositionItem;
    for (const row of extractPositionRows(raw)) {
      let datum = itemFn(row, context);
      if (datum === null || datum === undefined) continue;
      if (spec.refine) {
        const refined = spec.refine(datum, context);
        if (refined === null || refined === undefined) continue;
        datum = refined;
      }
      out.push(datum);
    }
    return out;
  };
  return {
    message(message: unknown) {
      if (spec.match && !spec.match(message)) return null;
      const events = spec.message(message);
      if (events === null || events === undefined) return null;
      const out: ParsedPayload<PositionPayload>[] = [];
      for (const event of asArray(events)) {
        if (!event || event.key === undefined || event.key === null) continue;
        const key = String(event.key);
        const list = parseList(event.positions, { key, source: 'ws' });
        const payload: PositionPayload = event.replace === true ? { positions: list, replace: true } : list;
        out.push({ key, payload });
      }
      return out.length ? out : null;
    },
    snapshot(body: unknown, context: { params: TParams; key: string }) {
      if (!spec.snapshot) return null;
      const raw = spec.snapshot(body, context);
      const list = parseList(raw, { params: context.params, key: context.key, source: 'rest' });
      return { positions: list, replace: true };
    },
  };
}
