import type { ICEChart } from '@damoqiongqiu/ice-chart';
import { panTimeAxis, zoomTimeAxis, zoomValueAxis } from '../axisView';

/**
 * 图表键盘手势：`←` / `→` 平移时间轴、`↑` / `↓` 缩放数值轴、`+` / `-` 缩放时间轴、`Home` 回到最新。
 *
 * 与鼠标手势共用 `axisView` 那一套夹取；`Home` 的语义（回到最新 / 恢复跟盘）属于应用，
 * 用 `onHome` 回调交还。
 */
export interface ChartKeyboardOptions {
  /** 当前主图（每次按键时取，图表重建后不失效）。 */
  chart: () => ICEChart | null;
  /** 一次方向键平移多少根；默认取可见根数的 10%（至少 1）。 */
  stepBars?: number | (() => number);
  /** 缩放倍率，默认 1.2（与引擎滚轮一致）。 */
  zoomFactor?: number;
  /** `Home` 回调。 */
  onHome?: () => void;
  /** 监听目标，默认 `document`。 */
  target?: EventTarget;
  /** 返回 false 时忽略按键（例如输入框聚焦由默认规则处理，这里只给额外开关）。 */
  enabled?: () => boolean;
  /** 忽略来自输入控件的按键（默认 true）。 */
  ignoreInputs?: boolean;
}

export interface ChartKeyboard {
  destroy(): void;
}

const ZOOM_FACTOR = 1.2;

export function createChartKeyboard(options: ChartKeyboardOptions): ChartKeyboard {
  const target = options.target || document;
  const zoomFactor = options.zoomFactor === undefined ? ZOOM_FACTOR : options.zoomFactor;
  const ignoreInputs = options.ignoreInputs !== false;

  const onKeyDown = (raw: Event) => {
    const event = raw as KeyboardEvent;
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (options.enabled && !options.enabled()) return;
    if (ignoreInputs) {
      const tag = event.target && (event.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (event.target as HTMLElement)?.isContentEditable) return;
    }
    const chart = options.chart();
    if (!chart) return;
    const key = event.key;
    let handled = false;
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      let step: number;
      if (typeof options.stepBars === 'function') step = options.stepBars();
      else if (typeof options.stepBars === 'number') step = options.stepBars;
      else {
        const domain = chart.getDomain && chart.getDomain('x');
        const count = domain ? domain.length : 0;
        step = Math.max(1, Math.round(count * 0.1));
      }
      step = Math.max(1, Math.abs(step));
      handled = panTimeAxis(chart, { bars: key === 'ArrowRight' ? step : -step });
    } else if (key === 'ArrowUp' || key === 'ArrowDown') {
      handled = zoomValueAxis(chart, { factor: key === 'ArrowUp' ? zoomFactor : 1 / zoomFactor });
    } else if (key === '+' || key === '=') {
      handled = zoomTimeAxis(chart, { factor: zoomFactor });
    } else if (key === '-' || key === '_') {
      handled = zoomTimeAxis(chart, { factor: 1 / zoomFactor });
    } else if (key === 'Home') {
      if (options.onHome) options.onHome();
      handled = true;
    }
    if (handled) event.preventDefault();
  };

  target.addEventListener('keydown', onKeyDown as EventListener);
  return {
    destroy() {
      target.removeEventListener('keydown', onKeyDown as EventListener);
    },
  };
}
