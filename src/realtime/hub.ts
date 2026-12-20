import { createRealtimeClient } from './client';
import type { RealtimeClient, RealtimeClientOptions, RealtimeState } from './client';
import { createCandleStream, createDepthStore, createPositionStore } from './topics';
import type { CandleStream, DepthMessage, DepthStore, PositionStore } from './topics';
import type { CandleDatum } from '../types';
import { attachTopicParser } from './parse';
import type { CandleParser, CandlePayload, DepthParser, PositionParser, PositionPayload } from './parsers';

/**
 * **实时行情中枢**：把「一条连接 + 一组 topic」组装成应用真正好用的东西。
 *
 * 它干三件事：
 *
 * 1. **订阅记账**：应用只说「我要 kline(BTCUSDT, 1m)」，枢纽负责算 key、发订阅报文、
 *    并把订阅关系记下来 —— **连接一开就自动重放全部订阅**（断线重连后不用应用操心）；
 * 2. **按帧合并**：同一条流一秒推几十上百次，枢纽把它们合进 store，但**每帧只通知一次**
 *    （`flush: 'frame'`；也可以给毫秒数）。这就是「高频推送不把主线程打满」的关键一条：
 *    应用侧每帧只做一次图表刷新；
 * 3. **把状态交给应用**：`data(key)` 拿当前状态，`onData` 拿变更（含 `kind`），
 *    `onState` 拿连接状态 —— 应用不必知道报文长什么样、也不必自己写重连。
 *
 * 应用要做的只有三件：给协议（`Topic` 的 `subscribe` / `decode`）、给 store（内置的
 * `createCandleStream` / `createDepthStore` / `createPositionStore` 或自己的）、把数据画出来。
 */

/** 一次（合并后的）数据变更。 */
export interface RealtimeChange<TData = unknown> {
  /** topic 名。 */
  topic: string;
  /** topic 内唯一 key（例如 `BTCUSDT:1m`）。 */
  key: string;
  /** 订阅时的参数。 */
  params: unknown;
  /** 当前 store（K 线 topic 是 `CandleStream`，深度是 `DepthStore`，仓位是 `PositionStore`）。 */
  data: TData;
  /** 变更类型（由 topic 的 `apply` 给出）：K 线是 update / close / append / load，深度是 applied / snapshot / resync… */
  kind: string;
  /** 原始 payload。 */
  payload: unknown;
}

/** 一个 topic 的 REST 降级配置（配了 `createRealtimeHub({ fallback })` 才生效）。 */
export interface RealtimeTopicFallback<TParams = any> {
  /**
   * 相对路径（或完整 URL）。`hub.fallback.apiUrl` 给字符串时拼在它后面；
   * `apiUrl` 给函数（返回完整 URL）时忽略本字段。内置主题工厂给了默认路径与默认 query，
   * 这里传字符串会替换路径、query 仍按主题补上；传函数则原样采用其返回值。
   */
  path?: string | ((params: TParams, context: { baseUrl: string }) => string);
  /** 把 REST 响应体转成与 WS 同一条 `apply` 吃的 payload；返回 null/undefined 表示本次忽略。 */
  parse?: (body: any, context: { params: TParams; key: string }) => any;
  /** 该 topic 的轮询间隔（ms），覆盖 `fallback.intervalMs`。 */
  intervalMs?: number;
}

/** 降级状态快照（`hub.fallbackState()` / `fallback.onState`）。 */
export interface RealtimeFallbackState {
  /** 是否正在降级轮询。 */
  active: boolean;
  /** 处于降级范围的订阅 key（`topic:key`；含达到 maxFailures 后停掉、等 WS 恢复重置的那几路）。 */
  keys: string[];
  /** 连续失败次数（各轮询 key 中的最大值；0 = 正常 / 未激活）。 */
  failures: number;
  /** 最近一次错误（恢复或重新激活后清空）。 */
  lastError?: unknown;
  /** 最近一次切换原因：`ws-disconnected` / `ws-open` / `stopped` 等。 */
  reason?: string;
}

/** REST 降级配置：WS 不可用时自动改走 API（不配就是纯 WS，行为与以前一致）。 */
export interface RealtimeFallbackOptions {
  /**
   * fallback API 基地址（如 `https://api.example.com`）；或按订阅上下文返回**完整**请求 URL 的函数。
   */
  apiUrl: string | ((context: { topic: string; key: string; params: any }) => string);
  /** WS 离开 `open` 后等多久才开始降级（ms），默认 1000：避免瞬断抖动打 REST。 */
  graceMs?: number;
  /** 默认轮询间隔（ms），默认 2000；topic 可用自己的 `fallback.intervalMs` 覆盖。 */
  intervalMs?: number;
  /** 连续失败时的最大退避（ms），默认 15000；成功后回到正常间隔。 */
  maxIntervalMs?: number;
  /** 连续失败达到此次数后停止该 key 的轮询（WS 恢复后重置），默认 Infinity。 */
  maxFailures?: number;
  /** 单次请求超时（ms），默认 8000；0 关闭超时。 */
  timeoutMs?: number;
  /** 附加请求头（对象或按订阅上下文求值）。 */
  headers?: Record<string, string> | ((context: { topic: string; key: string; params: any }) => Record<string, string>);
  /** 请求实现，默认全局 `fetch`（可注入以便单测 / Node / 鉴权签名）。 */
  fetch?: (url: string, init?: any) => Promise<any>;
  /** 降级状态变化（激活 / 轮询失败次数变化 / 恢复 WS / 停止）。 */
  onState?: (state: RealtimeFallbackState) => void;
}

/** 拼接 API 基地址与路径（路径是绝对 http(s) URL 时原样返回）。 */
export function resolveApiUrl(baseUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = String(baseUrl || '').replace(/\/+$/, '');
  const relative = path.startsWith('/') ? path : `/${path}`;
  return `${base}${relative}`;
}

function appendQuery(url: string, query: string): string {
  if (!query) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${query}`;
}

function encodeQuery(params: Record<string, any>, keys: string[]): string {
  return keys
    .filter((key) => params && params[key] !== undefined && params[key] !== null && params[key] !== '')
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(String(params[key]))}`)
    .join('&');
}

function normalizeDepthLevels(input: any): Array<{ price: number; size: number }> {
  if (!Array.isArray(input)) return [];
  const out: Array<{ price: number; size: number }> = [];
  for (const level of input) {
    const price = Number(Array.isArray(level) ? level[0] : level && level.price);
    const size = Number(Array.isArray(level) ? level[1] : level && level.size);
    if (isFinite(price) && isFinite(size)) out.push({ price, size });
  }
  return out;
}

/** 解出的一条带 key 载荷（`topic:key` 里的 key 是 topic 内 key）。 */
export interface RealtimeDecoded<TPayload = any> {
  key: string;
  payload: TPayload;
}

/**
 * `decode` 的返回：**单条、数组（一帧多事件 / 多 key 批量报）或 null（不是本 topic 的报文）**。
 * 数组用于批量推送（如一个帧里多根 K 线 / 多个频道的更新）—— hub 会按顺序逐条走 `apply` +
 * 按帧合并（同一个 key 一帧内仍只通知最后一次）。
 */
export type RealtimeDecodeResult<TPayload = any> = RealtimeDecoded<TPayload> | RealtimeDecoded<TPayload>[] | null;

export interface RealtimeTopic<TParams = any, TData = any> {
  /** topic 名（'kline' / 'depth' / 'positions' …）。 */
  name: string;
  /** 参数 → 唯一 key。 */
  keyOf(params: TParams): string;
  /** 订阅报文（应用原样交给客户端 `send`）。 */
  subscribe(params: TParams): unknown;
  /** 退订报文（可选；不给就只「不再处理」其消息）。 */
  unsubscribe?(params: TParams): unknown;
  /**
   * 报文 → 「属于哪个 key、payload 是什么」（单条 / 数组 / null）。
   *
   * 不是本 topic 的报文返回 `null`（一个连接上多路复用的时候，这里就是分流点）。
   */
  decode(message: unknown): RealtimeDecodeResult;
  /** 初始 store（不给就用 `undefined` 起）。 */
  initial?(): TData;
  /** 把 payload 并进 store，返回新的 store 与这次变更的类型。 */
  apply(store: TData | undefined, payload: any, context: { key: string; params: TParams }): { data: TData; kind: string };
  /** REST 降级：怎么取快照、怎么解析（不给则该 topic 不参与降级）。 */
  fallback?: RealtimeTopicFallback<TParams>;
}

export interface RealtimeHubOptions {
  /** 底层客户端；不给就用 `clientOptions` 建一个。 */
  client?: RealtimeClient;
  /** 建客户端用的配置（给了 `client` 就忽略）。 */
  clientOptions?: RealtimeClientOptions;
  /** 支持的 topic 列表。 */
  topics: RealtimeTopic[];
  /**
   * 合并推送：`'frame'`（默认）按 rAF 每帧一次；给数字表示毫秒。
   * 只影响**通知**的节奏，store 每条报文都会及时更新。
   */
  flush?: 'frame' | number;
  /** 合并后的变更（每帧最多一次）。 */
  onData?: (changes: RealtimeChange[]) => void;
  /** 连接状态变化（转发客户端状态 + 中枢自己的重订阅动作）。 */
  onState?: (state: RealtimeState, detail: { attempt: number; retryInMs?: number; resubscribed?: number }) => void;
  /** 出错（连接、发送、解码、降级请求）。 */
  onError?: (error: unknown) => void;
  /**
   * **REST 降级（可选）**：WebSocket 断开超过宽限期后，按 topic 的 `fallback` 配置自动改走 API 轮询，
   * 每条订阅按间隔取快照并走同一条 `apply` 路径写进 store / 按帧通知；WS 恢复后停止轮询并做一次回补。
   * 不配置时行为与以前完全一致（纯 WS）。
   */
  fallback?: RealtimeFallbackOptions;
  debug?: (event: string, detail?: unknown) => void;
}

export interface RealtimeHub {
  /** 订阅：返回 key（重复订阅同一个 key 只发一次报文）。 */
  subscribe(topicName: string, params: any): string | null;
  /** 退订。 */
  unsubscribe(topicName: string, params: any): void;
  /**
   * 参数 → 这一条订阅的 key（`topic:key` 的完整写法）。
   *
   * 有了它，应用不必自己拼 key 字符串（`data()` / 事件里的 `key` 都是这个口径）——
   * 自定义 topic 的 `keyOf` 一旦改口径，应用侧跟着改的就是零处。
   */
  keyOf(topicName: string, params: any): string | null;
  /** 当前 store。 */
  data<TData = unknown>(key: string): TData | undefined;
  /** 当前订阅的 key 列表。 */
  keys(): string[];
  /** 底层客户端（要发自定义报文 / 看状态时用）。 */
  readonly client: RealtimeClient;
  /** 手动触发一次通知（一般不用：flush 会自动跑）。 */
  flush(): void;
  /** 当前降级状态（未配置 `fallback` 时返回 null）。 */
  fallbackState(): RealtimeFallbackState | null;
  dispose(): void;
}

interface Subscription {
  topic: RealtimeTopic;
  params: unknown;
  /** 完整 key：`topic:localKey`。 */
  key: string;
  /** topic 内 key（`topic.keyOf(params)`）。 */
  localKey: string;
}

/**
 * 建一个实时中枢。
 *
 * ```ts
 * const hub = createRealtimeHub({
 *   clientOptions: { url: 'wss://example.com/ws', heartbeat: { payload: { op: 'ping' } } },
 *   topics: [createCandleTopic({...}), createDepthTopic({...})],
 *   onData: (changes) => { for (const change of changes) render(change); },
 * });
 * hub.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
 * ```
 */
export function createRealtimeHub(options: RealtimeHubOptions): RealtimeHub {
  const topics = new Map<string, RealtimeTopic>();
  for (const topic of options.topics || []) topics.set(topic.name, topic);

  const client =
    options.client ||
    createRealtimeClient({
      ...(options.clientOptions as RealtimeClientOptions),
      onState: (state, detail) => {
        options.clientOptions?.onState?.(state, detail);
      },
      onMessage: (message) => {
        options.clientOptions?.onMessage?.(message);
      },
      onError: (error) => {
        options.clientOptions?.onError?.(error);
        options.onError?.(error);
      },
      debug: options.debug,
    });

  const subscriptions = new Map<string, Subscription>();
  const stores = new Map<string, unknown>();
  const pending = new Map<string, RealtimeChange>();
  const frame = options.flush === undefined ? 'frame' : options.flush;

  let frameHandle: any = null;
  let timerHandle: any = null;
  let disposed = false;

  // ------------------------------------------------------------ REST 降级（可选）
  const fallbackOptions = options.fallback;
  const fallbackCfg = fallbackOptions
    ? {
        apiUrl: fallbackOptions.apiUrl,
        graceMs: Math.max(0, fallbackOptions.graceMs ?? 1000),
        intervalMs: Math.max(1, fallbackOptions.intervalMs ?? 2000),
        maxIntervalMs: Math.max(1, fallbackOptions.maxIntervalMs ?? 15000),
        maxFailures: fallbackOptions.maxFailures ?? Number.POSITIVE_INFINITY,
        timeoutMs: Math.max(0, fallbackOptions.timeoutMs ?? 8000),
        headers: fallbackOptions.headers,
        fetch:
          fallbackOptions.fetch ||
          ((globalThis as any).fetch ? (globalThis as any).fetch.bind(globalThis) : undefined),
        onState: fallbackOptions.onState,
      }
    : null;
  interface PollState {
    timer: any;
    failures: number;
    inFlight: boolean;
    stopped: boolean;
  }
  const polling = new Map<string, PollState>();
  let fallbackActive = false;
  let fallbackGraceTimer: any = null;
  let fallbackEpoch = 0;
  let fallbackReason: string | undefined;
  let fallbackLastError: unknown;
  let lastFallbackEmit = '';

  function fallbackSnapshot(): RealtimeFallbackState | null {
    if (!fallbackCfg) return null;
    let failures = 0;
    for (const st of polling.values()) if (st.failures > failures) failures = st.failures;
    return {
      active: fallbackActive,
      keys: Array.from(polling.keys()),
      failures,
      ...(fallbackLastError !== undefined ? { lastError: fallbackLastError } : {}),
      ...(fallbackReason !== undefined ? { reason: fallbackReason } : {}),
    };
  }

  function emitFallbackState(): void {
    if (!fallbackCfg || !fallbackCfg.onState) return;
    const snap = fallbackSnapshot()!;
    const signature = `${snap.active}|${snap.keys.join(',')}|${snap.failures}|${fallbackLastError !== undefined ? String(fallbackLastError) : ''}|${snap.reason || ''}`;
    if (signature === lastFallbackEmit) return;
    lastFallbackEmit = signature;
    try {
      fallbackCfg.onState(snap);
    } catch (error) {
      options.onError?.(error);
    }
  }

  function intervalFor(entry: Subscription): number {
    const own = Number(entry.topic.fallback?.intervalMs);
    return isFinite(own) && own > 0 ? own : fallbackCfg!.intervalMs;
  }

  function fallbackUrl(entry: Subscription): string {
    const cfg = fallbackCfg!;
    const context = { topic: entry.topic.name, key: entry.localKey, params: entry.params };
    if (typeof cfg.apiUrl === 'function') return String(cfg.apiUrl(context));
    const base = String(cfg.apiUrl);
    const fb = entry.topic.fallback;
    const path = typeof fb?.path === 'function' ? fb.path(entry.params, { baseUrl: base }) : fb?.path;
    if (path === undefined || path === null || path === '') {
      throw new Error(`[ice-trading-chart] topic ${entry.topic.name} 没有配置 fallback.path`);
    }
    return resolveApiUrl(base, String(path));
  }

  function requestJson(url: string, entry: Subscription): Promise<any> {
    const cfg = fallbackCfg!;
    if (!cfg.fetch) {
      return Promise.reject(new Error('[ice-trading-chart] 当前环境没有 fetch，请通过 fallback.fetch 注入请求实现'));
    }
    const context = { topic: entry.topic.name, key: entry.localKey, params: entry.params };
    const headers = typeof cfg.headers === 'function' ? cfg.headers(context) : cfg.headers;
    const controller: any = typeof AbortController === 'function' ? new AbortController() : null;
    let timeoutTimer: any = null;
    const request = Promise.resolve().then(() =>
      cfg.fetch!(url, { headers, signal: controller ? controller.signal : undefined })
    );
    const timeout =
      cfg.timeoutMs > 0
        ? new Promise((_, reject) => {
            timeoutTimer = setTimeout(() => {
              try {
                controller?.abort();
              } catch {
                /* ignore */
              }
              reject(new Error(`[ice-trading-chart] fallback 请求超时（${cfg.timeoutMs}ms）：${url}`));
            }, cfg.timeoutMs);
          })
        : null;
    const raced = timeout ? Promise.race([request, timeout]) : request;
    return raced.then(
      async (res: any) => {
        if (timeoutTimer !== null) clearTimeout(timeoutTimer);
        if (res && res.ok === false) {
          throw new Error(`[ice-trading-chart] fallback 请求失败（HTTP ${res.status ?? '?'}）：${url}`);
        }
        if (res && typeof res.json === 'function') return await res.json();
        return res;
      },
      (error: unknown) => {
        if (timeoutTimer !== null) clearTimeout(timeoutTimer);
        throw error;
      }
    );
  }

  const notify = () => {
    frameHandle = null;
    timerHandle = null;
    if (!pending.size) return;
    const changes = Array.from(pending.values());
    pending.clear();
    options.onData?.(changes);
  };

  const scheduleFlush = () => {
    if (!pending.size) return;
    if (frame === 'frame') {
      // 没有 rAF 的环境（某些测试 / Node）退化成「立即通知」，避免数据卡在队列里
      if (typeof requestAnimationFrame !== 'function') {
        notify();
        return;
      }
      if (frameHandle !== null) return; // 本帧已经排过，合并进去
      frameHandle = requestAnimationFrame(notify);
      return;
    }
    if (timerHandle !== null) return;
    const delay = Math.max(0, Number(frame) || 0);
    if (delay === 0) {
      notify();
      return;
    }
    timerHandle = setTimeout(notify, delay);
  };

  function keyOf(topicName: string, params: any): string | null {
    const topic = topics.get(topicName);
    if (!topic) return null;
    const key = topic.keyOf(params);
    return key ? `${topicName}:${key}` : null;
  }

  function resubscribeAll(): number {
    let count = 0;
    for (const entry of subscriptions.values()) {
      client.send(entry.topic.subscribe(entry.params));
      count += 1;
    }
    options.debug?.('resubscribe', { count });
    return count;
  }

  /** WS 与降级共用：把一条 payload 并进 store、记 pending、排一次刷新。 */
  function applyPayload(topic: RealtimeTopic, fullKey: string, localKey: string, params: unknown, payload: unknown): void {
    try {
      const result = topic.apply(stores.get(fullKey), payload, { key: localKey, params });
      stores.set(fullKey, result.data);
      pending.set(fullKey, { topic: topic.name, key: localKey, params, data: result.data, kind: result.kind, payload });
      scheduleFlush();
    } catch (error) {
      options.onError?.(error);
    }
  }

  function handleMessage(message: unknown) {
    for (const topic of topics.values()) {
      let decoded: RealtimeDecodeResult;
      try {
        decoded = topic.decode(message);
      } catch (error) {
        options.onError?.(error);
        continue;
      }
      if (!decoded) continue;
      const items = Array.isArray(decoded) ? decoded : [decoded];
      for (const item of items) {
        if (!item || item.key === undefined || item.key === null) continue;
        const localKey = String(item.key);
        const fullKey = `${topic.name}:${localKey}`;
        const entry = subscriptions.get(fullKey);
        // 没订阅过的 key 直接丢：多路复用连接上常收到别人的频道
        if (!entry) continue;
        applyPayload(topic, fullKey, localKey, entry.params, item.payload);
      }
    }
  }

  function clearPollTimer(st: PollState): void {
    if (st && st.timer !== null) {
      clearTimeout(st.timer);
      st.timer = null;
    }
  }

  function stopPollingKey(fullKey: string, emit = true): void {
    const st = polling.get(fullKey);
    if (!st) return;
    clearPollTimer(st);
    polling.delete(fullKey);
    if (emit) emitFallbackState();
  }

  function stopFallback(reason: string): boolean {
    const wasActive = fallbackActive;
    if (fallbackGraceTimer !== null) {
      clearTimeout(fallbackGraceTimer);
      fallbackGraceTimer = null;
    }
    for (const key of Array.from(polling.keys())) stopPollingKey(key, false);
    polling.clear();
    fallbackActive = false;
    fallbackEpoch += 1;
    if (fallbackCfg) {
      fallbackReason = reason;
      if (wasActive) {
        fallbackLastError = undefined;
        emitFallbackState();
        options.debug?.('fallback-stop', { reason });
      }
    }
    return wasActive;
  }

  function schedulePoll(fullKey: string, delay: number): void {
    const st = polling.get(fullKey);
    if (!st || st.stopped || !fallbackCfg || !fallbackActive || disposed) return;
    clearPollTimer(st);
    st.timer = setTimeout(() => {
      st.timer = null;
      pollOnce(fullKey);
    }, delay);
  }

  function scheduleFailure(fullKey: string): void {
    const entry = subscriptions.get(fullKey);
    const st = polling.get(fullKey);
    if (!entry || !st || !fallbackCfg) return;
    if (st.failures >= fallbackCfg.maxFailures) {
      // 达到失败上限：停掉这一路（WS 恢复后重置；再次进入降级会重新拉起）
      clearPollTimer(st);
      st.stopped = true;
      fallbackReason = 'stopped';
      emitFallbackState();
      options.debug?.('fallback-stopped', { key: fullKey, failures: st.failures });
      return;
    }
    emitFallbackState();
    const delay = Math.min(fallbackCfg.maxIntervalMs, intervalFor(entry) * Math.pow(2, Math.max(0, st.failures - 1)));
    schedulePoll(fullKey, delay);
  }

  function pollOnce(fullKey: string): void {
    const entry = subscriptions.get(fullKey);
    const st = polling.get(fullKey);
    if (!entry || !st || st.stopped || !fallbackCfg || !fallbackActive || disposed) return;
    const topicFallback = entry.topic.fallback;
    if (!topicFallback) return;
    let url: string;
    try {
      url = fallbackUrl(entry);
    } catch (error) {
      st.failures += 1;
      fallbackLastError = error;
      options.onError?.(error);
      scheduleFailure(fullKey);
      return;
    }
    const epoch = fallbackEpoch;
    st.inFlight = true;
    requestJson(url, entry).then(
      (body) => {
        st.inFlight = false;
        if (disposed || !fallbackActive || epoch !== fallbackEpoch) return;
        const current = subscriptions.get(fullKey);
        if (!current || polling.get(fullKey) !== st) return;
        let payload: any;
        try {
          payload = topicFallback.parse ? topicFallback.parse(body, { params: current.params, key: current.localKey }) : body;
        } catch (error) {
          st.failures += 1;
          fallbackLastError = error;
          options.onError?.(error);
          scheduleFailure(fullKey);
          return;
        }
        if (payload !== null && payload !== undefined) {
          applyPayload(current.topic, fullKey, current.localKey, current.params, payload);
        }
        const hadFailures = st.failures > 0;
        st.failures = 0;
        fallbackLastError = undefined;
        if (hadFailures) emitFallbackState();
        schedulePoll(fullKey, intervalFor(current));
      },
      (error) => {
        st.inFlight = false;
        if (disposed || !fallbackActive || epoch !== fallbackEpoch) return;
        if (polling.get(fullKey) === st) st.failures += 1;
        fallbackLastError = error;
        options.onError?.(error);
        scheduleFailure(fullKey);
      }
    );
  }

  function activateFallback(reason: string): void {
    if (!fallbackCfg || fallbackActive || disposed) return;
    fallbackActive = true;
    fallbackEpoch += 1;
    fallbackReason = reason;
    fallbackLastError = undefined;
    const supported: Subscription[] = [];
    for (const entry of subscriptions.values()) {
      if (!entry.topic.fallback) continue;
      supported.push(entry);
      if (!polling.has(entry.key)) polling.set(entry.key, { timer: null, failures: 0, inFlight: false, stopped: false });
    }
    options.debug?.('fallback-start', { reason, keys: Array.from(polling.keys()) });
    emitFallbackState();
    for (const entry of supported) pollOnce(entry.key);
  }

  /** WS 恢复后的回补：对每条支持降级的订阅取一次快照（token 防止被下一轮状态变化串写）。 */
  function reconcileEntry(entry: Subscription, token: number): void {
    if (disposed || !fallbackCfg || !entry.topic.fallback) return;
    let url: string;
    try {
      url = fallbackUrl(entry);
    } catch (error) {
      options.onError?.(error);
      return;
    }
    requestJson(url, entry).then(
      (body) => {
        if (disposed || token !== fallbackEpoch) return;
        const current = subscriptions.get(entry.key);
        if (!current || !current.topic.fallback) return;
        let payload: any;
        try {
          payload = current.topic.fallback.parse
            ? current.topic.fallback.parse(body, { params: current.params, key: current.localKey })
            : body;
        } catch (error) {
          options.onError?.(error);
          return;
        }
        if (payload === null || payload === undefined) return;
        applyPayload(current.topic, current.key, current.localKey, current.params, payload);
      },
      (error) => {
        if (!disposed && token === fallbackEpoch) options.onError?.(error);
      }
    );
  }

  function handleFallbackState(state: RealtimeState, reason?: string, manual = false): void {
    if (!fallbackCfg || disposed) return;
    if (state === 'open') {
      const wasActive = stopFallback('ws-open');
      if (wasActive) {
        const token = fallbackEpoch;
        for (const entry of subscriptions.values()) {
          if (entry.topic.fallback) reconcileEntry(entry, token);
        }
      }
      return;
    }
    // 调用方主动 close()：不再降级（已激活的也一并停掉）；重试耗尽 / 看门狗导致的 closed 仍降级
    if (manual) {
      stopFallback('manual-close');
      return;
    }
    if (state === 'idle' || fallbackActive) return;
    if (fallbackGraceTimer !== null) return;
    if (fallbackCfg.graceMs <= 0) {
      activateFallback(reason || 'ws-disconnected');
      return;
    }
    fallbackGraceTimer = setTimeout(() => {
      fallbackGraceTimer = null;
      if (disposed || !fallbackCfg || fallbackActive) return;
      if (client.state() !== 'open') activateFallback(reason || 'ws-disconnected');
    }, fallbackCfg.graceMs);
  }

  function handleClientState(payload: any): void {
    const state: RealtimeState = (payload && payload.state) || payload;
    const detail = {
      attempt: payload && payload.attempt !== undefined ? payload.attempt : client.attempts(),
      retryInMs: payload && payload.retryInMs,
      reason: payload && payload.reason,
      manual: !!(payload && payload.manual),
    };
    if (state === 'open') {
      const resubscribed = resubscribeAll();
      options.onState?.(state, { ...detail, resubscribed });
      handleFallbackState('open');
      return;
    }
    options.onState?.(state, detail);
    handleFallbackState(state, detail.reason, detail.manual);
  }

  const offState = client.on('state', (payload) => handleClientState(payload));
  const offMessage = client.on('message', (message) => handleMessage(message));

  return {
    client,
    keyOf: (topicName, params) => keyOf(topicName, params),
    subscribe: (topicName, params) => {
      const topic = topics.get(topicName);
      const fullKey = keyOf(topicName, params);
      if (!topic) {
        // 拼错 topic 名时**要响**：静默返回 null 的话，页面会安静地什么都不发生
        options.onError?.(new Error(`[ice-trading-chart] 没有注册名为 ${topicName} 的 topic`));
        return null;
      }
      if (!fullKey) {
        options.onError?.(new Error(`[ice-trading-chart] topic ${topicName} 的 keyOf 没有给出 key`));
        return null;
      }
      if (!subscriptions.has(fullKey)) {
        subscriptions.set(fullKey, { topic, params, key: fullKey, localKey: topic.keyOf(params) });
        if (stores.get(fullKey) === undefined && topic.initial) stores.set(fullKey, topic.initial());
        // 已连接就立刻发；没连上就**不**在这里发 —— 连接打开时统一重放（`resubscribeAll`），
        // 否则「队列补发 + 打开重放」会把同一条订阅发两遍（实测）
        if (client.state() === 'open') client.send(topic.subscribe(params));
        if (fallbackCfg && topic.fallback) {
          if (fallbackActive) {
            polling.set(fullKey, { timer: null, failures: 0, inFlight: false, stopped: false });
            emitFallbackState();
            pollOnce(fullKey);
          } else if (client.state() !== 'open' && client.state() !== 'idle') {
            handleFallbackState(client.state(), 'ws-disconnected');
          }
        }
      }
      return fullKey;
    },
    unsubscribe: (topicName, params) => {
      const fullKey = keyOf(topicName, params);
      if (!fullKey) return;
      const entry = subscriptions.get(fullKey);
      if (!entry) return;
      subscriptions.delete(fullKey);
      stores.delete(fullKey);
      pending.delete(fullKey);
      stopPollingKey(fullKey);
      if (entry.topic.unsubscribe) client.send(entry.topic.unsubscribe(entry.params));
    },
    data: <TData>(key: string) => stores.get(key) as TData | undefined,
    keys: () => Array.from(subscriptions.keys()),
    flush: notify,
    fallbackState: () => fallbackSnapshot(),
    dispose: () => {
      disposed = true;
      if (frameHandle !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frameHandle);
      if (timerHandle !== null) clearTimeout(timerHandle);
      if (fallbackGraceTimer !== null) clearTimeout(fallbackGraceTimer);
      for (const st of polling.values()) clearPollTimer(st);
      polling.clear();
      fallbackGraceTimer = null;
      frameHandle = null;
      timerHandle = null;
      subscriptions.clear();
      stores.clear();
      pending.clear();
      offState();
      offMessage();
      client.dispose();
    },
  };
}

/** K 线 topic 的参数。 */
export interface CandleTopicParams {
  symbol: string;
  interval: string;
}

export interface CandleTopicOptions {
  /** topic 名，默认 `kline`。 */
  name?: string;
  /** 参数 → key，默认 `symbol:interval`。 */
  keyOf?: (params: CandleTopicParams) => string;
  /** 订阅报文。 */
  subscribe: (params: CandleTopicParams) => unknown;
  /** 退订报文（可选）。 */
  unsubscribe?: (params: CandleTopicParams) => unknown;
  /**
   * **旧写法**：WS 报文 → `{ key, bar, closed? }`（也支持数组：一帧多根）。给了 `parser` 时不生效。
   */
  decode?: (
    message: unknown
  ) =>
    | { key: string; bar: CandleDatum; closed?: boolean }
    | Array<{ key: string; bar: CandleDatum; closed?: boolean }>
    | null;
  /**
   * **新写法（推荐）**：统一解析器（`createCandleParser`），同时接管 WS 帧（`message`）与
   * REST 快照（`snapshot`）。与旧 `decode` 二选一。
   */
  parser?: CandleParser<CandleTopicParams>;
  /** 内存里最多留多少根，默认 20000。 */
  limit?: number;
  /**
   * REST 降级配置（hub 配了 `fallback.apiUrl` 才生效）；默认路径 `/kline?symbol=&interval=`，
   * 默认解析 `[...]` / `{ bars }` / `{ data }`。用 `parser` 时默认解析改为 `parser.snapshot`
   * （`parser.snapshot` 也没有就不参与降级轮询）。`path` 给字符串替换路径、query 仍自动补。
   */
  fallback?: RealtimeTopicFallback<CandleTopicParams>;
}

function defaultCandleFallbackPath(
  customPath: RealtimeTopicFallback<CandleTopicParams>['path'] | undefined,
  params: CandleTopicParams,
  context: { baseUrl: string }
): string {
  if (typeof customPath === 'function') return customPath(params, context);
  const url = resolveApiUrl(context.baseUrl, customPath !== undefined ? String(customPath) : '/kline');
  return appendQuery(url, encodeQuery(params as any, ['symbol', 'interval']));
}

function defaultCandleFallbackParse(body: any): any {
  const data = body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  const list = Array.isArray(body) ? body : Array.isArray(data?.bars) ? data.bars : Array.isArray(data?.data) ? data.data : null;
  if (!list) {
    throw new Error('[ice-trading-chart] fallback kline 响应不是 K 线数组（期望 [...] / { bars: [...] } / { data: [...] }）');
  }
  return { bars: list };
}

/** K 线 topic：store 是 `CandleStream`（就地改 / 收盘 / 追新 / 乱序丢弃都在它里面）。 */
export function createCandleTopic(
  options: CandleTopicOptions
): RealtimeTopic<CandleTopicParams, CandleStream> {
  const name = options.name || 'kline';
  const keyOf = options.keyOf || ((params: CandleTopicParams) => `${params.symbol}:${params.interval}`);
  const customFallback = options.fallback;
  const parser = options.parser;
  const legacyDecode = options.decode;
  if (!parser && !legacyDecode) {
    throw new Error('[ice-trading-chart] createCandleTopic 需要 decode 或 parser（解析 WS 报文 / REST 响应）');
  }
  const base = {
    name,
    keyOf,
    subscribe: (params: CandleTopicParams) => options.subscribe(params),
    unsubscribe: options.unsubscribe ? (params: CandleTopicParams) => options.unsubscribe!(params) : undefined,
    initial: () => createCandleStream({ limit: options.limit }),
    apply: (stream: CandleStream | undefined, payload: CandlePayload) => {
      const data = stream || createCandleStream({ limit: options.limit });
      // REST 降级快照：按 x 去重合并（`load` 与 WS 的逐根 `apply` 同一份 store）
      if (payload && Array.isArray((payload as any).bars)) {
        data.load((payload as any).bars);
        return { data, kind: 'load' };
      }
      const event = data.apply((payload as any).bar, (payload as any).closed === true);
      return { data, kind: event.type };
    },
  };
  if (parser) {
    const canFallback = typeof parser.snapshot === 'function' || !!(customFallback && customFallback.parse);
    const fallback = canFallback
      ? {
          path: (params: CandleTopicParams, context: { baseUrl: string }) =>
            defaultCandleFallbackPath(customFallback?.path, params, context),
          ...(customFallback?.parse ? { parse: customFallback.parse } : {}),
          ...(customFallback?.intervalMs !== undefined ? { intervalMs: customFallback.intervalMs } : {}),
        }
      : undefined;
    return attachTopicParser<CandleTopicParams, CandlePayload, CandleStream>(
      { ...base, ...(fallback ? { fallback } : {}) },
      parser
    );
  }
  const fallback: RealtimeTopicFallback<CandleTopicParams> = {
    path: (params, context) => defaultCandleFallbackPath(customFallback?.path, params, context),
    parse: customFallback?.parse || defaultCandleFallbackParse,
    ...(customFallback?.intervalMs !== undefined ? { intervalMs: customFallback.intervalMs } : {}),
  };
  return {
    ...base,
    decode: (message) => {
      const hit = legacyDecode!(message);
      if (!hit) return null;
      const list = Array.isArray(hit) ? hit : [hit];
      const out: RealtimeDecoded<any>[] = [];
      for (const item of list) {
        if (!item || item.key === undefined || item.key === null) continue;
        out.push({
          key: String(item.key),
          payload: item.closed === true ? { bar: item.bar, closed: true } : { bar: item.bar },
        });
      }
      if (!out.length) return null;
      return out.length === 1 ? out[0] : out;
    },
    fallback,
  };
}

/** 深度 topic 的参数（按交易对订阅）。 */
export interface DepthTopicParams {
  symbol: string;
}

export interface DepthTopicOptions {
  name?: string;
  keyOf?: (params: DepthTopicParams) => string;
  subscribe: (params: DepthTopicParams) => unknown;
  unsubscribe?: (params: DepthTopicParams) => unknown;
  /** **旧写法**：报文 → `{ key, message }`（message 是 `DepthMessage`：快照或增量）；支持数组。给了 `parser` 时不生效。 */
  decode?: (message: unknown) => { key: string; message: any } | Array<{ key: string; message: any }> | null;
  /** **新写法（推荐）**：统一解析器（`createDepthParser`），WS 快照/增量与 REST 快照共用档位解析。 */
  parser?: DepthParser<DepthTopicParams>;
  /** 每侧留多少档，默认 50。 */
  depth?: number;
  /** REST 降级配置（hub 配了 `fallback.apiUrl` 才生效）；默认路径 `/depth?symbol=`，默认解析 `{ bids, asks, seq }`。用 `parser` 时默认解析改为 `parser.snapshot`。 */
  fallback?: RealtimeTopicFallback<DepthTopicParams>;
}

function defaultDepthFallbackPath(
  customPath: RealtimeTopicFallback<DepthTopicParams>['path'] | undefined,
  params: DepthTopicParams,
  context: { baseUrl: string }
): string {
  if (typeof customPath === 'function') return customPath(params, context);
  const url = resolveApiUrl(context.baseUrl, customPath !== undefined ? String(customPath) : '/depth');
  return appendQuery(url, encodeQuery(params as any, ['symbol']));
}

function defaultDepthFallbackParse(body: any): any {
  const src =
    body && typeof body === 'object' && (body as any).data && typeof (body as any).data === 'object' && !Array.isArray((body as any).data)
      ? (body as any).data
      : body;
  if (!src || typeof src !== 'object') {
    throw new Error('[ice-trading-chart] fallback depth 响应必须是对象（期望 { bids, asks, seq }）');
  }
  const bidsRaw = (src as any).bids;
  const asksRaw = (src as any).asks;
  if (!Array.isArray(bidsRaw) && !Array.isArray(asksRaw)) {
    throw new Error('[ice-trading-chart] fallback depth 响应缺少 bids / asks');
  }
  const seqRaw = (src as any).seq ?? (src as any).lastUpdateId ?? (src as any).lastSeq ?? 0;
  const seq = Number(seqRaw);
  if (!isFinite(seq)) throw new Error('[ice-trading-chart] fallback depth 响应的 seq 不是有效数字');
  return {
    type: 'snapshot',
    seq,
    bids: normalizeDepthLevels(bidsRaw),
    asks: normalizeDepthLevels(asksRaw),
  };
}

/** 深度 topic：store 是 `DepthStore`（快照 + 增量 + 序列号对账，跳号报 `resync`）。 */
export function createDepthTopic(options: DepthTopicOptions): RealtimeTopic<DepthTopicParams, DepthStore> {
  const name = options.name || 'depth';
  const keyOf = options.keyOf || ((params: DepthTopicParams) => params.symbol);
  const customFallback = options.fallback;
  const parser = options.parser;
  const legacyDecode = options.decode;
  if (!parser && !legacyDecode) {
    throw new Error('[ice-trading-chart] createDepthTopic 需要 decode 或 parser（解析 WS 报文 / REST 响应）');
  }
  const base = {
    name,
    keyOf,
    subscribe: (params: DepthTopicParams) => options.subscribe(params),
    unsubscribe: options.unsubscribe ? (params: DepthTopicParams) => options.unsubscribe!(params) : undefined,
    initial: () => createDepthStore({ depth: options.depth }),
    apply: (store: DepthStore | undefined, payload: DepthMessage) => {
      const data = store || createDepthStore({ depth: options.depth });
      const event = data.apply(payload);
      return { data, kind: event.type };
    },
  };
  if (parser) {
    const canFallback = typeof parser.snapshot === 'function' || !!(customFallback && customFallback.parse);
    const fallback = canFallback
      ? {
          path: (params: DepthTopicParams, context: { baseUrl: string }) =>
            defaultDepthFallbackPath(customFallback?.path, params, context),
          ...(customFallback?.parse ? { parse: customFallback.parse } : {}),
          ...(customFallback?.intervalMs !== undefined ? { intervalMs: customFallback.intervalMs } : {}),
        }
      : undefined;
    return attachTopicParser<DepthTopicParams, DepthMessage, DepthStore>(
      { ...base, ...(fallback ? { fallback } : {}) },
      parser
    );
  }
  const fallback: RealtimeTopicFallback<DepthTopicParams> = {
    path: (params, context) => defaultDepthFallbackPath(customFallback?.path, params, context),
    parse: customFallback?.parse || defaultDepthFallbackParse,
    ...(customFallback?.intervalMs !== undefined ? { intervalMs: customFallback.intervalMs } : {}),
  };
  return {
    ...base,
    decode: (message) => {
      const hit = legacyDecode!(message);
      if (!hit) return null;
      const list = Array.isArray(hit) ? hit : [hit];
      const out: RealtimeDecoded<any>[] = [];
      for (const item of list) {
        if (!item || item.key === undefined || item.key === null) continue;
        out.push({ key: String(item.key), payload: item.message });
      }
      if (!out.length) return null;
      return out.length === 1 ? out[0] : out;
    },
    fallback,
  };
}

/** 仓位 topic 的参数（一般按账户订阅，所以默认一个空对象 → key 固定 `account`）。 */
export interface PositionTopicOptions {
  name?: string;
  keyOf?: (params: unknown) => string;
  subscribe: (params: unknown) => unknown;
  unsubscribe?: (params: unknown) => unknown;
  /** **旧写法**：报文 → `{ key, positions }`；支持数组。给了 `parser` 时不生效。 */
  decode?: (message: unknown) => { key: string; positions: any } | Array<{ key: string; positions: any }> | null;
  /** **新写法（推荐）**：统一解析器（`createPositionParser`），WS upsert 与 REST 全量快照共用 `item` 映射。 */
  parser?: PositionParser<unknown>;
  /** REST 降级配置（hub 配了 `fallback.apiUrl` 才生效）；默认路径 `/positions`，默认解析 `[...]` / `{ positions }` / `{ data }`（整体替换）。 */
  fallback?: RealtimeTopicFallback<unknown>;
}

function defaultPositionFallbackPath(
  customPath: RealtimeTopicFallback<unknown>['path'] | undefined,
  params: unknown,
  context: { baseUrl: string }
): string {
  if (typeof customPath === 'function') return customPath(params, context);
  return resolveApiUrl(context.baseUrl, customPath !== undefined ? String(customPath) : '/positions');
}

function defaultPositionFallbackParse(body: any): any {
  const list = Array.isArray(body)
    ? body
    : Array.isArray((body as any)?.positions)
      ? (body as any).positions
      : Array.isArray((body as any)?.data)
        ? (body as any).data
        : null;
  if (!list) {
    throw new Error('[ice-trading-chart] fallback positions 响应不是数组（期望 [...] / { positions: [...] } / { data: [...] }）');
  }
  // REST 轮询拿到的是全量快照：整体替换（WS 增量里平掉的仓位在快照里消失）
  return { positions: list, replace: true };
}

/** 仓位 topic：store 是 `PositionStore`（按 symbol + 方向 upsert，size<=0 摘掉）。 */
export function createPositionTopic(options: PositionTopicOptions): RealtimeTopic<unknown, PositionStore> {
  const name = options.name || 'positions';
  const keyOf = options.keyOf || (() => 'account');
  const customFallback = options.fallback;
  const parser = options.parser;
  const legacyDecode = options.decode;
  if (!parser && !legacyDecode) {
    throw new Error('[ice-trading-chart] createPositionTopic 需要 decode 或 parser（解析 WS 报文 / REST 响应）');
  }
  const base = {
    name,
    keyOf,
    subscribe: (params: unknown) => options.subscribe(params),
    unsubscribe: options.unsubscribe ? (params: unknown) => options.unsubscribe!(params) : undefined,
    initial: () => createPositionStore(),
    apply: (store: PositionStore | undefined, payload: PositionPayload) => {
      const data = store || createPositionStore();
      if (payload && typeof payload === 'object' && !Array.isArray(payload) && (payload as any).replace === true) {
        data.clear();
        data.apply(Array.isArray((payload as any).positions) ? (payload as any).positions : []);
        return { data, kind: 'positions' };
      }
      data.apply(payload as any);
      return { data, kind: 'positions' };
    },
  };
  if (parser) {
    const canFallback = typeof parser.snapshot === 'function' || !!(customFallback && customFallback.parse);
    const fallback = canFallback
      ? {
          path: (params: unknown, context: { baseUrl: string }) =>
            defaultPositionFallbackPath(customFallback?.path, params, context),
          ...(customFallback?.parse ? { parse: customFallback.parse } : {}),
          ...(customFallback?.intervalMs !== undefined ? { intervalMs: customFallback.intervalMs } : {}),
        }
      : undefined;
    return attachTopicParser<unknown, PositionPayload, PositionStore>(
      { ...base, ...(fallback ? { fallback } : {}) },
      parser
    );
  }
  const fallback: RealtimeTopicFallback<unknown> = {
    path: (params, context) => defaultPositionFallbackPath(customFallback?.path, params, context),
    parse: customFallback?.parse || defaultPositionFallbackParse,
    ...(customFallback?.intervalMs !== undefined ? { intervalMs: customFallback.intervalMs } : {}),
  };
  return {
    ...base,
    decode: (message) => {
      const hit = legacyDecode!(message);
      if (!hit) return null;
      const list = Array.isArray(hit) ? hit : [hit];
      const out: RealtimeDecoded<any>[] = [];
      for (const item of list) {
        if (!item || item.key === undefined || item.key === null) continue;
        out.push({ key: String(item.key), payload: item.positions });
      }
      if (!out.length) return null;
      return out.length === 1 ? out[0] : out;
    },
    fallback,
  };
}
