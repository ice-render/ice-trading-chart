import type { RealtimeDecodeResult, RealtimeTopic, RealtimeTopicFallback } from './hub';

/**
 * **实时层解析抽象（基础件）**：把「不同调用方各样的报文 / REST 响应」和
 * 「本库的标准载荷」之间的转换收敛成可组合、可单测的纯函数。
 *
 * 分三层：
 * 1. 值工具：`getPath`（嵌套路径）/ `parseNumber` / `parseTimestamp` / `maybeJson` / `asArray`；
 * 2. 结构解析：`createRecordParser`（声明式字段映射：别名路径、类型转换、required / default、批量）；
 * 3. 领域解析器：`src/realtime/parsers.ts` 的 `createCandleParser` / `createDepthParser` /
 *    `createPositionParser`（WS 与 REST 共用同一份字段映射，产出 topic `apply` 能吃的最终结载荷），
 *    以及 `attachTopicParser`（把任何 `TopicParser` 挂到自定义 topic 的 `decode` + `fallback.parse`）。
 *
 * 错误口径：解析失败统一抛 `RealtimeParseError`（带 `field` / `index`）；hub 会把它交给 `onError`
 * 并隔离这一条（不会打断同帧其它报文）。调用方若想「坏数据静默跳过」用
 * `createRecordParser(schema, { onInvalid: 'skip', onError })`，或让 `refine` / `transform` 返回 null（显式丢弃）。
 */

/** 解析失败（格式不符 / 必需字段缺失 / 数值非法）。`field` / `index` 标出出错位置。 */
export class RealtimeParseError extends Error {
  public readonly field?: string;
  public readonly index?: number;
  constructor(message: string, context: { field?: string; index?: number } = {}) {
    super(`[ice-trading-chart] ${message}`);
    this.name = 'RealtimeParseError';
    this.field = context.field;
    this.index = context.index;
    Object.setPrototypeOf(this, RealtimeParseError.prototype);
  }
}

/** 把「单条 / 数组 / 空」统一成数组（null/undefined → []，非数组 → 单元素数组）。 */
export function asArray<T = any>(value: T | T[] | null | undefined): T[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value as T];
}

const pathCache = new Map<string, Array<string | number>>();
function pathTokens(path: string): Array<string | number> {
  const cached = pathCache.get(path);
  if (cached) return cached;
  const tokens: Array<string | number> = [];
  let current = '';
  let i = 0;
  const flush = () => {
    if (current) tokens.push(current);
    current = '';
  };
  while (i < path.length) {
    const ch = path[i];
    if (ch === '.') {
      flush();
      i += 1;
      continue;
    }
    if (ch === '[') {
      flush();
      const end = path.indexOf(']', i + 1);
      if (end < 0) {
        current += path.slice(i + 1);
        break;
      }
      const inside = path.slice(i + 1, end).trim();
      if (/^\d+$/.test(inside)) tokens.push(Number(inside));
      else if ((inside.startsWith('"') && inside.endsWith('"')) || (inside.startsWith("'") && inside.endsWith("'"))) {
        tokens.push(inside.slice(1, -1));
      } else if (inside) tokens.push(inside);
      i = end + 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  flush();
  pathCache.set(path, tokens);
  return tokens;
}

/**
 * 按路径取值：支持 `'k.c'`、`'data[0].price'`、`'[1]'`、`'a.b[0].c'`。
 * 路径为空返回原值；中途缺失返回 undefined（不抛错）。
 */
export function getPath(source: any, path: string | number): any {
  if (source === null || source === undefined) return undefined;
  if (typeof path === 'number') return (source as any)[path];
  if (!path) return source;
  let current: any = source;
  for (const token of pathTokens(path)) {
    if (current === null || current === undefined) return undefined;
    current = current[token as any];
  }
  return current;
}

/** 宽松数值转换：number / 数字字符串（允许首尾空白）→ 有限数值；其它（空串、布尔、null、对象）→ null。 */
export function parseNumber(value: unknown): number | null {
  if (typeof value === 'number') return isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return null;
    const n = Number(text);
    return isFinite(n) ? n : null;
  }
  return null;
}

export type TimeUnit = 'ms' | 's' | 'us' | 'auto';

/**
 * 时间 → **毫秒时间戳**。
 * - 数值 / 数字字符串：按 `unit` 换算；`auto`（默认）按量级猜：ns ≥1e17、µs ≥1e14、ms ≥1e11、其余按秒；
 * - ISO 日期字符串（非纯数字）：`Date.parse`；
 * - 解析失败返回 null。早于 1973 年的毫秒时间戳请显式传 `unit: 'ms'`。
 */
export function parseTimestamp(value: unknown, unit: TimeUnit = 'auto'): number | null {
  let n: number | null = null;
  if (typeof value === 'number') {
    n = isFinite(value) ? value : null;
  } else if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return null;
    if (/^-?\d+(\.\d+)?$/.test(text)) n = Number(text);
    else {
      const parsed = Date.parse(text);
      return isFinite(parsed) ? parsed : null;
    }
  } else if (value instanceof Date) {
    const t = value.getTime();
    return isFinite(t) ? t : null;
  }
  if (n === null || !isFinite(n)) return null;
  if (unit === 'ms') return n;
  if (unit === 's') return n * 1000;
  if (unit === 'us') return n / 1000;
  const abs = Math.abs(n);
  if (abs >= 1e17) return n / 1e6;
  if (abs >= 1e14) return n / 1000;
  if (abs >= 1e11) return n;
  return n * 1000;
}

/** 字符串尝试按 JSON 解析（双重编码字段常见）；不是字符串或解析失败时原样返回。 */
export function maybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text || (text[0] !== '{' && text[0] !== '[' && text[0] !== '"')) return value;
  try {
    return JSON.parse(text);
  } catch {
    return value;
  }
}

/** 解析后的带 key 载荷（hub 据 key 找到订阅后走 topic.apply）。 */
export interface ParsedPayload<TPayload = any> {
  key: string;
  payload: TPayload;
}

export type ParserMessageResult<TPayload = any> = ParsedPayload<TPayload> | ParsedPayload<TPayload>[] | null | undefined;

/**
 * **通用 topic 解析器**：一个 topic 的「WS 帧 → 载荷」+「REST 响应 → 快照载荷」两份映射。
 * 内置 topic 工厂可以直接接它（`createCandleTopic({ parser })` 等），自定义 topic 用
 * `attachTopicParser(topic, parser)` 挂上；解析器本身是纯对象，可跨 topic / 跨环境复用。
 */
export interface TopicParser<TParams = any, TPayload = any> {
  /** WS 帧 → 0..N 条带 key 的规范化载荷（返回 null 表示不是本协议的帧 / 忽略）。 */
  message(message: unknown): ParserMessageResult<TPayload>;
  /** REST 响应体 → 快照载荷（返回 null 表示忽略这次轮询结果）；不给则 REST 降级不可用。 */
  snapshot?(body: unknown, context: { params: TParams; key: string }): TPayload | null | undefined;
}

/** 单个字段的取值来源：路径字符串或取值函数。 */
export type FieldReader<TContext = any> = string | ((source: any, context: TContext) => any);

/** 字段声明。 */
export interface FieldSpec<T = any, TContext = any> {
  /** 取值路径 / 函数，或备选列表（按顺序取第一个非 null/undefined）。缺省用字段名本身当路径。 */
  from?: FieldReader<TContext> | FieldReader<TContext>[];
  /** 值变换（常用 `parseNumber` / `parseTimestamp` 包一层；返回 null/undefined 视为缺值）。 */
  parse?: (value: any, source: any, context: TContext) => any;
  /** 缺失或解析为空时抛 `RealtimeParseError`。 */
  required?: boolean;
  /** 缺失或解析为空时的默认值（可为函数）；给了它就不会因为缺值报错（`default: null` 可保留空值）。 */
  default?: T | ((context: TContext) => T);
}

/** 记录 schema：键是目标字段名，值是 `FieldSpec` 或简写（路径字符串 / 取值函数）。 */
export type RecordSchema<TTarget extends Record<string, any>, TContext = any> = {
  [K in keyof TTarget]?: FieldSpec<TTarget[K], TContext> | FieldReader<TContext>;
};

export interface RecordParserOptions<TTarget, TContext = any> {
  /** 整条记录后处理 / 跨字段校验（拿到已解析字段）；返回 null 显式丢弃该条。 */
  transform?: (record: TTarget, source: any, context: TContext) => TTarget | null;
  /** 解析失败策略：`'throw'`（默认，抛 `RealtimeParseError`）或 `'skip'`（返回 null，配合 `onError` 上报）。 */
  onInvalid?: 'throw' | 'skip';
  /** 失败回调（两种策略都会调用）。 */
  onError?: (error: RealtimeParseError, source: any, context: TContext) => void;
}

export interface RecordParser<TTarget, TContext = any> {
  /** 把一条原始记录解析成 `TTarget`；`transform` 显式丢弃或 `onInvalid:'skip'` 时返回 null。 */
  (source: any, context: TContext): TTarget | null;
  /** 批量解析（自动跳过 null）；出错时在错误上带下标（`index`）。 */
  many(sources: unknown[], context: TContext): TTarget[];
}

function readSourceValue(source: any, reader: FieldReader | undefined, key: string, context: any): any {
  if (reader === undefined) return getPath(source, key);
  if (typeof reader === 'string') return getPath(source, reader);
  if (typeof reader === 'function') return reader(source, context);
  return undefined;
}

/**
 * **声明式记录解析器**：把任意字段命名的原始对象/元组解析成规范对象。
 *
 * ```ts
 * const parseBar = createRecordParser<{ at: number; o: number; h: number; l: number; c: number; v: number }>({
 *   at: { from: ['openTime', 't', '[0]'], parse: (v) => parseTimestamp(v), required: true },
 *   o: { from: ['open', 'o', '[1]'], parse: parseNumber, required: true },
 *   // …字段名省略 `from` 时默认按目标字段名取
 * });
 * const bar = parseBar(raw);            // 失败抛 RealtimeParseError
 * const rows = parseBar.many(list, {}); // 批量（skip 策略下自动滤掉坏行）
 * ```
 */
export function createRecordParser<TTarget extends Record<string, any>, TContext = any>(
  schema: RecordSchema<TTarget, TContext>,
  options: RecordParserOptions<TTarget, TContext> = {}
): RecordParser<TTarget, TContext> {
  const entries = Object.keys(schema).map((key) => [key, (schema as any)[key]] as const);
  const parseOne = (source: any, context: TContext): TTarget => {
    const out: Record<string, any> = {};
    for (const [key, specLike] of entries) {
      const isShorthand =
        typeof specLike === 'string' || typeof specLike === 'function' || Array.isArray(specLike);
      const spec: FieldSpec = isShorthand ? { from: specLike as FieldReader } : (specLike as FieldSpec);
      let raw: any;
      if (spec.from === undefined) raw = getPath(source, key);
      else if (Array.isArray(spec.from)) {
        raw = undefined;
        for (const reader of spec.from) {
          const candidate = readSourceValue(source, reader, key, context);
          if (candidate !== undefined && candidate !== null) {
            raw = candidate;
            break;
          }
        }
      } else raw = readSourceValue(source, spec.from, key, context);
      let value: any;
      if (raw === undefined || raw === null) {
        if (spec.default !== undefined) value = typeof spec.default === 'function' ? (spec.default as any)(context) : spec.default;
        else if (spec.required) throw new RealtimeParseError(`字段 ${key} 缺失`, { field: key });
        else continue;
      } else {
        value = spec.parse ? spec.parse(raw, source, context) : raw;
        if (value === undefined || value === null) {
          if (spec.default !== undefined) value = typeof spec.default === 'function' ? (spec.default as any)(context) : spec.default;
          else if (spec.required) throw new RealtimeParseError(`字段 ${key} 解析失败（原值 ${JSON.stringify(raw)}）`, { field: key });
          else continue;
        }
      }
      out[key] = value;
    }
    let record = out as TTarget;
    if (options.transform) {
      const next = options.transform(record, source, context);
      if (next === null || next === undefined) return null as unknown as TTarget;
      record = next;
    }
    return record;
  };
  const parser = ((source: any, context: TContext): TTarget | null => {
    try {
      return parseOne(source, context);
    } catch (error) {
      const err =
        error instanceof RealtimeParseError
          ? error
          : new RealtimeParseError(error && (error as Error).message ? (error as Error).message : String(error));
      options.onError?.(err, source, context);
      if (options.onInvalid === 'skip') return null;
      throw err;
    }
  }) as RecordParser<TTarget, TContext>;
  parser.many = (sources: unknown[], context: TContext): TTarget[] => {
    const list = asArray(sources);
    const out: TTarget[] = [];
    for (let i = 0; i < list.length; i++) {
      const item = parser(list[i], context);
      if (item !== null && item !== undefined) out.push(item);
    }
    return out;
  };
  return parser;
}

/** 按行解析（任意映射函数）：自动跳过 null/undefined 结果；数组以外按单项处理。 */
export function parseRows<T, TContext = undefined>(
  rows: unknown,
  parse: (row: any, index: number, context: TContext | undefined) => T | null | undefined,
  context?: TContext
): T[] {
  const list = asArray(rows);
  const out: T[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = parse(list[i], i, context);
    if (item !== null && item !== undefined) out.push(item);
  }
  return out;
}

/**
 * 把 `TopicParser` 挂到**自定义 topic** 上：`decode` 走 `parser.message`（支持一帧多条），
 * `fallback.parse` 走 `parser.snapshot`（已有 `fallback.parse` 时以保留的为准）。
 * 内置 topic 工厂内部也走这套（`createCandleTopic({ parser })` 等）。
 */
export function attachTopicParser<TParams = any, TPayload = any, TData = any>(
  topic: Omit<RealtimeTopic<TParams, TData>, 'decode' | 'fallback'> & {
    fallback?: Omit<RealtimeTopicFallback<TParams>, 'parse'> & { parse?: RealtimeTopicFallback<TParams>['parse'] };
  },
  parser: TopicParser<TParams, TPayload>
): RealtimeTopic<TParams, TData> {
  const decode = (message: unknown): RealtimeDecodeResult => {
    const result = parser.message(message);
    return result === undefined ? null : (result as RealtimeDecodeResult);
  };
  const baseFallback = topic.fallback;
  const snapshotParse =
    parser.snapshot && !(baseFallback && baseFallback.parse)
      ? (body: unknown, context: { params: TParams; key: string }) => {
          const payload = parser.snapshot!(body, context);
          return payload === undefined ? null : payload;
        }
      : undefined;
  const fallback =
    baseFallback || snapshotParse
      ? {
          ...(baseFallback || {}),
          ...(snapshotParse ? { parse: snapshotParse } : {}),
        }
      : undefined;
  return {
    ...topic,
    decode,
    ...(fallback ? { fallback } : {}),
  } as RealtimeTopic<TParams, TData>;
}
