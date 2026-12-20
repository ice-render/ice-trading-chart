import type { ToolbarHost, ToolbarIndicator } from '../toolbar';
import type { IndicatorController } from './controller';
import { listIndicators } from './registry';
import './builtin';

export interface ToolbarIndicatorHostOptions {
  /**
   * 面板里列哪些指标：默认只列主图叠加（叠加指标显示在工具条「指标」面板里），
   * 副图指标由应用自己的副图入口管理。
   */
  overlaysOnly?: boolean;
  /** 展示名（默认用描述符的 title）。 */
  label?: (id: string) => string;
}

/**
 * 工具条 ↔ 指标控制器的适配器：把 `host.indicators` / `host.onToggleIndicator` 接上。
 *
 * 工具条仍然不存状态 —— 勾选状态每次都从 controller 读，外部改了 controller 之后
 * 调 `toolbar.update()` 就能跟上。
 */
export function createToolbarIndicatorHost(
  controller: IndicatorController,
  options: ToolbarIndicatorHostOptions = {}
): Pick<ToolbarHost, 'indicators' | 'onToggleIndicator'> {
  const overlaysOnly = options.overlaysOnly !== false;
  return {
    indicators(): ToolbarIndicator[] {
      return listIndicators()
        .filter((descriptor) => !overlaysOnly || descriptor.kind === 'overlay')
        .map((descriptor) => ({
          id: descriptor.id,
          label: options.label ? options.label(descriptor.id) : descriptor.title,
          on: controller.isActive(descriptor.id),
        }));
    },
    onToggleIndicator(id: string, next: boolean) {
      controller.toggle(id, next);
    },
  };
}
