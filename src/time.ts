/**
 * 交易时间工具：时区感知的时间格式化 + 会话日历。
 *
 * 不依赖第三方库（只用 `Intl.DateTimeFormat`）；格式化用 `formatToParts` 自己拼，
 * 不赌各浏览器在 locale 分隔符 / 顺序上的差异。
 */

export type MarketTimeMode = 'date' | 'time' | 'datetime' | 'full';

export interface MarketTimeOptions {
  locale?: string;
  /** IANA 时区名（如 `Asia/Shanghai` / `America/New_York`）；不给用运行环境本地时区。 */
  timezone?: string;
  /** 12 小时制（默认 false = 24 小时制）。 */
  hour12?: boolean;
}

interface TimeParts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
  period: string;
}

/**
 * `Intl.DateTimeFormat` 实例缓存：构造一个 formatter 比格式化一次贵得多，而轴标签 / 准星 /
 * 会话时钟是按帧反复调用的。键 = locale|timezone|时制|是否带秒（非法时区的结果也按该键缓存）。
 */
const formatterCache = new Map<string, { formatter: Intl.DateTimeFormat; dayPeriod: boolean }>();

function resolveFormatter(locale: string | undefined, timezone: string | undefined, hour12: boolean, withSeconds: boolean) {
  const key = `${locale || 'en-US'}|${timezone || ''}|${hour12 ? '12' : '24'}|${withSeconds ? 's' : 'm'}`;
  const cached = formatterCache.get(key);
  if (cached) return cached;
  const intlOptions: any = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
    hour12,
    hourCycle: hour12 ? undefined : 'h23',
  };
  if (timezone) intlOptions.timeZone = timezone;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat(locale || 'en-US', intlOptions);
  } catch (error) {
    // 非法时区 / locale：退回本地
    formatter = new Intl.DateTimeFormat('en-US', { ...intlOptions, timeZone: undefined });
  }
  const entry = { formatter, dayPeriod: hour12 };
  if (formatterCache.size >= 64) formatterCache.clear();
  formatterCache.set(key, entry);
  return entry;
}

function localParts(value: number | string | Date, options: MarketTimeOptions = {}, withSeconds = false): TimeParts | null {
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  if (!isFinite(time)) return null;
  const { formatter, dayPeriod } = resolveFormatter(options.locale, options.timezone, options.hour12 === true, withSeconds);
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  return {
    year: parts.year || '',
    month: parts.month || '',
    day: parts.day || '',
    hour: parts.hour || '00',
    minute: parts.minute || '00',
    second: parts.second || '00',
    period: dayPeriod ? parts.dayPeriod || '' : '',
  };
}

/** 按模式格式化时间；非法输入返回空串。 */
export function formatMarketTime(
  value: number | string | Date,
  mode: MarketTimeMode = 'datetime',
  options: MarketTimeOptions = {}
): string {
  const parts = localParts(value, options, mode === 'full');
  if (!parts) return '';
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const hour12 = options.hour12 === true;
  const time = hour12
    ? `${parts.period} ${parts.hour}:${parts.minute}${mode === 'full' ? `:${parts.second}` : ''}`.trim()
    : `${parts.hour}:${parts.minute}${mode === 'full' ? `:${parts.second}` : ''}`;
  if (mode === 'date') return date;
  if (mode === 'time') return time;
  return `${date} ${time}`;
}

/** 绑定时区 / 时制的格式化器工厂（给图表轴 / 十字光标用）。 */
export function createTimeFormatter(options: MarketTimeOptions = {}) {
  return {
    date: (value: number | string | Date) => formatMarketTime(value, 'date', options),
    time: (value: number | string | Date) => formatMarketTime(value, 'time', options),
    datetime: (value: number | string | Date) => formatMarketTime(value, 'datetime', options),
    full: (value: number | string | Date) => formatMarketTime(value, 'full', options),
  };
}

export interface SessionCalendarOptions {
  timezone?: string;
  /** 交易时段开始 `HH:MM`（默认 `00:00`）。 */
  open?: string;
  /** 交易时段结束 `HH:MM`（默认 `24:00`；支持 24:00 表示当天结束）。 */
  close?: string;
  /** 交易日（0=周日 .. 6=周六），默认周一到周五 [1,2,3,4,5]。 */
  weekdays?: number[];
  /** 节假日日期（`YYYY-MM-DD`，按 `timezone` 的日历日）。 */
  holidays?: string[];
  locale?: string;
}

export interface SessionState {
  session: 'open' | 'closed' | 'holiday';
  open: boolean;
  /** 当地日历日 `YYYY-MM-DD`。 */
  date: string;
  /** 当地星期（0=周日）。 */
  weekday: number;
  /** 当地分钟数（0~1439）。 */
  minutes: number;
}

export interface SessionCalendar {
  stateAt(value: number | string | Date): SessionState;
  isOpen(value: number | string | Date): boolean;
}

function parseClock(text: string | undefined, fallback: number): number {
  if (!text) return fallback;
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text).trim());
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!isFinite(hours) || !isFinite(minutes)) return fallback;
  return Math.max(0, Math.min(1440, hours * 60 + minutes));
}

/**
 * 会话日历：按 `timezone` 的日历日与星期判断是否在交易时段内。
 * 半日市 / 临时休市通过 `holidays` 或自行组合多个日历表达。
 */
export function createSessionCalendar(options: SessionCalendarOptions = {}): SessionCalendar {
  const openMinutes = parseClock(options.open, 0);
  const closeMinutes = parseClock(options.close, 1440);
  const weekdays = new Set(options.weekdays && options.weekdays.length ? options.weekdays : [1, 2, 3, 4, 5]);
  const holidays = new Set(options.holidays || []);

  const stateAt = (value: number | string | Date): SessionState => {
    const parts = localParts(value, { timezone: options.timezone, locale: options.locale }, false);
    if (!parts) return { session: 'closed', open: false, date: '', weekday: -1, minutes: -1 };
    const date = `${parts.year}-${parts.month}-${parts.day}`;
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const minutes = Number(parts.hour) * 60 + Number(parts.minute);
    if (holidays.has(date)) {
      return { session: 'holiday', open: false, date, weekday, minutes };
    }
    const inDay = weekdays.has(weekday) && minutes >= openMinutes && minutes < closeMinutes;
    return { session: inDay ? 'open' : 'closed', open: inDay, date, weekday, minutes };
  };

  return {
    stateAt,
    isOpen(value) {
      return stateAt(value).open;
    },
  };
}
