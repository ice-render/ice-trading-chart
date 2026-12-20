import { FakeSocket, installFakeRaf } from './setup/fake-socket';
import {
  RealtimeParseError,
  asArray,
  attachTopicParser,
  createCandleParser,
  createCandleTopic,
  createDepthParser,
  createPositionParser,
  createRealtimeHub,
  createRecordParser,
  getPath,
  maybeJson,
  parseNumber,
  parseRows,
  parseTimestamp,
} from '../src/index';
import type {
  CandleDatum,
  CandleStream,
  DepthMessage,
  PositionDatum,
} from '../src/index';

/**
 * 解析抽象层：
 * - 基础件（getPath / parseNumber / parseTimestamp / maybeJson / createRecordParser / parseRows）
 * - 领域解析器（createCandleParser / createDepthParser / createPositionParser：WS 与 REST 共用）
 * - attachTopicParser（自定义 topic 接同一套解析器）
 * - hub 端到端：自定义协议（批量帧 / 自定义 REST 包装）走 parser 跑通 WS + fallback
 */
describe('解析基础件', () => {
  it('getPath：点号 / 数组下标 / 引号键；缺失返回 undefined', () => {
    const source = { data: [{ price: '1.5', tags: { a: 1 } }], 'a.b': 7 };
    expect(getPath(source, 'data[0].price')).toBe('1.5');
    expect(getPath(source, 'data[0].tags.a')).toBe(1);
    expect(getPath(source, 'data[2].x')).toBeUndefined();
    expect(getPath(source, "[0].k")).toBeUndefined();
    expect(getPath([{ k: 'v' }], '[0].k')).toBe('v');
    expect(getPath(source, 'a.b')).toBeUndefined();
    expect(getPath({ 'a.b': 7 }, "['a.b']")).toBe(7);
  });

  it('asArray / parseNumber / maybeJson', () => {
    expect(asArray(null)).toEqual([]);
    expect(asArray(undefined)).toEqual([]);
    expect(asArray(1)).toEqual([1]);
    expect(asArray([1, 2])).toEqual([1, 2]);

    expect(parseNumber(' 1.25 ')).toBe(1.25);
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('abc')).toBeNull();
    expect(parseNumber(NaN)).toBeNull();
    expect(parseNumber(true)).toBeNull();
    expect(parseNumber(null)).toBeNull();

    expect(maybeJson('{"a":1}')).toEqual({ a: 1 });
    expect(maybeJson('not json')).toBe('not json');
    expect(maybeJson({ a: 1 })).toEqual({ a: 1 });
  });

  it('parseTimestamp：ms / s / us / auto / ISO', () => {
    expect(parseTimestamp(1700000000000, 'ms')).toBe(1700000000000);
    expect(parseTimestamp(1700000000, 's')).toBe(1700000000000);
    expect(parseTimestamp(1700000000000000, 'us')).toBe(1700000000000);
    expect(parseTimestamp(1700000000)).toBe(1700000000000);
    expect(parseTimestamp(1700000000000)).toBe(1700000000000);
    expect(parseTimestamp(1700000000000000)).toBe(1700000000000);
    expect(parseTimestamp('1700000000000')).toBe(1700000000000);
    expect(parseTimestamp('2026-12-20T12:00:00.000Z')).toBe(Date.UTC(2026, 11, 20, 12, 0, 0));
    expect(parseTimestamp(new Date(Date.UTC(2026, 0, 1)))).toBe(Date.UTC(2026, 0, 1));
    expect(parseTimestamp('nope')).toBeNull();
    expect(parseTimestamp(undefined)).toBeNull();
  });
});

describe('createRecordParser', () => {
  it('字段映射：别名路径 / 转换 / 默认值 / 简写', () => {
    const parseBar = createRecordParser<{ at: number; open: number; high: number; low: number; close: number; volume: number; note: string }>({
      at: { from: ['openTime', 't', '[0]'], parse: (v) => parseTimestamp(v, 'ms') as number, required: true },
      open: { from: ['o', '[1]'], parse: parseNumber as (v: any) => number, required: true },
      high: { from: ['h', '[2]'], parse: parseNumber as (v: any) => number, required: true },
      low: { from: ['l', '[3]'], parse: parseNumber as (v: any) => number, required: true },
      close: { from: ['c', '[4]'], parse: parseNumber as (v: any) => number, required: true },
      volume: { from: ['v', '[5]'], parse: (v) => parseNumber(v) ?? 0 },
      note: { default: 'n/a' },
    });
    const fromObject = parseBar({ t: '1700000000000', o: '10', h: '12', l: '9', c: '11', v: '100.5' }, undefined);
    expect(fromObject).toEqual({ at: 1700000000000, open: 10, high: 12, low: 9, close: 11, volume: 100.5, note: 'n/a' });
    const fromTuple = parseBar(['1700000000000', '10', '12', '9', '11', '7'], undefined);
    expect(fromTuple).toEqual({ at: 1700000000000, open: 10, high: 12, low: 9, close: 11, volume: 7, note: 'n/a' });
  });

  it('required 缺失 / 解析为空抛 RealtimeParseError（带 field）；onInvalid:skip + onError', () => {
    const errors: RealtimeParseError[] = [];
    const strict = createRecordParser<{ symbol: string; size: number }>({
      symbol: { required: true },
      size: { parse: parseNumber as (v: any) => number, required: true },
    });
    expect(() => strict({ symbol: 'BTC' }, undefined)).toThrow(RealtimeParseError);
    try {
      strict({ symbol: 'BTC', size: 'abc' }, undefined);
    } catch (error) {
      expect(error).toBeInstanceOf(RealtimeParseError);
      expect((error as RealtimeParseError).field).toBe('size');
    }
    const lenient = createRecordParser<{ symbol: string; size: number }>(
      { symbol: { required: true }, size: { parse: parseNumber as (v: any) => number, required: true } },
      { onInvalid: 'skip', onError: (error) => errors.push(error) }
    );
    expect(lenient({ symbol: 'BTC' }, undefined)).toBeNull();
    expect(errors).toHaveLength(1);
    expect(errors[0].field).toBe('size');
  });

  it('transform 可派生/丢弃；many 批量跳过 null 与坏行', () => {
    const parseRow = createRecordParser<{ x: string; close: number; up: boolean }>(
      {
        x: { parse: (v) => String(v), required: true },
        close: { parse: parseNumber as (v: any) => number, required: true },
        up: { from: 'close', parse: (v) => Number(v) >= 10 },
      },
      {
        transform: (record) => (record.close < 0 ? null : record),
        onInvalid: 'skip',
      }
    );
    expect(parseRow({ x: 1, close: '12' }, undefined)).toEqual({ x: '1', close: 12, up: true });
    expect(parseRow({ x: 2, close: '-1' }, undefined)).toBeNull();
    const rows = parseRow.many([{ x: 1, close: '12' }, { x: 2, close: 'bad' }, { x: 3, close: '9' }], undefined);
    expect(rows).toEqual([
      { x: '1', close: 12, up: true },
      { x: '3', close: 9, up: false },
    ]);
  });

  it('parseRows：任意映射 + 自动跳过 null/undefined', () => {
    const out = parseRows([{ v: 1 }, { v: 2 }, { v: 3 }], (row, index) => {
      const n = parseNumber(row.v);
      return n === null || index === 1 ? null : n * 10;
    });
    expect(out).toEqual([10, 30]);
    expect(parseRows([{ v: 1 }, { v: 2 }], (row, index) => (index === 1 ? undefined : parseNumber(row.v)! * 10))).toEqual([10]);
    expect(parseRows({ v: 5 }, (row) => parseNumber(row.v))).toEqual([5]);
  });
});

describe('createCandleParser（WS + REST 共用字段映射）', () => {
  const barSchema = {
    x: { from: 'ts', parse: (v: any) => String(parseTimestamp(v)) },
    at: { from: 'ts', parse: (v: any) => parseTimestamp(v) as number },
    o: { from: 'open', parse: parseNumber as (v: any) => number, required: true },
    h: { from: 'high', parse: parseNumber as (v: any) => number, required: true },
    l: { from: 'low', parse: parseNumber as (v: any) => number, required: true },
    c: { from: 'close', parse: parseNumber as (v: any) => number, required: true },
    v: { from: 'vol', parse: (v: any) => parseNumber(v) ?? 0 },
  };
  const parseBar = createRecordParser<CandleDatum>(barSchema as any);

  it('message：一帧多根 → 多条 payload；closed 透传；refine 丢弃非法根', () => {
    const p = createCandleParser<{ symbol: string; interval: string }>({
      match: (message: any) => !!message && message.kind === 'candles',
      message: (message: any) =>
        (message.bars || []).map((row: any) => ({
          key: `${message.market.id}:${message.interval}`,
          bar: row,
          closed: row.done === true,
        })),
      bar: (raw: any) => parseBar(raw, undefined),
      refine: (bar) => (Number(bar.c) <= 0 ? null : bar),
    });
    const result = p.message({
      kind: 'candles',
      market: { id: 'BTC-USDT' },
      interval: '1m',
      bars: [
        { ts: 1700000000000, open: 10, high: 12, low: 9, close: 11, vol: 5 },
        { ts: 1700000060000, open: 11, high: 13, low: 10, close: 0, vol: 6 },
        { ts: 1700000120000, open: 11, high: 14, low: 10, close: 13, vol: 7, done: true },
      ],
    });
    expect(Array.isArray(result)).toBe(true);
    const list = result as any[];
    expect(list).toHaveLength(2);
    expect(list[0].key).toBe('BTC-USDT:1m');
    expect(list[0].payload.bar).toMatchObject({ x: '1700000000000', at: 1700000000000, o: 10, c: 11, v: 5 });
    expect(list[0].payload.closed).toBeUndefined();
    expect(list[1].payload.bar.c).toBe(13);
    expect(list[1].payload.closed).toBe(true);
    expect(p.message({ other: true })).toBeNull();
  });

  it('snapshot：REST 响应走同一个 bar 字段映射（rows + bar），产出 { bars }', () => {
    const p = createCandleParser<{ symbol: string; interval: string }>({
      message: () => null,
      bar: (raw: any) => parseBar(raw, undefined),
      rows: (body: any) => (body && body.result && Array.isArray(body.result.list) ? body.result.list : null),
    });
    const payload = p.snapshot(
      {
        code: 0,
        result: {
          list: [
            { ts: 1700000000000, open: 10, high: 12, low: 9, close: 11, vol: 5 },
            { ts: 1700000060000, open: 11, high: 13, low: 10, close: 12, vol: 6 },
          ],
        },
      },
      { params: { symbol: 'BTC-USDT', interval: '1m' }, key: 'BTC-USDT:1m' }
    );
    expect(payload!.bars.map((b) => b.c)).toEqual([11, 12]);
    expect(p.snapshot({ code: 1 }, { params: { symbol: 'X', interval: '1m' }, key: 'X:1m' })).toBeNull();
  });

  it('bar 解析失败抛 RealtimeParseError（带 field）', () => {
    const p = createCandleParser({
      message: () => ({ key: 'k', bar: { x: '1', o: 1, h: 2, l: 1 } }),
    });
    expect(() => p.message({ any: 1 })).toThrow(RealtimeParseError);
  });
});

describe('createDepthParser（WS 快照/增量 + REST 快照）', () => {
  it('自定义档位字段 {p,s} 与字符串 seq；snapshot 与 diff 归一化', () => {
    const parseLevel = createRecordParser<{ price: number; size: number }>(
      {
        price: { from: 'p', parse: parseNumber as (v: any) => number, required: true },
        size: { from: 's', parse: parseNumber as (v: any) => number, required: true },
      },
      { onInvalid: 'skip' }
    );
    const parser = createDepthParser<{ symbol: string }>({
      match: (message: any) => !!message && message.ch === 'book',
      message: (message: any) => ({
        key: message.sym,
        type: 'diff',
        seq: message.seq,
        prevSeq: message.prevSeq,
        bids: message.bids,
        asks: message.asks,
      }),
      snapshot: (body: any) => ({ seq: body.result.lastSeq, bids: body.result.bids, asks: body.result.asks }),
      level: (raw) => {
        const level = parseLevel(raw, undefined);
        return level ? { price: Number(level.price), size: Number(level.size) } : null;
      },
    });
    const frame = parser.message({
      ch: 'book',
      sym: 'ETH',
      seq: '102',
      prevSeq: '101',
      bids: [{ p: '10', s: '2' }, { p: 'bad', s: '1' }],
      asks: [{ p: '11', s: '0' }],
    }) as any[];
    expect(frame).toHaveLength(1);
    expect(frame[0].key).toBe('ETH');
    expect(frame[0].payload).toEqual({
      type: 'diff',
      seq: 102,
      prevSeq: 101,
      bids: [{ price: 10, size: 2 }],
      asks: [{ price: 11, size: 0 }],
    });
    const snap = parser.snapshot(
      { result: { lastSeq: '200', bids: [{ p: '9', s: '1' }], asks: [{ p: '10', s: '2' }] } },
      { params: { symbol: 'ETH' }, key: 'ETH' }
    );
    expect(snap).toEqual({ type: 'snapshot', seq: 200, bids: [{ price: 9, size: 1 }], asks: [{ price: 10, size: 2 }] });
  });

  it('默认档位认 [price, size] 与 {price, size}；seq 非法抛错', () => {
    const parser = createDepthParser({
      message: (msg: any) =>
        msg && msg.e === 'depth'
          ? {
              key: msg.s,
              type: msg.snapshot ? ('snapshot' as const) : ('diff' as const),
              seq: msg.u,
              prevSeq: msg.pu,
              bids: msg.b,
              asks: msg.a,
            }
          : null,
    });
    const hit = parser.message({
      e: 'depth',
      s: 'BTC',
      snapshot: true,
      u: '5',
      b: [['100', '1'], [101, 2]],
      a: [{ price: 102, size: 3 }],
    }) as any;
    expect((hit[0].payload as DepthMessage)).toEqual({
      type: 'snapshot',
      seq: 5,
      bids: [{ price: 100, size: 1 }, { price: 101, size: 2 }],
      asks: [{ price: 102, size: 3 }],
    });
    expect(() => parser.message({ e: 'depth', s: 'BTC', u: 'x' })).toThrow(RealtimeParseError);
  });
});

describe('createPositionParser', () => {
  it('自定义 item 映射 + WS upsert / REST replace 快照', () => {
    const parseItem = createRecordParser<PositionDatum>({
      symbol: { from: 'instId', required: true },
      side: { from: 'posSide', parse: (v) => (String(v).toLowerCase() === 'short' ? 'short' : 'long'), required: true },
      size: { from: 'pos', parse: parseNumber as (v: any) => number, required: true },
      entryPrice: { from: 'avgPx', parse: (v) => parseNumber(v) ?? undefined },
    });
    const parser = createPositionParser({
      message: (msg: any) =>
        msg && msg.ch === 'positions' ? { key: 'account', positions: msg.rows } : null,
      snapshot: (body: any) => body.result || null,
      item: (raw, ctx) => {
        if (raw && raw.bad) return null;
        return parseItem(raw, ctx);
      },
    });
    const ws = parser.message({
      ch: 'positions',
      rows: [
        { instId: 'BTC-USDT', posSide: 'long', pos: '2', avgPx: '46000' },
        { instId: 'ETH-USDT', posSide: 'short', pos: '5' },
        { bad: true },
      ],
    }) as any[];
    expect(ws[0].payload).toEqual([
      { symbol: 'BTC-USDT', side: 'long', size: 2, entryPrice: 46000 },
      { symbol: 'ETH-USDT', side: 'short', size: 5 },
    ]);
    const snap = parser.snapshot({ result: [{ instId: 'BTC-USDT', posSide: 'long', pos: '3' }] }, { params: {}, key: 'account' });
    expect(snap).toEqual({ positions: [{ symbol: 'BTC-USDT', side: 'long', size: 3 }], replace: true });
  });

  it('默认 item：校验 symbol/side/size，side 认 buy/sell、1/-1', () => {
    const parser = createPositionParser({
      message: (msg: any) => ({ key: 'account', positions: msg && msg.data }),
    });
    const hit = parser.message({
      data: [
        { symbol: 'BTC', side: 'buy', size: '1.5' },
        { symbol: 'ETH', side: '-1', size: 2 },
        { symbol: 'SOL', side: 'weird', size: 1 },
        { side: 'long', size: 1 },
      ],
    }) as any[];
    expect(hit[0].payload).toEqual([
      { symbol: 'BTC', side: 'long', size: 1.5 },
      { symbol: 'ETH', side: 'short', size: 2 },
    ]);
  });
});

describe('attachTopicParser（自定义 topic 接同一套解析器）', () => {
  it('decode 走 parser.message（批量），fallback.parse 走 parser.snapshot', () => {
    interface Tick { value: number }
    const parser = {
      message: (message: any) =>
        message && message.ch === 'tick'
          ? [
              { key: 'A', payload: { value: Number(message.a) } },
              { key: 'B', payload: { value: Number(message.b) } },
            ]
          : null,
      snapshot: (body: any) => ({ value: Number(body.v) }),
    };
    const topic = attachTopicParser(
      {
        name: 'tick',
        keyOf: (params: { id: string }) => params.id,
        subscribe: (params: { id: string }) => ({ op: 'sub', id: params.id }),
        apply: (store, payload: any) => ({ data: payload as Tick, kind: 'tick' }),
        fallback: { path: (params: { id: string }, ctx: { baseUrl: string }) => `${ctx.baseUrl}/tick/${params.id}` },
      },
      parser
    );
    const decoded = topic.decode({ ch: 'tick', a: '1', b: '2' }) as any[];
    expect(decoded.map((d) => `${d.key}:${d.payload.value}`)).toEqual(['A:1', 'B:2']);
    expect(topic.fallback!.parse!({ v: '9' }, { params: { id: 'A' }, key: 'A' })).toEqual({ value: 9 });
  });
});

describe('hub + 解析器端到端（自定义协议 + 自定义 REST 包装）', () => {
  let restoreRaf: (() => void) | null = null;
  let hub: ReturnType<typeof createRealtimeHub> | null = null;

  beforeEach(() => {
    jest.useFakeTimers();
    FakeSocket.reset();
    restoreRaf = installFakeRaf();
  });

  afterEach(() => {
    if (hub) hub.dispose();
    hub = null;
    if (restoreRaf) restoreRaf();
    restoreRaf = null;
    jest.useRealTimers();
  });

  it('parser 接入 createCandleTopic：批量帧 + REST 自定义包装，WS 与 fallback 都走同一解析器', async () => {
    const parseRawBar = createRecordParser<CandleDatum>({
      x: { from: 'time', parse: (v) => String(parseTimestamp(v, 's')) },
      at: { from: 'time', parse: (v) => (parseTimestamp(v, 's') as number) },
      o: { from: 'open', parse: parseNumber as (v: any) => number, required: true },
      h: { from: 'high', parse: parseNumber as (v: any) => number, required: true },
      l: { from: 'low', parse: parseNumber as (v: any) => number, required: true },
      c: { from: 'close', parse: parseNumber as (v: any) => number, required: true },
      v: { from: 'volume', parse: (v) => parseNumber(v) ?? 0 },
    });
    const candleParser = createCandleParser<{ symbol: string; interval: string }>({
      match: (msg: any) => !!msg && msg.type === 'candles',
      message: (msg: any) =>
        msg.items.map((item: any) => ({
          key: `${msg.symbol}:${msg.interval}`,
          bar: item,
          closed: item.closed === true,
        })),
      bar: (raw) => parseRawBar(raw, undefined),
      rows: (body: any) => (body && body.ok ? body.result.rows : null),
    });
    const calls: string[] = [];
    const fetchMock = jest.fn((url: string) => {
      calls.push(url);
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          result: {
            rows: [
              { time: 1700000000, open: 10, high: 12, low: 9, close: 11, volume: 5 },
              { time: 1700000060, open: 11, high: 13, low: 10, close: 12, volume: 6 },
            ],
          },
        }),
      });
    });
    const changes: any[] = [];
    hub = createRealtimeHub({
      clientOptions: {
        url: 'wss://example.test/ws',
        createSocket: (url) => new FakeSocket(url),
        reconnect: { minDelayMs: 100000, jitter: 0 },
      },
      topics: [
        createCandleTopic({
          subscribe: (params) => ({ op: 'sub', key: `${params.symbol}:${params.interval}` }),
          parser: candleParser,
          fallback: { path: '/candles' },
        }),
      ],
      flush: 0,
      onData: (list) => changes.push(...list),
      fallback: { apiUrl: 'https://api.test', graceMs: 0, intervalMs: 5000, fetch: fetchMock },
    });
    hub.client.connect();
    FakeSocket.last().open();
    hub.subscribe('kline', { symbol: 'BTC-USDT', interval: '1m' });

    // 一帧带两根（批量）：CandleStream 顺序 apply → append 两根
    FakeSocket.last().message({
      type: 'candles',
      symbol: 'BTC-USDT',
      interval: '1m',
      items: [
        { time: 1700000000, open: 10, high: 12, low: 9, close: 11, volume: 5 },
        { time: 1700000060, open: 11, high: 13, low: 10, close: 12, volume: 6, closed: true },
      ],
    });
    const stream = hub.data<CandleStream>('kline:BTC-USDT:1m')!;
    expect(stream.bars().map((b) => b.c)).toEqual([11, 12]);
    expect(stream.size()).toBe(2);

    // 断线 → REST 轮询：自定义包装 { ok, result:{ rows } } 走 parser.snapshot → { bars } → load 合并
    FakeSocket.last().drop();
    await (async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    })();
    expect(calls.sort()).toEqual(['https://api.test/candles?symbol=BTC-USDT&interval=1m']);
    expect(stream.bars().map((b) => b.x)).toEqual(['1700000000000', '1700000060000']);
    expect(stream.last()!.c).toBe(12);
    expect(changes.some((c) => c.kind === 'load')).toBe(true);
  });

  it('旧 decode 返回数组同样支持（一帧多条 / 多 key）', () => {
    const hub2 = createRealtimeHub({
      clientOptions: { url: 'wss://example.test/ws', createSocket: (url) => new FakeSocket(url) },
      topics: [
        createCandleTopic({
          subscribe: () => null,
          decode: (message: any) =>
            message && message.batch
              ? message.batch.map((item: any) => ({
                  key: 'BTC:1m',
                  bar: { x: String(item.t), o: item.o, h: item.h, l: item.l, c: item.c, v: 1 },
                  closed: false,
                }))
              : null,
        }),
      ],
      flush: 0,
    });
    hub2.client.connect();
    FakeSocket.last().open();
    hub2.subscribe('kline', { symbol: 'BTC', interval: '1m' });
    FakeSocket.last().message({
      batch: [
        { t: 1000, o: 1, h: 2, l: 1, c: 1.5 },
        { t: 2000, o: 1.5, h: 2, l: 1, c: 1.8 },
      ],
    });
    const stream = hub2.data<CandleStream>('kline:BTC:1m')!;
    expect(stream.bars().map((b) => b.x)).toEqual(['1000', '2000']);
    hub2.dispose();
  });
});
