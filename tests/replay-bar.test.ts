import { createReplayBar, createReplayController } from '../src/index';
import type { TradingSeriesOption } from '../src/types';

const source: TradingSeriesOption = {
  id: 'k',
  type: 'candlestick',
  data: [100, 101, 102, 103, 104].map((c, i) => ({ x: `D${i + 1}`, o: c - 0.5, c, l: c - 1, h: c + 1 })),
};

describe('回放条（createReplayBar）', () => {
  let host: HTMLDivElement;
  let bar: ReturnType<typeof createReplayBar> | null = null;
  let controller: ReturnType<typeof createReplayController> | null = null;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    if (bar) bar.destroy();
    bar = null;
    if (controller) controller.destroy();
    controller = null;
    host.remove();
  });

  const btn = (action: string) => host.querySelector(`[data-replay-action="${action}"]`) as HTMLButtonElement;

  it('进度 / 状态 / 播放按钮文案随 controller 更新；单步与播放暂停', () => {
    controller = createReplayController({ source, startIndex: 0, stepMs: 100000 });
    bar = createReplayBar({ controller, container: host });
    const progress = () => host.querySelector('.ice-replay-progress') as HTMLElement;
    expect(host.querySelector('.ice-replay-bar')).toBeTruthy();
    expect(progress().textContent).toBe('1/5 · idle');
    expect(btn('toggle').textContent).toBe('▶');

    btn('forward').click();
    expect(controller.index()).toBe(1);
    expect(progress().textContent).toBe('2/5 · idle');
    btn('forward').click();
    btn('back').click();
    expect(controller.index()).toBe(1);

    btn('toggle').click();
    expect(controller.state()).toBe('playing');
    expect(btn('toggle').textContent).toBe('⏸');
    expect(progress().textContent).toContain('playing');
    btn('toggle').click();
    expect(controller.state()).toBe('paused');
    expect(btn('toggle').textContent).toBe('▶');

    // 外部 seek 后通过 subscribe 自动刷新
    controller.seek(4);
    expect(progress().textContent).toBe('5/5 · finished');
    controller.reset();
    expect(progress().textContent).toBe('1/5 · idle');
  });

  it('速度下拉：改 select → setSpeed；refresh 同步外部速度', () => {
    controller = createReplayController({ source, speed: 1 });
    bar = createReplayBar({ controller, container: host, speeds: [0.5, 1, 2, 10] });
    const select = host.querySelector('.ice-replay-speed') as HTMLSelectElement;
    expect(select.value).toBe('1');
    select.value = '10';
    select.dispatchEvent(new Event('change'));
    expect(controller.speed()).toBe(10);

    controller.setSpeed(2);
    bar.refresh();
    expect(select.value).toBe('2');

    bar.destroy();
    bar = null;
    expect(host.querySelector('.ice-replay-bar')).toBeNull();
  });

  it('空数据源：按钮禁用，进度 0/0', () => {
    controller = createReplayController({ source: { id: 'k', type: 'candlestick', data: [] } });
    bar = createReplayBar({ controller, container: host });
    expect(host.querySelector('.ice-replay-progress')!.textContent).toBe('0/0 · idle');
    expect(btn('forward').disabled).toBe(true);
    expect(btn('toggle').disabled).toBe(true);
  });
});
