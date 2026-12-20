import type { TradingSeriesOption } from './types';

/**
 * K 线回放控制器：在不可变的历史数据上移动光标，对外给出「截断到光标」的切片。
 *
 * 与图表解耦：宿主在 `onBar` / `subscribe` 里把 `slice` 塞回图表（例如
 * `candleStream.load(slice.data, { replace: true })` 或 `chart.setData`）。
 * 计时器可注入（测试 / 逐帧驱动）。
 */

export type ReplayState = 'idle' | 'playing' | 'paused' | 'finished';

export interface ReplayScheduler {
  set(fn: () => void, ms: number): any;
  clear(id: any): void;
}

const defaultScheduler: ReplayScheduler = {
  set: (fn, ms) => setTimeout(fn, ms) as any,
  clear: (id) => clearTimeout(id as any),
};

export interface ReplayEvent {
  index: number;
  state: ReplayState;
  speed: number;
  total: number;
  slice: TradingSeriesOption;
}

export interface ReplayOptions {
  /** 原始历史（或返回它的取值器）。回放不改动这份数据。 */
  source: TradingSeriesOption | (() => TradingSeriesOption);
  /** 初始光标（默认 0）。 */
  startIndex?: number;
  /** 速度倍率 0.5 ~ 50，默认 1。 */
  speed?: number;
  /** 1 倍速时每根间隔（毫秒），默认 1000。 */
  stepMs?: number;
  scheduler?: ReplayScheduler;
  onBar?: (slice: TradingSeriesOption, index: number, state: ReplayState) => void;
  onStateChange?: (event: ReplayEvent) => void;
}

export interface ReplayController {
  readonly startIndex: number;
  total(): number;
  index(): number;
  state(): ReplayState;
  speed(): number;
  /** 当前光标下的切片（`data` 只到光标那一根；其余字段沿用源对象）。 */
  slice(): TradingSeriesOption;
  play(): boolean;
  pause(): boolean;
  toggle(): void;
  /** 前进 / 后退若干根（默认 1）。返回光标是否变化。 */
  step(delta?: number): boolean;
  setSpeed(speed: number): number;
  /** 跳到某根下标 / 类目 key / Date（对象需带 at/time/t 时间字段）。 */
  seek(target: number | string | Date): boolean;
  reset(): void;
  subscribe(listener: (event: ReplayEvent) => void): () => void;
  destroy(): void;
}

function clampSpeed(speed: number): number {
  const value = Number(speed);
  if (!isFinite(value)) return 1;
  return Math.max(0.5, Math.min(50, value));
}

function barTime(raw: any): number | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw.at !== undefined ? raw.at : raw.time !== undefined ? raw.time : raw.t !== undefined ? raw.t : raw.timestamp;
  if (candidate === undefined || candidate === null) return null;
  if (typeof candidate === 'number' && isFinite(candidate)) return candidate;
  const parsed = new Date(candidate).getTime();
  return isFinite(parsed) ? parsed : null;
}

export function createReplayController(options: ReplayOptions): ReplayController {
  const scheduler = options.scheduler || defaultScheduler;
  const stepMs = options.stepMs && options.stepMs > 0 ? options.stepMs : 1000;
  const getSource = () => (typeof options.source === 'function' ? options.source() : options.source);
  const dataOf = (source: TradingSeriesOption): any[] => (Array.isArray(source.data) ? source.data : []);
  const totalOf = () => dataOf(getSource()).length;
  const startIndexOption = Math.max(0, Math.floor(options.startIndex || 0));
  const listeners = new Set<(event: ReplayEvent) => void>();

  let cursor = Math.min(startIndexOption, Math.max(0, totalOf() - 1));
  let state: ReplayState = 'idle';
  let speed = clampSpeed(options.speed === undefined ? 1 : options.speed);
  let timer: any = null;

  const makeSlice = (): TradingSeriesOption => {
    const source = getSource();
    const data = dataOf(source);
    const end = Math.min(data.length, cursor + 1);
    return { ...source, data: data.slice(0, Math.max(0, end)) } as TradingSeriesOption;
  };

  const emit = (barAdvanced: boolean) => {
    const event: ReplayEvent = { index: cursor, state, speed, total: totalOf(), slice: makeSlice() };
    if (barAdvanced && options.onBar) options.onBar(event.slice, event.index, event.state);
    if (options.onStateChange) options.onStateChange(event);
    for (const listener of Array.from(listeners)) listener(event);
  };

  const clearTimer = () => {
    if (timer !== null) {
      scheduler.clear(timer);
      timer = null;
    }
  };

  const delay = () => Math.max(1, Math.round(stepMs / speed));

  const tick = () => {
    timer = null;
    if (state !== 'playing') return;
    const total = totalOf();
    if (cursor < total - 1) {
      cursor += 1;
      if (cursor >= total - 1) {
        state = 'finished';
        emit(true);
        emit(false);
        return;
      }
      emit(true);
      schedule();
    } else {
      state = 'finished';
      emit(false);
    }
  };

  const schedule = () => {
    clearTimer();
    if (state !== 'playing') return;
    timer = scheduler.set(tick, delay());
  };

  const controller: ReplayController = {
    get startIndex() {
      return Math.min(startIndexOption, Math.max(0, totalOf() - 1));
    },
    total: totalOf,
    index: () => cursor,
    state: () => state,
    speed: () => speed,
    slice: makeSlice,

    play() {
      const total = totalOf();
      if (total <= 0) return false;
      if (cursor >= total - 1) cursor = Math.min(startIndexOption, total - 1);
      state = 'playing';
      emit(true);
      schedule();
      return true;
    },

    pause() {
      if (state !== 'playing') return false;
      clearTimer();
      state = 'paused';
      emit(false);
      return true;
    },

    toggle() {
      if (state === 'playing') controller.pause();
      else controller.play();
    },

    step(delta = 1) {
      const total = totalOf();
      if (total <= 0) return false;
      const next = Math.max(0, Math.min(total - 1, cursor + Math.trunc(delta || 0)));
      if (next === cursor) {
        if (next >= total - 1 && state !== 'finished') {
          state = 'finished';
          emit(false);
        }
        return false;
      }
      cursor = next;
      if (cursor >= total - 1) {
        state = 'finished';
        clearTimer();
      } else if (state === 'finished') {
        state = 'paused';
      }
      emit(true);
      if (state === 'playing') schedule();
      return true;
    },

    setSpeed(next) {
      speed = clampSpeed(next);
      if (state === 'playing') schedule();
      else emit(false);
      return speed;
    },

    seek(target) {
      const data = dataOf(getSource());
      const total = data.length;
      if (!total) return false;
      let next = -1;
      if (typeof target === 'number' && isFinite(target)) {
        next = Math.floor(target);
      } else if (target instanceof Date) {
        const time = target.getTime();
        if (!isFinite(time)) return false;
        for (let i = 0; i < total; i++) {
          const bt = barTime(data[i]);
          if (bt !== null && bt >= time) {
            next = i;
            break;
          }
        }
        if (next < 0) next = total - 1;
      } else if (typeof target === 'string') {
        const keyIndex = data.findIndex((raw: any) => raw && typeof raw === 'object' && (raw.x === target || raw.at === target || raw.name === target));
        if (keyIndex >= 0) next = keyIndex;
        else {
          const time = new Date(target).getTime();
          if (!isFinite(time)) return false;
          for (let i = 0; i < total; i++) {
            const bt = barTime(data[i]);
            if (bt !== null && bt >= time) {
              next = i;
              break;
            }
          }
          if (next < 0) next = total - 1;
        }
      }
      if (next < 0) return false;
      cursor = Math.max(0, Math.min(total - 1, next));
      if (cursor < total - 1) {
        if (state === 'finished') state = 'paused';
      } else {
        state = 'finished';
        clearTimer();
      }
      emit(true);
      if (state === 'playing') schedule();
      return true;
    },

    reset() {
      clearTimer();
      cursor = Math.min(startIndexOption, Math.max(0, totalOf() - 1));
      state = 'idle';
      emit(true);
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    destroy() {
      clearTimer();
      listeners.clear();
      state = 'idle';
    },
  };

  return controller;
}
