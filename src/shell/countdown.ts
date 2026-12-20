/**
 * K 线收盘倒计时：距离当前周期结束还有多久（`mm:ss` 或 `HH:MM:SS`）。
 *
 * 时间源可注入（测试 / 回放用自己的时钟）。
 */
export interface CountdownOptions {
  element: HTMLElement;
  /** 当前周期长度（毫秒）。 */
  intervalMs: () => number;
  /** 当前时间（毫秒），默认 `Date.now()`。 */
  now?: () => number;
  /** 自定义格式化（入参是剩余毫秒）。 */
  format?: (remainingMs: number) => string;
  /** 刷新间隔（毫秒），默认 1000。传 0 不自动计时（由宿主调 refresh）。 */
  tickMs?: number;
}

export interface CountdownHandle {
  text(): string;
  refresh(): string;
  destroy(): void;
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** 默认格式：不足 1 小时 `mm:ss`，否则 `HH:MM:SS`。 */
export function formatCountdown(remainingMs: number): string {
  const total = Math.max(0, Math.floor(remainingMs / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

export function createCountdown(options: CountdownOptions): CountdownHandle {
  const now = options.now || Date.now;
  const format = options.format || formatCountdown;
  let timer: ReturnType<typeof setInterval> | null = null;

  const text = () => {
    const interval = options.intervalMs();
    if (!isFinite(interval) || interval <= 0) return format(0);
    const current = now();
    const remaining = Math.max(0, Math.ceil(current / interval) * interval - current);
    return format(remaining);
  };

  const refresh = () => {
    const next = text();
    options.element.textContent = next;
    return next;
  };

  refresh();
  const tickMs = options.tickMs === undefined ? 1000 : options.tickMs;
  if (tickMs > 0) timer = setInterval(refresh, tickMs);

  return {
    text,
    refresh,
    destroy() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}
