import { FakeSocket, installFakeRaf } from './setup/fake-socket';
import {
  createCandleTopic,
  createDepthTopic,
  createPositionTopic,
  createRealtimeHub,
} from '../src/index';
import type {
  CandleDatum,
  CandleStream,
  DepthStore,
  PositionStore,
  RealtimeChange,
  RealtimeFallbackState,
  RealtimeTopic,
} from '../src/index';

/**
 * REST 降级（fallback）：
 * WebSocket 断开超过宽限期 → 自动按 `fallback.apiUrl` 轮询各 topic 的快照；
 * WS 恢复 → 停止轮询 + 回补一次；不配置 fallback 时行为不变。
 */
const bar = (x: string, c: number): CandleDatum => ({ x, o: c - 1, c, l: c - 1, h: c + 1, v: 10 });

const jsonRes = (body: any, ok = true, status = 200) => ({ ok, status, json: async () => body });

const candleTopic = () =>
  createCandleTopic({
    subscribe: (params) => ({ op: 'sub', ch: `kline.${params.interval}`, sym: params.symbol }),
    decode: (message: any) =>
      message && message.ch === 'kline'
        ? { key: `${message.sym}:${message.interval}`, bar: message.bar as CandleDatum, closed: !!message.closed }
        : null,
  });

const depthTopic = () =>
  createDepthTopic({
    subscribe: (params) => ({ op: 'sub', ch: 'depth', sym: params.symbol }),
    decode: (message: any) => (message && message.ch === 'depth' ? { key: message.sym, message: message.data } : null),
  });

const positionTopic = () =>
  createPositionTopic({
    subscribe: () => ({ op: 'sub', ch: 'positions' }),
    decode: (message: any) => (message && message.ch === 'positions' ? { key: 'account', positions: message.data } : null),
  });

/** 多冲几轮微任务，等 fetch 链（Promise.resolve().then(fetch) → json() → apply）落地。 */
async function flush(times = 20): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

describe('createRealtimeHub：REST fallback', () => {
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

  const mount = (extra: any = {}) => {
    hub = createRealtimeHub({
      clientOptions: {
        url: 'wss://example.test/ws',
        createSocket: (url) => new FakeSocket(url),
        reconnect: { minDelayMs: 100, maxDelayMs: 1000, factor: 2, jitter: 0, ...(extra.reconnect || {}) },
      },
      topics: extra.topics || [candleTopic(), depthTopic()],
      flush: 0,
      onData: extra.onData,
      onError: extra.onError,
      fallback: extra.fallback,
    });
    return hub;
  };

  it('不配 fallback：断线不会发任何 API 请求，fallbackState() 为 null', () => {
    const fetchMock = jest.fn(() => Promise.resolve(jsonRes({})));
    const h = mount({ topics: [candleTopic()] });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
    expect(h.fallbackState()).toBeNull();
    FakeSocket.last().drop();
    jest.advanceTimersByTime(5000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('断线后自动走 API：按 topic 拼 URL 轮询，快照写进 store 并触发 onData', async () => {
    const changes: RealtimeChange[] = [];
    const calls: string[] = [];
    const fetchMock = jest.fn((url: string) => {
      calls.push(url);
      if (url.includes('/kline')) return Promise.resolve(jsonRes({ bars: [bar('10:00', 100), bar('10:01', 101)] }));
      if (url.includes('/depth')) {
        return Promise.resolve(jsonRes({ bids: [[99, 2]], asks: [{ price: 101, size: 3 }], lastUpdateId: 7 }));
      }
      return Promise.resolve(jsonRes({}));
    });
    const h = mount({
      fallback: { apiUrl: 'https://api.test/', graceMs: 0, intervalMs: 1000, fetch: fetchMock },
      onData: (list: RealtimeChange[]) => changes.push(...list),
      reconnect: { minDelayMs: 100000 }, // 本用例不重连，只看轮询
    });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
    h.subscribe('depth', { symbol: 'BTCUSDT' });
    expect(fetchMock).not.toHaveBeenCalled();

    FakeSocket.last().drop();
    await flush();
    expect(calls.sort()).toEqual([
      'https://api.test/depth?symbol=BTCUSDT',
      'https://api.test/kline?symbol=BTCUSDT&interval=1m',
    ]);

    const stream = h.data<CandleStream>('kline:BTCUSDT:1m')!;
    expect(stream.bars().map((b) => b.x)).toEqual(['10:00', '10:01']);
    const book = h.data<DepthStore>('depth:BTCUSDT')!.book()!;
    expect(book.seq).toBe(7);
    expect(book.bids).toEqual([{ price: 99, size: 2 }]);
    expect(book.asks).toEqual([{ price: 101, size: 3 }]);
    expect(changes.map((c) => `${c.topic}:${c.kind}`).sort()).toEqual(['depth:snapshot', 'kline:load']);
    expect(h.fallbackState()).toMatchObject({ active: true, failures: 0 });
    expect(h.fallbackState()!.keys.sort()).toEqual(['depth:BTCUSDT', 'kline:BTCUSDT:1m']);

    // 到间隔自动再轮询一次
    jest.advanceTimersByTime(1000);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('WS 恢复：立即停止轮询、丢弃过期轮询响应，并做一次快照回补', async () => {
    let resolveSlow: ((value: any) => void) | null = null;
    let call = 0;
    const fetchMock = jest.fn((url: string) => {
      call += 1;
      if (call === 1) {
        // 断线后的第一次轮询挂起，模拟慢响应
        return new Promise((resolve) => {
          resolveSlow = resolve;
        });
      }
      if (call === 2) return Promise.resolve(jsonRes({ bars: [bar('10:00', 105), bar('10:01', 106)] }));
      return Promise.resolve(jsonRes({ bars: [] }));
    });
    const h = mount({
      topics: [candleTopic()],
      fallback: { apiUrl: 'https://api.test', graceMs: 0, intervalMs: 5000, fetch: fetchMock },
      reconnect: { minDelayMs: 100 },
    });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });

    FakeSocket.last().drop();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(h.fallbackState()!.active).toBe(true);

    // 100ms 后重连成功 → 停止轮询 + 回补一次（第 2 次 fetch）
    jest.advanceTimersByTime(100);
    FakeSocket.last().open();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(h.fallbackState()).toMatchObject({ active: false, keys: [], failures: 0 });
    const stream = h.data<CandleStream>('kline:BTCUSDT:1m')!;
    expect(stream.last()!.c).toBe(106);

    // 迟到的旧轮询响应（第 1 次）不能覆盖回补结果
    resolveSlow!(jsonRes({ bars: [bar('10:00', 99)] }));
    await flush();
    expect(stream.last()!.c).toBe(106);

    // 轮询已停：再过多个间隔不再发请求
    jest.advanceTimersByTime(20000);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('graceMs 宽限期：瞬断在宽限期内恢复不触发降级；超过宽限期才切 API', async () => {
    const fetchMock = jest.fn(() => Promise.resolve(jsonRes({ bars: [bar('10:00', 100)] })));
    const h = mount({
      topics: [candleTopic()],
      fallback: { apiUrl: 'https://api.test', graceMs: 300, intervalMs: 5000, fetch: fetchMock },
      reconnect: { minDelayMs: 100 },
    });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });

    // 瞬断：100ms 就重连回来，宽限期没到 → 一次 API 都不打，也不回补
    FakeSocket.last().drop();
    jest.advanceTimersByTime(100);
    FakeSocket.last().open();
    await flush();
    jest.advanceTimersByTime(1000);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.fallbackState()!.active).toBe(false);

    // 再断一次且一直没连上：宽限期 300ms 到 → 切 API
    FakeSocket.last().drop();
    jest.advanceTimersByTime(100); // 重试中（状态 connecting）
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    jest.advanceTimersByTime(200); // 累计 300ms
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(h.fallbackState()).toMatchObject({ active: true, failures: 0 });
  });

  it('轮询失败：指数退避、报 onError；达到 maxFailures 后停掉该 key', async () => {
    const errors: unknown[] = [];
    const states: RealtimeFallbackState[] = [];
    const fetchMock = jest.fn(() => Promise.reject(new Error('network down')));
    const h = mount({
      topics: [candleTopic()],
      fallback: {
        apiUrl: 'https://api.test',
        graceMs: 0,
        intervalMs: 1000,
        maxIntervalMs: 4000,
        maxFailures: 2,
        fetch: fetchMock,
        onState: (s: RealtimeFallbackState) => states.push(s),
      },
      onError: (error: unknown) => errors.push(error),
      reconnect: { minDelayMs: 100000 },
    });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
    FakeSocket.last().drop();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(errors).toHaveLength(1);
    expect(h.fallbackState()!.failures).toBe(1);

    // 失败后按 intervalMs * 2^0 = 1000ms 退避
    jest.advanceTimersByTime(999);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(h.fallbackState()!.failures).toBe(2);

    // 达到 maxFailures → 不再轮询
    jest.advanceTimersByTime(30000);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(states.some((s) => s.failures === 1)).toBe(true);
    expect(states[states.length - 1]).toMatchObject({ active: true, failures: 2, reason: 'stopped' });
  });

  it('HTTP 非 2xx 与解析失败都计为失败并走退避', async () => {
    const errors: unknown[] = [];
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonRes({}, false, 503))
      .mockResolvedValueOnce(jsonRes({ nope: true }));
    const h = mount({
      topics: [candleTopic()],
      fallback: { apiUrl: 'https://api.test', graceMs: 0, intervalMs: 500, maxFailures: 2, fetch: fetchMock },
      onError: (e: unknown) => errors.push(e),
      reconnect: { minDelayMs: 100000 },
    });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
    FakeSocket.last().drop();
    await flush();
    expect(errors).toHaveLength(1);
    expect(String((errors[0] as Error).message)).toContain('HTTP 503');

    jest.advanceTimersByTime(500);
    await flush();
    expect(errors).toHaveLength(2);
    expect(String((errors[1] as Error).message)).toContain('K 线数组');
  });

  it('仓位快照整体替换（快照里消失的仓位会被摘掉）', async () => {
    const fetched = [
      { symbol: 'BTCUSDT', side: 'long', size: 3 },
      { symbol: 'ETHUSDT', side: 'short', size: 2 },
    ];
    const fetchMock = jest.fn(() => Promise.resolve(jsonRes({ positions: fetched })));
    const h = mount({
      topics: [positionTopic()],
      fallback: { apiUrl: 'https://api.test', graceMs: 0, intervalMs: 1000, fetch: fetchMock },
      reconnect: { minDelayMs: 100000 },
    });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('positions', {});
    FakeSocket.last().message({
      ch: 'positions',
      data: [
        { symbol: 'BTCUSDT', side: 'long', size: 1 },
        { symbol: 'SOLUSDT', side: 'long', size: 9 },
      ],
    });
    expect(h.data<PositionStore>('positions:account')!.list()).toHaveLength(2);

    FakeSocket.last().drop();
    await flush();
    expect(fetchMock).toHaveBeenCalledWith('https://api.test/positions', expect.anything());
    const list = h.data<PositionStore>('positions:account')!.list();
    expect(list.map((p) => `${p.symbol}|${p.side}|${p.size}`).sort()).toEqual(['BTCUSDT|long|3', 'ETHUSDT|short|2']);
  });

  it('自定义 topic 的 fallback（path + parse）与 apiUrl 函数形式', async () => {
    const fetchMock = jest.fn((url: string) => Promise.resolve(jsonRes({ val: url.includes('tick') ? 42 : 0 })));
    const tickTopic: RealtimeTopic<{ symbol: string }, { value: number }> = {
      name: 'tick',
      keyOf: (params) => params.symbol,
      subscribe: (params) => ({ op: 'sub', ch: 'tick', sym: params.symbol }),
      decode: () => null,
      apply: (store, payload: any) => ({ data: { value: payload.val }, kind: 'update' }),
      fallback: {
        path: (params) => `/custom/${params.symbol}`,
        parse: (body: any) => body,
      },
    };
    const h = mount({
      topics: [tickTopic],
      fallback: {
        // 函数形式：返回完整 URL（忽略 topic.fallback.path）
        apiUrl: (ctx: { topic: string; key: string }) => `https://fn.test/${ctx.topic}/${ctx.key}`,
        graceMs: 0,
        fetch: fetchMock,
        intervalMs: 10000,
      },
      reconnect: { minDelayMs: 100000 },
    });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('tick', { symbol: 'ETHUSDT' });
    FakeSocket.last().drop();
    await flush();
    expect(fetchMock).toHaveBeenCalledWith('https://fn.test/tick/ETHUSDT', expect.anything());
    expect(h.data<{ value: number }>('tick:ETHUSDT')!.value).toBe(42);
  });

  it('内置 topic 的 fallback.path 传字符串时替换路径、query 仍自动带上', async () => {
    const fetchMock = jest.fn(() => Promise.resolve(jsonRes({ bars: [] })));
    const topic = createCandleTopic({
      subscribe: () => null,
      decode: () => null,
      fallback: { path: '/v2/bars' },
    });
    const h = mount({
      topics: [topic],
      fallback: { apiUrl: 'https://api.test', graceMs: 0, fetch: fetchMock },
      reconnect: { minDelayMs: 100000 },
    });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('kline', { symbol: 'BTCUSDT', interval: '5m' });
    FakeSocket.last().drop();
    await flush();
    expect(fetchMock).toHaveBeenCalledWith('https://api.test/v2/bars?symbol=BTCUSDT&interval=5m', expect.anything());
  });

  it('请求超时：计失败、报 onError 并走退避', async () => {
    const errors: unknown[] = [];
    const fetchMock = jest.fn(() => new Promise(() => undefined));
    const h = mount({
      topics: [candleTopic()],
      fallback: { apiUrl: 'https://api.test', graceMs: 0, intervalMs: 500, timeoutMs: 50, maxFailures: 1, fetch: fetchMock },
      onError: (e: unknown) => errors.push(e),
      reconnect: { minDelayMs: 100000 },
    });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
    FakeSocket.last().drop();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(errors).toHaveLength(0);
    jest.advanceTimersByTime(50);
    await flush();
    expect(errors).toHaveLength(1);
    expect(String((errors[0] as Error).message)).toContain('超时');
    expect(h.fallbackState()!.failures).toBe(1);
    jest.advanceTimersByTime(5000);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('主动 client.close()：不触发降级（已激活的降级也一并停止）；重试耗尽的 closed 仍走 API', async () => {
    const fetchMock = jest.fn(() => Promise.resolve(jsonRes({ bars: [bar('10:00', 100)] })));
    const h = mount({
      topics: [candleTopic()],
      fallback: { apiUrl: 'https://api.test', graceMs: 200, intervalMs: 1000, fetch: fetchMock },
      reconnect: { minDelayMs: 100, maxAttempts: 0 },
    });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
    h.client.close();
    jest.advanceTimersByTime(5000);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.fallbackState()!.active).toBe(false);

    // maxAttempts: 0 → 掉线直接 closed（非主动）→ 宽限期后降级
    h.client.connect();
    FakeSocket.last().open();
    FakeSocket.last().drop();
    jest.advanceTimersByTime(199);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(h.fallbackState()!.active).toBe(true);

    // 降级中主动 close → 停止轮询
    h.client.close();
    expect(h.fallbackState()!.active).toBe(false);
    const count = fetchMock.mock.calls.length;
    jest.advanceTimersByTime(5000);
    await flush();
    expect(fetchMock.mock.calls.length).toBe(count);
  });

  it('只配 apiUrl 不注入 fetch：默认用全局 fetch（浏览器原生 / Node 18+）', async () => {
    const originalFetch = (globalThis as any).fetch;
    const mock = jest.fn(() => Promise.resolve(jsonRes({ bars: [bar('10:00', 100)] })));
    (globalThis as any).fetch = mock;
    try {
      const h = mount({
        topics: [candleTopic()],
        fallback: { apiUrl: 'https://api.test', graceMs: 0, fetch: undefined },
        reconnect: { minDelayMs: 100000 },
      });
      h.client.connect();
      FakeSocket.last().open();
      h.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
      FakeSocket.last().drop();
      await flush();
      expect(mock).toHaveBeenCalledTimes(1);
      expect(h.data<CandleStream>('kline:BTCUSDT:1m')!.last()!.c).toBe(100);
    } finally {
      if (originalFetch === undefined) delete (globalThis as any).fetch;
      else (globalThis as any).fetch = originalFetch;
    }
  });

  it('只对支持 fallback 的 topic 轮询；退订会停掉该 key；dispose 清掉所有定时器', async () => {
    const fetchMock = jest.fn(() => Promise.resolve(jsonRes({ bars: [bar('10:00', 100)] })));
    const noFallbackTopic: RealtimeTopic = {
      name: 'plain',
      keyOf: () => 'k',
      subscribe: () => null,
      decode: () => null,
      apply: (store) => ({ data: store, kind: 'noop' }),
    };
    const h = mount({
      topics: [candleTopic(), noFallbackTopic],
      fallback: { apiUrl: 'https://api.test', graceMs: 0, intervalMs: 1000, fetch: fetchMock },
      reconnect: { minDelayMs: 100000 },
    });
    h.client.connect();
    FakeSocket.last().open();
    h.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
    h.subscribe('plain', {});
    FakeSocket.last().drop();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(h.fallbackState()!.keys).toEqual(['kline:BTCUSDT:1m']);

    h.unsubscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
    expect(h.fallbackState()!.keys).toEqual([]);
    jest.advanceTimersByTime(5000);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 再订阅回来 → 降级激活中立刻拉一次；dispose 后不再轮询
    h.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    h.dispose();
    hub = null;
    jest.advanceTimersByTime(10000);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
