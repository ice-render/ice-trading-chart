import type { IndicatorController } from './controller';
import { getIndicator } from './registry';
import { resolveIndicatorParams } from './controller';
import type { IndicatorParams } from './types';

/**
 * 指标参数模板：按指标保存 / 加载命名参数组合。
 *
 * 存储可注入（`localStorage` 或任意 `StorageLike`）；不给则用内存 store（测试 / 无 DOM 环境）。
 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface IndicatorPreset {
  name: string;
  params: IndicatorParams;
}

export interface IndicatorPresetStore {
  /** 某指标的全部模板（按保存顺序）。 */
  list(indicatorId: string): IndicatorPreset[];
  /** 保存（同名覆盖）。参数按描述符归一化，非法值回退默认。 */
  save(indicatorId: string, name: string, params: Partial<IndicatorParams>): IndicatorPreset | null;
  remove(indicatorId: string, name: string): boolean;
  /** 全部模板的只读快照。 */
  all(): Record<string, IndicatorPreset[]>;
  clear(): void;
}

const DEFAULT_KEY = 'ice-trading-chart:indicator-presets';
const VERSION = 1;

function cloneParams(params: IndicatorParams): IndicatorParams {
  const out: IndicatorParams = {};
  for (const key of Object.keys(params)) {
    const value = params[key];
    out[key] = Array.isArray(value) ? value.slice() : value;
  }
  return out;
}

function createStore(read: () => string | null, write: (value: string) => void, clearStorage: () => void): IndicatorPresetStore {
  const parse = (): Record<string, IndicatorPreset[]> => {
    try {
      const raw = read();
      if (!raw) return {};
      const data = JSON.parse(raw);
      if (!data || data.version !== VERSION || typeof data.items !== 'object' || !data.items) return {};
      return data.items as Record<string, IndicatorPreset[]>;
    } catch (error) {
      return {};
    }
  };
  const persist = (items: Record<string, IndicatorPreset[]>) => {
    write(JSON.stringify({ version: VERSION, items }));
  };

  return {
    list(indicatorId) {
      const items = parse()[indicatorId];
      return Array.isArray(items) ? items.map((item) => ({ name: item.name, params: cloneParams(item.params) })) : [];
    },
    save(indicatorId, name, params) {
      const descriptor = getIndicator(indicatorId);
      if (!descriptor || !name || !String(name).trim()) return null;
      const preset: IndicatorPreset = {
        name: String(name).trim(),
        params: resolveIndicatorParams(descriptor, params),
      };
      const all = parse();
      const list = Array.isArray(all[indicatorId]) ? all[indicatorId] : [];
      const index = list.findIndex((item) => item.name === preset.name);
      if (index >= 0) list[index] = preset;
      else list.push(preset);
      all[indicatorId] = list;
      persist(all);
      return { name: preset.name, params: cloneParams(preset.params) };
    },
    remove(indicatorId, name) {
      const all = parse();
      const list = Array.isArray(all[indicatorId]) ? all[indicatorId] : [];
      const next = list.filter((item) => item.name !== name);
      if (next.length === list.length) return false;
      if (next.length) all[indicatorId] = next;
      else delete all[indicatorId];
      persist(all);
      return true;
    },
    all() {
      const all = parse();
      const out: Record<string, IndicatorPreset[]> = {};
      for (const key of Object.keys(all)) {
        out[key] = (all[key] || []).map((item) => ({ name: item.name, params: cloneParams(item.params) }));
      }
      return out;
    },
    clear() {
      clearStorage();
    },
  };
}

/** 内存模板 store（不落盘）。 */
export function createMemoryPresetStore(): IndicatorPresetStore {
  let raw: string | null = null;
  return createStore(
    () => raw,
    (value) => {
      raw = value;
    },
    () => {
      raw = null;
    }
  );
}

/** `localStorage` 模板 store；`storage` 不存在时退化到内存。 */
export function createLocalStoragePresetStore(
  key: string = DEFAULT_KEY,
  storage?: StorageLike | null
): IndicatorPresetStore {
  const backend = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!backend) return createMemoryPresetStore();
  return createStore(
    () => backend.getItem(key),
    (value) => backend.setItem(key, value),
    () => backend.removeItem(key)
  );
}

/** 把某个指标实例的当前参数存成模板。 */
export function captureIndicatorPreset(
  controller: IndicatorController,
  uidOrId: string,
  name: string,
  store: IndicatorPresetStore
): IndicatorPreset | null {
  const instance = controller.get(uidOrId);
  if (!instance) return null;
  return store.save(instance.id, name, instance.params);
}

/** 把模板套到某个指标实例上。 */
export function applyIndicatorPreset(
  controller: IndicatorController,
  uidOrId: string,
  preset: IndicatorPreset
): boolean {
  return controller.setParams(uidOrId, preset.params);
}
