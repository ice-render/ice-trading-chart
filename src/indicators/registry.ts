import type { IndicatorDescriptor } from './types';

/**
 * 指标注册表。
 *
 * 注册顺序就是工具条 / 选择器里的默认顺序；同 id 再注册会覆盖（便于应用覆写内置实现）。
 */
const registry = new Map<string, IndicatorDescriptor>();

export function registerIndicator(descriptor: IndicatorDescriptor): void {
  if (!descriptor || !descriptor.id || typeof descriptor.compute !== 'function') {
    throw new Error('[ice-trading-chart] registerIndicator：需要一个带 id 与 compute 的指标描述符');
  }
  registry.set(descriptor.id, descriptor);
}

export function unregisterIndicator(id: string): boolean {
  return registry.delete(id);
}

export function getIndicator(id: string): IndicatorDescriptor | null {
  return registry.get(id) || null;
}

export function hasIndicator(id: string): boolean {
  return registry.has(id);
}

export function listIndicators(): IndicatorDescriptor[] {
  return Array.from(registry.values());
}
