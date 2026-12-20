import { readOhlc } from './ohlc';
import { getIndicator } from './indicators/registry';
import { buildIndicatorInput, resolveIndicatorParams } from './indicators/controller';
import type { IndicatorParams } from './indicators/types';
import type { TradingSeriesOption } from './types';

/**
 * 客户端预警引擎：条件定义 + 逐根评估 + 每根去重 + 触发日志 / 回调 / 通知适配器。
 *
 * 条件组合上限默认 5 条（AND / OR）。价格类条件用**相邻两根收盘**判穿越 / 进出区间 / 涨跌幅，
 * 指标条件直接算注册表里的指标（同一份 `compute`），画线类由应用通过 `custom` 谓词接入。
 */

export type AlertDirection = 'up' | 'down' | 'both';

export type AlertCondition =
  | { type: 'price-cross'; price: number; direction?: AlertDirection }
  | { type: 'range'; low: number; high: number; mode?: 'enter' | 'exit' }
  | { type: 'change-pct'; pct: number; window?: number; direction?: AlertDirection }
  | { type: 'indicator'; id: string; op: 'above' | 'below' | 'cross-up' | 'cross-down'; value: number; key?: string; params?: Partial<IndicatorParams> }
  | { type: 'custom'; label?: string; predicate: (candle: AlertCandle, context: AlertContext) => boolean };

export interface AlertCandle {
  x: unknown;
  index: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface AlertContext {
  index: number;
  prev: AlertCandle | null;
  total: number;
}

export interface AlertRecord {
  id: string;
  name: string;
  conditions: AlertCondition[];
  logic: 'and' | 'or';
  enabled: boolean;
  /** 同一根 K 上重复触发（默认 false：每根只提醒一次）。 */
  repeatPerBar: boolean;
  createdAt: number;
}

export interface AlertTriggered {
  alertId: string;
  name: string;
  barKey: string;
  index: number;
  price: number;
  at: number;
  message: string;
  conditions: AlertCondition[];
}

export interface AlertEngineOptions {
  /** 条件组合上限，默认 5。 */
  maxConditions?: number;
  /** 触发时的通知适配器（浏览器通知 / Webhook / 自定义回调）。 */
  notifiers?: Array<(entry: AlertTriggered) => void>;
}

export interface AlertEngine {
  add(input: { name?: string; conditions: AlertCondition[]; logic?: 'and' | 'or'; repeatPerBar?: boolean; enabled?: boolean }): AlertRecord | null;
  remove(id: string): boolean;
  enable(id: string, enabled: boolean): boolean;
  get(id: string): AlertRecord | null;
  list(): AlertRecord[];
  /** 评估最新一根 K；返回本次新触发的条目。 */
  check(candles: TradingSeriesOption | undefined, now?: number): AlertTriggered[];
  log(): AlertTriggered[];
  clearLog(): void;
  onTrigger(listener: (entry: AlertTriggered) => void): () => void;
  clear(): void;
  destroy(): void;
}

let alertSeq = 0;

function barX(candles: TradingSeriesOption, index: number): unknown {
  const raw: any = Array.isArray(candles.data) ? candles.data[index] : undefined;
  const field = candles.xField || 'x';
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    if (raw[field] !== undefined) return raw[field];
    if (raw.name !== undefined) return raw.name;
  }
  return index;
}

function toAlertCandles(candles: TradingSeriesOption | undefined): AlertCandle[] {
  if (!candles || !Array.isArray(candles.data)) return [];
  const out: AlertCandle[] = [];
  let last = 0;
  for (let i = 0; i < candles.data.length; i++) {
    const ohlc = readOhlc(candles.data[i], candles);
    if (ohlc) last = ohlc[1];
    const o = ohlc ? ohlc[0] : last;
    const c = ohlc ? ohlc[1] : last;
    const l = ohlc ? ohlc[2] : last;
    const h = ohlc ? ohlc[3] : last;
    out.push({ x: barX(candles, i), index: i, open: o, high: h, low: l, close: c });
  }
  return out;
}

function describeCondition(condition: AlertCondition): string {
  switch (condition.type) {
    case 'price-cross':
      return `价格${condition.direction === 'down' ? '下穿' : condition.direction === 'up' ? '上穿' : '穿越'} ${condition.price}`;
    case 'range':
      return `价格${condition.mode === 'exit' ? '离开' : '进入'}区间 [${condition.low}, ${condition.high}]`;
    case 'change-pct':
      return `涨跌幅${condition.direction === 'down' ? '跌' : condition.direction === 'up' ? '涨' : '超过'} ${Math.abs(condition.pct)}%（${condition.window || 1} 根）`;
    case 'indicator':
      return `${condition.id}${condition.op === 'above' ? '上穿' : condition.op === 'below' ? '跌破' : condition.op === 'cross-up' ? '金叉' : '死叉'} ${condition.value}`;
    case 'custom':
      return condition.label || '自定义条件';
    default:
      return '';
  }
}

function indicatorValue(
  candles: TradingSeriesOption,
  index: number,
  condition: Extract<AlertCondition, { type: 'indicator' }>,
  cache: Map<string, Array<number | null>>
): { cur: number | null; prev: number | null } {
  const descriptor = getIndicator(condition.id);
  if (!descriptor) return { cur: null, prev: null };
  const params = resolveIndicatorParams(descriptor, condition.params);
  const cacheKey = `${condition.id}:${JSON.stringify(params)}:${condition.key || ''}`;
  let series = cache.get(cacheKey);
  if (!series) {
    const input = buildIndicatorInput(candles);
    const output = descriptor.compute(input, params);
    const target = condition.key ? output.series.find((one) => one.key === condition.key) : output.series[0];
    series = (target ? target.data : []) as Array<number | null>;
    cache.set(cacheKey, series);
  }
  const clean = (v: number | null | undefined): number | null => (v === null || v === undefined || !isFinite(v) ? null : v);
  return { cur: clean(series[index]), prev: clean(series[index - 1]) };
}

function evaluateCondition(
  condition: AlertCondition,
  candles: TradingSeriesOption,
  bars: AlertCandle[],
  index: number,
  cache: Map<string, Array<number | null>>
): boolean {
  const cur = bars[index];
  const prev = index > 0 ? bars[index - 1] : null;
  if (!cur) return false;
  switch (condition.type) {
    case 'price-cross': {
      if (!prev) return false;
      const direction = condition.direction || 'both';
      const up = prev.close < condition.price && cur.close >= condition.price;
      const down = prev.close > condition.price && cur.close <= condition.price;
      return direction === 'up' ? up : direction === 'down' ? down : up || down;
    }
    case 'range': {
      if (!prev) return false;
      const inside = (c: AlertCandle) => c.close >= condition.low && c.close <= condition.high;
      return condition.mode === 'exit' ? inside(prev) && !inside(cur) : !inside(prev) && inside(cur);
    }
    case 'change-pct': {
      const window = Math.max(1, Math.floor(condition.window || 1));
      if (index - window < 0) return false;
      const base = bars[index - window].close;
      if (!base) return false;
      const pct = ((cur.close - base) / base) * 100;
      const direction = condition.direction || 'both';
      const threshold = Math.abs(condition.pct);
      return direction === 'up' ? pct >= threshold : direction === 'down' ? pct <= -threshold : Math.abs(pct) >= threshold;
    }
    case 'indicator': {
      const { cur: value, prev: previous } = indicatorValue(candles, index, condition, cache);
      if (value === null) return false;
      if (condition.op === 'above') return value > condition.value;
      if (condition.op === 'below') return value < condition.value;
      if (previous === null) return false;
      if (condition.op === 'cross-up') return previous <= condition.value && value > condition.value;
      return previous >= condition.value && value < condition.value;
    }
    case 'custom': {
      try {
        return !!condition.predicate(cur, { index, prev, total: bars.length });
      } catch (error) {
        return false;
      }
    }
    default:
      return false;
  }
}

export function createAlertEngine(options: AlertEngineOptions = {}): AlertEngine {
  const maxConditions = options.maxConditions && options.maxConditions > 0 ? Math.floor(options.maxConditions) : 5;
  const alerts: AlertRecord[] = [];
  const logs: AlertTriggered[] = [];
  const lastBarByAlert = new Map<string, string>();
  const listeners = new Set<(entry: AlertTriggered) => void>();
  const notifiers = (options.notifiers || []).slice();

  const emit = (entry: AlertTriggered) => {
    logs.push(entry);
    for (const listener of Array.from(listeners)) {
      try {
        listener(entry);
      } catch (error) {
        void error;
      }
    }
    for (const notifier of notifiers) {
      try {
        notifier(entry);
      } catch (error) {
        void error;
      }
    }
  };

  return {
    add(input) {
      if (!input || !Array.isArray(input.conditions) || input.conditions.length === 0) return null;
      if (input.conditions.length > maxConditions) return null;
      alertSeq += 1;
      const record: AlertRecord = {
        id: `alert-${alertSeq}`,
        name: input.name || describeCondition(input.conditions[0]),
        conditions: input.conditions.slice(),
        logic: input.logic === 'or' ? 'or' : 'and',
        enabled: input.enabled !== false,
        repeatPerBar: input.repeatPerBar === true,
        createdAt: Date.now(),
      };
      alerts.push(record);
      return { ...record, conditions: record.conditions.slice() };
    },
    remove(id) {
      const index = alerts.findIndex((one) => one.id === id);
      if (index < 0) return false;
      alerts.splice(index, 1);
      lastBarByAlert.delete(id);
      return true;
    },
    enable(id, enabled) {
      const found = alerts.find((one) => one.id === id);
      if (!found) return false;
      found.enabled = !!enabled;
      if (!enabled) lastBarByAlert.delete(id);
      return true;
    },
    get(id) {
      const found = alerts.find((one) => one.id === id);
      return found ? { ...found, conditions: found.conditions.slice() } : null;
    },
    list() {
      return alerts.map((one) => ({ ...one, conditions: one.conditions.slice() }));
    },
    check(candles, now) {
      const triggered: AlertTriggered[] = [];
      if (!candles || !Array.isArray(candles.data) || !candles.data.length) return triggered;
      const bars = toAlertCandles(candles);
      const index = bars.length - 1;
      const cur = bars[index];
      const key = String(cur.x);
      const cache = new Map<string, Array<number | null>>();
      for (const alert of alerts) {
        if (!alert.enabled) continue;
        const results = alert.conditions.map((condition) => evaluateCondition(condition, candles, bars, index, cache));
        const matched = alert.logic === 'or' ? results.some(Boolean) : results.every(Boolean);
        if (!matched) continue;
        if (!alert.repeatPerBar && lastBarByAlert.get(alert.id) === key) continue;
        lastBarByAlert.set(alert.id, key);
        const entry: AlertTriggered = {
          alertId: alert.id,
          name: alert.name,
          barKey: key,
          index,
          price: cur.close,
          at: now === undefined ? Date.now() : now,
          message: alert.conditions.map(describeCondition).join(alert.logic === 'or' ? ' 或 ' : ' 且 '),
          conditions: alert.conditions.slice(),
        };
        triggered.push(entry);
        emit(entry);
      }
      return triggered;
    },
    log: () => logs.slice(),
    clearLog() {
      logs.length = 0;
    },
    onTrigger(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clear() {
      alerts.length = 0;
      lastBarByAlert.clear();
    },
    destroy() {
      listeners.clear();
      alerts.length = 0;
      logs.length = 0;
      lastBarByAlert.clear();
    },
  };
}

// ---- 条件构造糖（可选；直接写对象也可以） ------------------------------------------------

export const priceCross = (price: number, direction: AlertDirection = 'both'): AlertCondition => ({
  type: 'price-cross',
  price,
  direction,
});

export const rangeAlert = (low: number, high: number, mode: 'enter' | 'exit' = 'enter'): AlertCondition => ({
  type: 'range',
  low,
  high,
  mode,
});

export const changePctAlert = (pct: number, options: { window?: number; direction?: AlertDirection } = {}): AlertCondition => ({
  type: 'change-pct',
  pct,
  window: options.window,
  direction: options.direction,
});

export const indicatorAlert = (
  id: string,
  op: Extract<AlertCondition, { type: 'indicator' }>['op'],
  value: number,
  options: { key?: string; params?: Partial<IndicatorParams> } = {}
): AlertCondition => ({ type: 'indicator', id, op, value, key: options.key, params: options.params });

/** 浏览器通知适配器（需已授权 Notification；不支持 / 未授权时静默跳过）。 */
export function createBrowserNotificationNotifier(title = '预警'): (entry: AlertTriggered) => void {
  return (entry) => {
    try {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      new Notification(title, { body: `${entry.name} · ${entry.message}` });
    } catch (error) {
      void error;
    }
  };
}

/** Webhook 适配器：POST JSON；`fetchImpl` 可注入（测试 / 非浏览器环境）。 */
export function createWebhookNotifier(
  url: string,
  fetchImpl?: (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<unknown>
): (entry: AlertTriggered) => void {
  return (entry) => {
    const doFetch = fetchImpl || (typeof fetch === 'function' ? (fetch as any) : null);
    if (!doFetch) return;
    try {
      void Promise.resolve(
        doFetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'alert', ...entry, at: new Date(entry.at).toISOString() }),
        })
      ).catch(() => undefined);
    } catch (error) {
      void error;
    }
  };
}
