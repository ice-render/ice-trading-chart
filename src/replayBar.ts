import type { ReplayController } from './replay';

/**
 * 回放条 UI 组件：播放 / 暂停、单步后退 / 前进、速度下拉、进度与状态。
 *
 * 所有操作都转发给 `ReplayController`；状态显示从 controller 读，不自己存真相。
 */
export interface ReplayBarOptions {
  controller: ReplayController;
  container?: HTMLElement;
  /** 速度下拉候选，默认 `[0.5, 1, 2, 5, 10, 50]`。 */
  speeds?: number[];
  className?: string;
}

export interface ReplayBarHandle {
  readonly element: HTMLElement;
  /** 外部 seek / step 后手动刷新一次（controller 的状态变化也会自动刷新）。 */
  refresh(): void;
  destroy(): void;
}

const DEFAULT_SPEEDS = [0.5, 1, 2, 5, 10, 50];

export function createReplayBar(options: ReplayBarOptions): ReplayBarHandle {
  const controller = options.controller;
  const speeds = options.speeds && options.speeds.length ? options.speeds.slice() : DEFAULT_SPEEDS.slice();
  const root = document.createElement('div');
  root.className = options.className || 'ice-replay-bar';
  root.style.display = 'inline-flex';
  root.style.alignItems = 'center';
  root.style.gap = '4px';
  root.style.font = '11px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

  const button = (label: string, title: string, dataAction: string): HTMLButtonElement => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'ice-replay-btn';
    el.dataset.replayAction = dataAction;
    el.title = title;
    el.setAttribute('aria-label', title);
    el.textContent = label;
    return el;
  };

  const back = button('⏮', '后退一根', 'back');
  const toggle = button('▶', '播放 / 暂停', 'toggle');
  const forward = button('⏭', '前进一根', 'forward');
  const speed = document.createElement('select');
  speed.className = 'ice-replay-speed';
  speed.setAttribute('aria-label', '播放速度');
  for (const value of speeds) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = `${value}x`;
    speed.appendChild(option);
  }
  const progress = document.createElement('span');
  progress.className = 'ice-replay-progress';

  root.append(back, toggle, forward, speed, progress);

  const paint = () => {
    const total = controller.total();
    const index = controller.index();
    const state = controller.state();
    progress.textContent = `${total ? index + 1 : 0}/${total} · ${state}`;
    progress.dataset.state = state;
    toggle.textContent = state === 'playing' ? '⏸' : '▶';
    toggle.dataset.state = state;
    speed.value = String(speeds.reduce((best, value) => (Math.abs(value - controller.speed()) < Math.abs(best - controller.speed()) ? value : best), speeds[0]));
    const disabled = total <= 0;
    back.disabled = disabled;
    toggle.disabled = disabled;
    forward.disabled = disabled;
  };

  const onClick = (event: Event) => {
    const target = event.target as HTMLElement | null;
    const trigger = target && target.closest ? (target.closest('[data-replay-action]') as HTMLElement | null) : null;
    if (!trigger) return;
    const action = trigger.getAttribute('data-replay-action');
    if (action === 'back') controller.step(-1);
    else if (action === 'forward') controller.step(1);
    else if (action === 'toggle') controller.toggle();
    paint();
  };
  const onSpeed = () => {
    controller.setSpeed(Number(speed.value));
    paint();
  };
  root.addEventListener('click', onClick);
  speed.addEventListener('change', onSpeed);

  const unsubscribe = controller.subscribe(() => paint());
  paint();
  if (options.container) options.container.appendChild(root);

  return {
    element: root,
    refresh: paint,
    destroy() {
      unsubscribe();
      root.removeEventListener('click', onClick);
      speed.removeEventListener('change', onSpeed);
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };
}
