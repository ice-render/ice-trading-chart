import {
  buildIndicatorInput,
  createIndicatorController,
  createIndicatorSettingsForm,
  createToolbarIndicatorHost,
  defaultIndicatorParams,
  getIndicator,
  listIndicators,
  registerIndicator,
  sma,
  unregisterIndicator,
} from '../src/indicators';
import type { IndicatorDescriptor, IndicatorParams } from '../src/indicators';
import type { TradingSeriesOption } from '../src/types';

function makeCandles(n = 60): TradingSeriesOption {
  const data = [];
  for (let i = 0; i < n; i++) {
    const base = 100 + Math.sin(i / 4) * 5 + i * 0.2;
    data.push({ x: `D${i + 1}`, o: base - 0.5, c: base + 0.5, l: base - 1, h: base + 1, v: 100 + i });
  }
  return { id: 'k', type: 'candlestick', name: 'K', data };
}

describe('指标注册表与内置指标', () => {
  it('内置五个指标已注册（MA / EMA / BOLL / MACD / RSI）', () => {
    const ids = listIndicators().map((one) => one.id);
    expect(ids).toEqual(expect.arrayContaining(['ma', 'ema', 'boll', 'macd', 'rsi']));
    expect(getIndicator('ma')?.kind).toBe('overlay');
    expect(getIndicator('macd')?.kind).toBe('pane');
  });

  it('registerIndicator 幂等覆盖、unregisterIndicator 移除', () => {
    const descriptor: IndicatorDescriptor = {
      id: 'test-custom',
      title: 'TEST',
      kind: 'overlay',
      params: [{ id: 'n', label: 'N', type: 'number', default: 2, min: 1, integer: true }],
      compute(input, params) {
        return {
          series: [
            { key: 'line', label: 'TEST', data: sma(input.close, Number(params.n) || 2), style: 'line' },
          ],
        };
      },
    };
    registerIndicator(descriptor);
    expect(getIndicator('test-custom')?.title).toBe('TEST');
    expect(unregisterIndicator('test-custom')).toBe(true);
    expect(getIndicator('test-custom')).toBeNull();
    expect(() => registerIndicator({} as IndicatorDescriptor)).toThrow();
  });
});

describe('buildIndicatorInput', () => {
  it('按列读出 OHLCV 与 x，缺 OHLC 的位置沿用上一收盘', () => {
    const candles: TradingSeriesOption = {
      id: 'k',
      type: 'candlestick',
      data: [
        { x: 'A', o: 10, c: 12, l: 9, h: 13, v: 5 },
        { x: 'B', o: 12, c: 11, l: 10, h: 12.5, v: 7 },
        { x: 'C' },
      ],
    };
    const input = buildIndicatorInput(candles);
    expect(input.count).toBe(3);
    expect(input.open).toEqual([10, 12, 11]);
    expect(input.close).toEqual([12, 11, 11]);
    expect(input.high).toEqual([13, 12.5, 11]);
    expect(input.low).toEqual([9, 10, 11]);
    expect(input.volume).toEqual([5, 7, null]);
    expect(input.x).toEqual(['A', 'B', 'C']);
  });

  it('空数据返回空列', () => {
    const input = buildIndicatorInput(undefined);
    expect(input.count).toBe(0);
    expect(input.close).toEqual([]);
  });
});

describe('指标控制器：实例与状态', () => {
  it('add / toggle / remove / isActive / list 的语义', () => {
    const candles = makeCandles();
    const changes: number[] = [];
    const controller = createIndicatorController({
      getCandles: () => candles,
      onChange: (state) => changes.push(state.version),
    });

    expect(controller.list()).toEqual([]);
    const inst = controller.add('ma');
    expect(inst?.uid).toBeTruthy();
    expect(inst?.params).toEqual({ periods: [7, 25, 99] });
    expect(controller.isActive('ma')).toBe(true);
    expect(controller.has('ma')).toBe(true);

    expect(controller.toggle('ma')).toBe(false);
    expect(controller.isActive('ma')).toBe(false);
    expect(controller.toggle('ma')).toBe(true);
    expect(controller.isActive('ma')).toBe(true);

    // 对不存在的指标 toggle：add 一份
    expect(controller.toggle('ema', true)).toBe(true);
    expect(controller.has('ema')).toBe(true);

    expect(controller.remove(inst!.uid)).toBe(true);
    expect(controller.has('ma')).toBe(false);
    expect(controller.remove('nope')).toBe(false);
    expect(controller.add('nope')).toBeNull();
    expect(changes.length).toBeGreaterThan(0);
  });

  it('参数校验：非法值回退旧值，合法值归一化（取整 / 夹取）', () => {
    const candles = makeCandles();
    const controller = createIndicatorController({ getCandles: () => candles });
    const rsi = controller.add('rsi')!;
    expect(rsi.params).toEqual({ period: 14 });

    expect(controller.setParams(rsi.uid, { period: 0 })).toBe(true); // 找到实例即 true，非法值不写入
    expect(controller.isActive('rsi')).toBe(true);
    expect(controller.getParams(rsi.uid)).toEqual({ period: 14 });

    controller.setParams(rsi.uid, { period: 21.9 });
    expect(controller.getParams(rsi.uid)).toEqual({ period: 21 });
    expect(controller.getParams('rsi')).toEqual({ period: 21 });

    const ma = controller.add('ma')!;
    controller.setParams(ma.uid, { periods: '5, 10,abc,-2' });
    expect(controller.getParams(ma.uid)).toEqual({ periods: [5, 10] });
    controller.setParams(ma.uid, { periods: [] as never });
    expect(controller.getParams(ma.uid)).toEqual({ periods: [5, 10] });
  });

  it('resolveIndicatorParams 与 defaultIndicatorParams', () => {
    const descriptor = getIndicator('macd')!;
    expect(defaultIndicatorParams(descriptor)).toEqual({ fast: 12, slow: 26, signal: 9 });
    expect(defaultIndicatorParams(descriptor).signal).toBe(9);
    const resolved = { ...defaultIndicatorParams(descriptor), ...{ fast: 6 } };
    expect(resolved.fast).toBe(6);
  });

  it('subscribe 返回取消函数；destroy 清空实例', () => {
    const controller = createIndicatorController({ getCandles: () => makeCandles() });
    const seen: string[] = [];
    const off = controller.subscribe((state) => seen.push(state.instances.map((one) => one.id).join(',')));
    controller.add('ma');
    off();
    controller.add('ema');
    expect(seen).toEqual(['ma']);
    controller.destroy();
    expect(controller.list()).toEqual([]);
  });
});

describe('指标控制器：系列装配', () => {
  const candles = makeCandles(60);

  it('主图叠加：MA 多周期各成一条 line，id 唯一、带 x、与 K 线对齐', () => {
    const controller = createIndicatorController({ getCandles: () => candles });
    const inst = controller.add('ma', { params: { periods: [5, 10] } })!;
    const series = controller.overlaySeries();
    expect(series).toHaveLength(2);
    expect(series[0].id).toBe(`k__${inst.uid}__ma5`);
    expect(series[1].id).toBe(`k__${inst.uid}__ma10`);
    expect(series[0].type).toBe('line');
    expect(series[0].yAxisIndex).toBe(0);
    const data = series[0].data as Array<{ x: string; y: number | null }>;
    expect(data).toHaveLength(60);
    expect(data[0].x).toBe('D1');
    expect(data[3].y).toBeNull();
    expect(data[4].y).toBeCloseTo(sma(buildIndicatorInput(candles).close, 5)[4] as number, 10);
  });

  it('主图叠加：BOLL 三条线、EMA 虚线；隐藏后不产出系列', () => {
    const controller = createIndicatorController({ getCandles: () => candles });
    controller.add('boll');
    controller.add('ema', { params: { periods: [3, 5] } });
    const series = controller.overlaySeries();
    expect(series).toHaveLength(5);
    const names = series.map((one) => one.name);
    expect(names).toEqual(expect.arrayContaining(['BOLL(20)', 'BOLL(20)+', 'BOLL(20)-', 'EMA(3)', 'EMA(5)']));
    const ema3 = series.find((one) => one.name === 'EMA(3)')!;
    expect(ema3.lineDash).toEqual([4, 3]);
    controller.setVisible('ema', false);
    expect(controller.overlaySeries()).toHaveLength(3);
  });

  it('副图：MACD 柱按正负着色、三条系列、轴域对称', () => {
    const controller = createIndicatorController({
      getCandles: () => candles,
      upColor: '#0ecb81',
      downColor: '#f6465d',
    });
    const inst = controller.add('macd')!;
    const series = controller.paneSeries('indicator');
    expect(series).toHaveLength(3);
    expect(series.map((one) => one.name)).toEqual(['MACD', 'DIF', 'DEA']);
    expect(series[0].type).toBe('bar');
    const rows = series[0].data as Array<{ x: string; y: number | null; color: string }>;
    for (const row of rows) {
      if (row.y === null) continue;
      expect(row.color).toBe(row.y >= 0 ? '#0ecb81' : '#f6465d');
    }
    const axis = controller.paneAxis('indicator')!;
    expect(axis.min!).toBeLessThan(0);
    expect(axis.max!).toBeGreaterThan(0);
    expect(axis.min!).toBeCloseTo(-(axis.max as number), 8);
    expect(controller.paneBuild('indicator').axis).toEqual(axis);
    expect(controller.paneBuild('volume').series).toEqual([]);
    expect(controller.resultOf(inst.uid)?.series).toHaveLength(3);
  });

  it('副图：RSI 固定 0~100 + 70/50/30 参考线', () => {
    const controller = createIndicatorController({ getCandles: () => candles });
    controller.add('rsi');
    expect(controller.paneAxis('indicator')).toEqual({ min: 0, max: 100 });
    const annotation = controller.paneAnnotation('indicator')!;
    expect(annotation.lines.map((one) => one.value)).toEqual([70, 50, 30]);
    expect(controller.paneSeries('indicator')[0].name).toBe('RSI(14)');
  });

  it('副图轴域优先用可见窗口（不把量程按全量压扁）', () => {
    const flat = makeCandles(120);
    // 前半段大幅波动、后半段几乎不动
    for (let i = 0; i < 60; i++) {
      flat.data[i] = { x: `A${i}`, o: 100, c: 100 + (i % 2 ? 30 : -30), l: 60, h: 140 };
    }
    const visible: TradingSeriesOption = { ...flat, data: flat.data.slice(60) };
    const controller = createIndicatorController({
      getCandles: () => flat,
      getVisibleCandles: () => visible,
    });
    controller.add('macd');
    const visibleAxis = controller.paneAxis('indicator')!;
    const fullAxis = createIndicatorController({ getCandles: () => flat });
    fullAxis.add('macd');
    const full = fullAxis.paneAxis('indicator')!;
    expect(visibleAxis.max!).toBeLessThan(full.max as number);
  });

  it('多个副图指标并存时系列拼接、轴域合并', () => {
    const controller = createIndicatorController({ getCandles: () => candles });
    controller.add('macd');
    controller.add('rsi');
    expect(controller.paneSeries('indicator')).toHaveLength(4);
    const axis = controller.paneAxis('indicator')!;
    expect(axis.min!).toBeLessThan(0);
    expect(axis.max).toBe(100); // RSI 的固定上限盖过 MACD 的小量程
  });
});

describe('指标参数表单', () => {
  it('按描述符生成字段，change 时回调归一化后的参数', () => {
    const descriptor = getIndicator('macd')!;
    const calls: IndicatorParams[] = [];
    const form = createIndicatorSettingsForm(descriptor, undefined, (params) => calls.push(params));
    expect(form.querySelectorAll('[data-param]')).toHaveLength(3);

    const fast = form.querySelector('[data-param="fast"] input') as HTMLInputElement;
    fast.value = '6';
    fast.dispatchEvent(new Event('change'));
    expect(calls[calls.length - 1].fast).toBe(6);
    expect(calls[calls.length - 1].slow).toBe(26);

    fast.value = '-3';
    fast.dispatchEvent(new Event('change'));
    // 非法被拒 → 归一化回旧值 6
    expect(fast.value).toBe('6');
    expect(calls[calls.length - 1].fast).toBe(6);
  });

  it('多周期字段用逗号分隔；开关 / 下拉也走同一回调', () => {
    const descriptor: IndicatorDescriptor = {
      id: 'test-form',
      title: 'T',
      kind: 'overlay',
      params: [
        { id: 'periods', label: '周期', type: 'numbers', default: [5, 10] },
        { id: 'mode', label: '模式', type: 'select', default: 'a', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
        { id: 'flag', label: '开关', type: 'boolean', default: false },
      ],
      compute: () => ({ series: [] }),
    };
    const calls: IndicatorParams[] = [];
    const form = createIndicatorSettingsForm(descriptor, undefined, (params) => calls.push(params));
    const periods = form.querySelector('[data-param="periods"] input') as HTMLInputElement;
    periods.value = '8, 21';
    periods.dispatchEvent(new Event('change'));
    expect(calls[calls.length - 1].periods).toEqual([8, 21]);

    const mode = form.querySelector('[data-param="mode"] select') as HTMLSelectElement;
    mode.value = 'b';
    mode.dispatchEvent(new Event('change'));
    expect(calls[calls.length - 1].mode).toBe('b');

    const flag = form.querySelector('[data-param="flag"] input') as HTMLInputElement;
    flag.checked = true;
    flag.dispatchEvent(new Event('change'));
    expect(calls[calls.length - 1].flag).toBe(true);
  });
});

describe('工具条适配器', () => {
  it('默认只列主图叠加指标，勾选状态跟 controller 走', () => {
    const controller = createIndicatorController({ getCandles: () => makeCandles() });
    const host = createToolbarIndicatorHost(controller);
    const initial = host.indicators!();
    expect(initial.map((one) => one.id)).toEqual(expect.arrayContaining(['ma', 'ema', 'boll']));
    expect(initial.some((one) => one.id === 'macd')).toBe(false);
    expect(initial.find((one) => one.id === 'ma')?.on).toBe(false);

    host.onToggleIndicator!('ma', true);
    expect(controller.isActive('ma')).toBe(true);
    expect(host.indicators!().find((one) => one.id === 'ma')?.on).toBe(true);

    host.onToggleIndicator!('ma', false);
    expect(controller.isActive('ma')).toBe(false);
  });

  it('overlaysOnly=false 时副图指标也列出', () => {
    const controller = createIndicatorController({ getCandles: () => makeCandles() });
    const host = createToolbarIndicatorHost(controller, { overlaysOnly: false });
    expect(host.indicators!().map((one) => one.id)).toEqual(expect.arrayContaining(['macd', 'rsi']));
  });
});
