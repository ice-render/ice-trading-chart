import {
  changePctAlert,
  createAlertEngine,
  createBrowserNotificationNotifier,
  createReplayController,
  createWebhookNotifier,
  indicatorAlert,
  priceCross,
  rangeAlert,
} from '../src/index';
import type { ReplayScheduler } from '../src/index';
import type { TradingSeriesOption } from '../src/types';

function candlesFrom(closes: number[], withTime = false): TradingSeriesOption {
  const start = Date.UTC(2026, 11, 20, 0, 0, 0);
  return {
    id: 'k',
    type: 'candlestick',
    data: closes.map((close, i) => ({
      x: `D${i + 1}`,
      o: close - 0.5,
      c: close,
      l: close - 1,
      h: close + 1,
      v: 100 + i,
      ...(withTime ? { at: start + i * 60_000 } : {}),
    })),
  };
}

describe('预警引擎（alerts）', () => {
  it('price-cross：上穿 / 下穿 / 双向；同一根只触发一次', () => {
    const engine = createAlertEngine();
    const up = engine.add({ name: '上穿100', conditions: [priceCross(100, 'up')] })!;
    expect(up.id).toBeTruthy();
    expect(engine.check(candlesFrom([97, 99]))).toEqual([]);
    const first = engine.check(candlesFrom([97, 99, 101]));
    expect(first).toHaveLength(1);
    expect(first[0].alertId).toBe(up.id);
    expect(first[0].price).toBe(101);
    expect(first[0].message).toContain('上穿');
    // 同一根再查一次：不重复
    expect(engine.check(candlesFrom([97, 99, 101]))).toEqual([]);
    // 继续涨：没有穿越事件
    expect(engine.check(candlesFrom([97, 99, 101, 103]))).toEqual([]);
    expect(engine.log()).toHaveLength(1);

    const down = engine.add({ name: '下穿', conditions: [priceCross(100, 'down')] })!;
    const hit = engine.check(candlesFrom([103, 99]));
    expect(hit.map((one) => one.alertId)).toEqual([down.id]);

    const both = engine.add({ name: '双向', conditions: [priceCross(100, 'both')] })!;
    expect(engine.check(candlesFrom([99, 101])).map((one) => one.alertId)).toContain(both.id);
    expect(engine.check(candlesFrom([99, 101, 99])).map((one) => one.alertId)).toContain(both.id);
    engine.destroy();
  });

  it('区间进入 / 离开 与 涨跌幅（窗口 / 方向）', () => {
    const engine = createAlertEngine();
    const enter = engine.add({ conditions: [rangeAlert(100, 110, 'enter')] })!;
    expect(engine.check(candlesFrom([95, 99, 105])).map((one) => one.alertId)).toEqual([enter.id]);
    const exit = engine.add({ conditions: [rangeAlert(100, 110, 'exit')] })!;
    expect(engine.check(candlesFrom([105, 112])).map((one) => one.alertId)).toEqual([exit.id]);

    const pump = engine.add({ conditions: [changePctAlert(5, { window: 1, direction: 'up' })] })!;
    expect(engine.check(candlesFrom([100, 104])).map((one) => one.alertId)).toEqual([]);
    expect(engine.check(candlesFrom([100, 106])).map((one) => one.alertId)).toEqual([pump.id]);
    const dump = engine.add({ conditions: [changePctAlert(5, { window: 2, direction: 'down' })] })!;
    expect(engine.check(candlesFrom([100, 98, 94])).map((one) => one.alertId)).toEqual([dump.id]);
    engine.destroy();
  });

  it('指标条件：MA 上穿 / RSI 低于阈值；自定义谓词', () => {
    const engine = createAlertEngine();
    const maUp = engine.add({ conditions: [indicatorAlert('ma', 'cross-up', 101, { key: 'ma3', params: { periods: [3] } })] })!;
    // closes: 100,100,100 → ma=100；再来 110 → ma=(100+100+110)/3=103.33 > 101
    expect(engine.check(candlesFrom([100, 100, 100, 110])).map((one) => one.alertId)).toEqual([maUp.id]);

    const rsiLow = engine.add({ conditions: [indicatorAlert('rsi', 'below', 30, { params: { period: 2 } })] })!;
    const down = engine.check(candlesFrom([100, 99, 98, 97]));
    expect(down.some((one) => one.alertId === rsiLow.id)).toBe(true);

    const custom = engine.add({ conditions: [{ type: 'custom', label: '收盘是整数', predicate: (bar) => bar.close % 1 === 0 }] })!;
    expect(engine.check(candlesFrom([100.5, 101.2])).some((one) => one.alertId === custom.id)).toBe(false);
    expect(engine.check(candlesFrom([100.5, 101])).some((one) => one.alertId === custom.id)).toBe(true);
    engine.destroy();
  });

  it('组合条件：AND / OR、上限 5 条、开关 / 删除 / 清空', () => {
    const engine = createAlertEngine();
    expect(engine.add({ conditions: [] })).toBeNull();
    expect(engine.add({ conditions: Array.from({ length: 6 }, () => priceCross(100)) })).toBeNull();
    const andAlert = engine.add({ logic: 'and', conditions: [priceCross(100, 'up'), changePctAlert(1, { window: 1, direction: 'up' })] })!;
    expect(engine.check(candlesFrom([99, 100.5])).some((one) => one.alertId === andAlert.id)).toBe(true);
    const orAlert = engine.add({ logic: 'or', conditions: [priceCross(200, 'up'), changePctAlert(5, { window: 1 })] })!;
    expect(engine.check(candlesFrom([100, 106])).some((one) => one.alertId === orAlert.id)).toBe(true);

    expect(engine.enable(andAlert.id, false)).toBe(true);
    expect(engine.check(candlesFrom([99, 101, 106])).some((one) => one.alertId === andAlert.id)).toBe(false);
    expect(engine.enable(andAlert.id, true)).toBe(true);
    expect(engine.enable('nope', true)).toBe(false);
    expect(engine.list()).toHaveLength(2);
    expect(engine.get(orAlert.id)?.logic).toBe('or');
    expect(engine.remove(orAlert.id)).toBe(true);
    expect(engine.remove(orAlert.id)).toBe(false);
    engine.clearLog();
    expect(engine.log()).toEqual([]);
    engine.clear();
    expect(engine.list()).toEqual([]);
    engine.destroy();
  });

  it('触发回调、通知适配器、Webhook 适配器', async () => {
    const seen: string[] = [];
    const posts: string[] = [];
    const engine = createAlertEngine({
      notifiers: [
        createBrowserNotificationNotifier('预警'),
        createWebhookNotifier('https://example.test/hook', (url, init) => {
          posts.push(`${url}|${init?.method}|${init?.body}`);
          return Promise.resolve('ok');
        }),
      ],
    });
    const off = engine.onTrigger((entry) => seen.push(`${entry.name}:${entry.price}`));
    engine.add({ name: '突破', conditions: [priceCross(100, 'up')] });
    engine.check(candlesFrom([99, 101]), 123456);
    expect(seen).toEqual(['突破:101']);
    expect(engine.log()[0].at).toBe(123456);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain('https://example.test/hook|POST');
    expect(posts[0]).toContain('"type":"alert"');
    off();
    engine.check(candlesFrom([99, 101]));
    expect(seen).toHaveLength(1);
    engine.destroy();
  });
});

describe('回放控制器（replay）', () => {
  const source = candlesFrom([100, 101, 102, 103, 104], true);

  function fakeScheduler() {
    const tasks = new Map<number, { fn: () => void; ms: number }>();
    let seq = 0;
    const scheduler: ReplayScheduler = {
      set(fn, ms) {
        const id = ++seq;
        tasks.set(id, { fn, ms });
        return id;
      },
      clear(id) {
        tasks.delete(id as number);
      },
    };
    return {
      scheduler,
      tasks,
      runNext() {
        const first = tasks.entries().next().value as [number, { fn: () => void; ms: number }] | undefined;
        if (!first) return false;
        tasks.delete(first[0]);
        first[1].fn();
        return true;
      },
      nextMs() {
        const first = tasks.entries().next().value as [number, { ms: number }] | undefined;
        return first ? first[1].ms : null;
      },
    };
  }

  it('初始切片 / step / seek（下标 / 类目 key / Date）', () => {
    const replay = createReplayController({ source, startIndex: 0 });
    expect(replay.total()).toBe(5);
    expect(replay.index()).toBe(0);
    expect(replay.state()).toBe('idle');
    expect((replay.slice().data as any[]).map((b) => b.x)).toEqual(['D1']);

    expect(replay.step()).toBe(true);
    expect(replay.index()).toBe(1);
    expect((replay.slice().data as any[]).length).toBe(2);
    expect(replay.step(-1)).toBe(true);
    expect(replay.index()).toBe(0);

    expect(replay.seek(3)).toBe(true);
    expect(replay.index()).toBe(3);
    expect((replay.slice().data as any[]).length).toBe(4);
    expect(replay.seek('D2')).toBe(true);
    expect(replay.index()).toBe(1);
    const targetTime = new Date(Date.UTC(2026, 11, 20, 0, 3, 0));
    expect(replay.seek(targetTime)).toBe(true);
    expect(replay.index()).toBe(3);
    expect(replay.seek(99)).toBe(true);
    expect(replay.index()).toBe(4);
    expect(replay.state()).toBe('finished');
    expect(replay.seek('不存在')).toBe(false);
    replay.destroy();
  });

  it('play / pause / 速度 / 播完自动结束；计时器可注入', () => {
    const clock = fakeScheduler();
    const bars: number[] = [];
    const states: string[] = [];
    const replay = createReplayController({
      source,
      startIndex: 0,
      speed: 1,
      stepMs: 1000,
      scheduler: clock.scheduler,
      onBar: (_slice, index) => bars.push(index),
      onStateChange: (event) => states.push(event.state),
    });
    expect(replay.play()).toBe(true);
    expect(replay.state()).toBe('playing');
    expect(clock.nextMs()).toBe(1000);
    clock.runNext(); // index 1
    expect(replay.index()).toBe(1);
    expect(clock.nextMs()).toBe(1000);
    expect(replay.setSpeed(2)).toBe(2);
    expect(clock.nextMs()).toBe(500);
    clock.runNext(); // index 2
    clock.runNext(); // index 3
    clock.runNext(); // index 4 → finished
    expect(replay.index()).toBe(4);
    expect(replay.state()).toBe('finished');
    expect(clock.tasks.size).toBe(0);
    expect(bars).toEqual([0, 1, 2, 3, 4]);
    expect(states).toContain('finished');

    // 播完再 play 从头开始；pause 停止计时器
    replay.play();
    expect(replay.index()).toBe(0);
    expect(replay.pause()).toBe(true);
    expect(replay.state()).toBe('paused');
    expect(clock.tasks.size).toBe(0);
    expect(replay.pause()).toBe(false);

    // 速度夹取
    expect(replay.setSpeed(0.01)).toBe(0.5);
    expect(replay.setSpeed(999)).toBe(50);
    expect(replay.setSpeed('abc' as never)).toBe(1);
    replay.toggle();
    expect(replay.state()).toBe('playing');
    replay.toggle();
    expect(replay.state()).toBe('paused');

    replay.reset();
    expect(replay.index()).toBe(0);
    expect(replay.state()).toBe('idle');
    replay.destroy();
    expect(clock.tasks.size).toBe(0);
  });

  it('下标变化时通知订阅者；step 到末尾进入 finished', () => {
    const events: number[] = [];
    const replay = createReplayController({ source, startIndex: 2 });
    const off = replay.subscribe((event) => events.push(event.index));
    expect(replay.slice().data).toHaveLength(3);
    replay.step();
    expect(replay.index()).toBe(3);
    replay.step(5);
    expect(replay.index()).toBe(4);
    expect(replay.state()).toBe('finished');
    expect(replay.step()).toBe(false);
    expect(events).toEqual([3, 4]);
    off();
    replay.step(-2);
    expect(events).toEqual([3, 4]);
    replay.destroy();
  });
});
