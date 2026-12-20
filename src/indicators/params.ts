import type { IndicatorParams } from './types';

/** 读取数字参数（非法 / 缺失回退默认值，周期类在调用处取整）。 */
export function paramNumber(params: IndicatorParams, id: string, fallback: number): number {
  const raw = params[id];
  const value = typeof raw === 'number' ? raw : Number(raw);
  return isFinite(value) && value > 0 ? value : fallback;
}

/** 读取周期列表参数（多均线）。 */
export function paramNumbers(params: IndicatorParams, id: string, fallback: number[]): number[] {
  const raw = params[id];
  if (Array.isArray(raw)) {
    const list = raw
      .map(Number)
      .filter((n) => isFinite(n) && n > 0)
      .map((n) => Math.floor(n));
    if (list.length) return list;
  }
  return fallback.slice();
}
