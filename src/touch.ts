/**
 * 触屏手势识别（与图表解耦）：双指捏合 → `onPinch(factor, info)`，
 * 双指同向移动 → `onPan(dx, dy, info)`。
 *
 * 宿主把回调接到 `zoomTimeAxis / panTimeAxis` 即可；单指拖动仍交给引擎自己的平移。
 */
export interface TouchGestureInfo {
  centerX: number;
  centerY: number;
}

export interface TouchGesturesOptions {
  element: HTMLElement;
  onPinch?: (factor: number, info: TouchGestureInfo) => void;
  onPan?: (dx: number, dy: number, info: TouchGestureInfo) => void;
  /** 只统计 `pointerType === 'touch'`（默认 true；测试可设 false）。 */
  touchOnly?: boolean;
  /** 忽略小于该比例的 pinch 抖动，默认 0.002。 */
  pinchThreshold?: number;
}

export interface TouchGesturesHandle {
  /** 当前按下的指针数（调试 / 测试用）。 */
  active(): number;
  destroy(): void;
}

export function createTouchGestures(options: TouchGesturesOptions): TouchGesturesHandle {
  const element = options.element;
  const touchOnly = options.touchOnly !== false;
  const threshold = options.pinchThreshold === undefined ? 0.002 : options.pinchThreshold;
  const pointers = new Map<number, { x: number; y: number }>();
  let lastDistance: number | null = null;
  let lastCenter: TouchGestureInfo | null = null;

  const two = (): Array<{ x: number; y: number }> | null => {
    if (pointers.size !== 2) return null;
    const list = Array.from(pointers.values());
    return [list[0], list[1]];
  };

  const onPointerDown = (raw: Event) => {
    const event = raw as PointerEvent;
    if (touchOnly && event.pointerType && event.pointerType !== 'touch') return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      // 第二指落下即建立基线：第一次 move 就能给出正确的相对比例 / 位移
      const pair = two();
      if (pair) {
        const [a, b] = pair;
        lastDistance = Math.hypot(b.x - a.x, b.y - a.y);
        lastCenter = { centerX: (a.x + b.x) / 2, centerY: (a.y + b.y) / 2 };
      }
    }
  };

  const onPointerMove = (raw: Event) => {
    const event = raw as PointerEvent;
    const tracked = pointers.get(event.pointerId);
    if (!tracked) return;
    tracked.x = event.clientX;
    tracked.y = event.clientY;
    const pair = two();
    if (!pair) return;
    const [a, b] = pair;
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    const center: TouchGestureInfo = { centerX: (a.x + b.x) / 2, centerY: (a.y + b.y) / 2 };
    if (lastDistance !== null && lastDistance > 0 && distance > 0) {
      const factor = distance / lastDistance;
      if (Math.abs(factor - 1) > threshold && options.onPinch) options.onPinch(factor, center);
    }
    if (lastCenter && options.onPan) {
      const dx = center.centerX - lastCenter.centerX;
      const dy = center.centerY - lastCenter.centerY;
      if (dx !== 0 || dy !== 0) options.onPan(dx, dy, center);
    }
    lastDistance = distance;
    lastCenter = center;
  };

  const onPointerEnd = (raw: Event) => {
    const event = raw as PointerEvent;
    pointers.delete(event.pointerId);
    if (pointers.size < 2) {
      lastDistance = null;
      lastCenter = null;
    }
  };

  element.addEventListener('pointerdown', onPointerDown as EventListener);
  element.addEventListener('pointermove', onPointerMove as EventListener);
  element.addEventListener('pointerup', onPointerEnd as EventListener);
  element.addEventListener('pointercancel', onPointerEnd as EventListener);

  return {
    active: () => pointers.size,
    destroy() {
      element.removeEventListener('pointerdown', onPointerDown as EventListener);
      element.removeEventListener('pointermove', onPointerMove as EventListener);
      element.removeEventListener('pointerup', onPointerEnd as EventListener);
      element.removeEventListener('pointercancel', onPointerEnd as EventListener);
      pointers.clear();
    },
  };
}
