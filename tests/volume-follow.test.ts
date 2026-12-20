import type { ICEChart } from '@damoqiongqiu/ice-chart';
import { createTradingChart } from '../src/index';
import type { TradingChartOption } from '../src/types';

/**
 * 自动量柱跟随 K 线的 `appendData`：
 * 追加一根 K 时同一批里追加 `k__volume`，两边的点数 / 类目始终对齐
 * （否则 `xFrom` 失效 → 类目域退回 O(N) 合并，量柱也停在初始快照上）。
 */
const bars = (count: number, from = 0): any[] =>
  Array.from({ length: count }, (_, k) => {
    const i = from + k;
    const base = 100 + (i % 5);
    return { x: `D${i}`, o: base, c: base + 1, l: base - 1, h: base + 2, v: 100 + i };
  });

const option = (data: any[]): TradingChartOption =>
  ({
    legend: { show: false },
    animation: { enabled: false },
    xAxis: { type: 'category' },
    yAxis: { position: 'right' },
    series: [{ id: 'k', type: 'candlestick', name: 'K 线', data }],
  }) as any;

describe('自动量柱跟随 appendData', () => {
  let canvas: HTMLCanvasElement;
  let chart: ICEChart | null = null;

  beforeEach(() => {
    canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 400;
    document.body.appendChild(canvas);
  });

  afterEach(() => {
    if (chart) chart.destroy();
    chart = null;
    if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
  });

  const mount = async (o: TradingChartOption, extras: any = {}): Promise<ICEChart> => {
    chart = createTradingChart(canvas, o, extras);
    await chart.render();
    return chart;
  };

  const seriesOf = (c: ICEChart, id: string): any => c.norm.series.find((s) => s.id === id);

  it('追加 K 时同步追加量柱（同 x、同量、涨跌配色），点数始终对齐', async () => {
    const data = bars(20);
    const c = await mount(option(data));
    const before = c.getOption().series.map((s: any) => s.id);
    expect(before).toContain('k__volume');

    c.appendData('k', [{ x: 'D20', o: 101, c: 103, l: 100, h: 104, v: 777 }]);
    await c.render();

    const k = seriesOf(c, 'k');
    const vol = seriesOf(c, 'k__volume');
    expect(k.pointCount).toBe(21);
    expect(vol.pointCount).toBe(21);
    expect(vol.pointAt(20).xValue).toBe('D20');
    expect(vol.pointAt(20).y).toBe(777);
    // 收 >= 开 → 涨色（默认红涨）
    expect((vol.pointAt(20).raw as any).color).toBe('#EF4444');
    // 类目域只有一份 D0..D20，没有重复
    expect(c.norm.xAxis.domain.length).toBe(21);
    expect(c.norm.xAxis.domain[20]).toBe('D20');
  });

  it('带 maxPoints 时两边一起转成等容量原始环，滚动后仍对齐', async () => {
    const data = bars(10);
    const c = await mount(option(data));
    c.appendData('k', [{ x: 'D10', o: 100, c: 99, l: 98, h: 101, v: 500 }], { maxPoints: 8 });
    c.appendData('k', [{ x: 'D11', o: 99, c: 99, l: 97, h: 100, v: 600 }], { maxPoints: 8 });
    c.appendData('k', [{ x: 'D12', o: 102, c: 99, l: 98, h: 103, v: 700 }], { maxPoints: 8 });
    await c.render();

    const k = seriesOf(c, 'k');
    const vol = seriesOf(c, 'k__volume');
    expect(k.raw.capacity).toBe(8);
    expect(vol.raw.capacity).toBe(8);
    expect(k.pointCount).toBe(8);
    expect(vol.pointCount).toBe(8);
    // 窗口滑动后逻辑顺序是 D5..D12
    expect(k.pointAt(0).xValue).toBe('D5');
    expect(k.pointAt(7).xValue).toBe('D12');
    expect(vol.pointAt(7).xValue).toBe('D12');
    expect(vol.pointAt(7).y).toBe(700);
    // 跌色（收 < 开）
    expect((vol.pointAt(7).raw as any).color).toBe('#10B981');
    expect(c.norm.xAxis.domain.length).toBe(8);
  });

  it('按数字下标追加 K 也跟随', async () => {
    const c = await mount(option(bars(6)));
    c.appendData(0, [{ x: 'D6', o: 100, c: 101, l: 99, h: 102, v: 321 }]);
    await c.render();
    expect(seriesOf(c, 'k').pointCount).toBe(7);
    expect(seriesOf(c, 'k__volume').pointCount).toBe(7);
    expect(seriesOf(c, 'k__volume').pointAt(6).y).toBe(321);
  });

  it('autoVolume: false 时不生成量柱，也不跟随', async () => {
    const c = await mount(option(bars(6)), { autoVolume: false });
    expect(c.norm.series.some((s) => s.id === 'k__volume')).toBe(false);
    c.appendData('k', [{ x: 'D6', o: 100, c: 101, l: 99, h: 102, v: 321 }]);
    await c.render();
    expect(seriesOf(c, 'k').pointCount).toBe(7);
    expect(seriesOf(c, 'k__volume')).toBeUndefined();
  });

  it('直接给量柱自己 appendData 不会重复追加 K', async () => {
    const c = await mount(option(bars(6)));
    c.appendData('k__volume', [{ x: 'D6', value: 111 }]);
    await c.render();
    expect(seriesOf(c, 'k').pointCount).toBe(6);
    expect(seriesOf(c, 'k__volume').pointCount).toBe(7);
  });

  it('旧写法兼容：同一 tick 先推 K 再手动推同 x 量柱，不会把量柱推成两倍', async () => {
    const data = bars(6);
    const c = await mount(option(data));
    c.batch(() => {
      c.appendData('k', [{ x: 'D6', o: 100, c: 101, l: 99, h: 102, v: 321 }]);
      c.appendData('k__volume', [{ x: 'D6', value: 321, color: '#848e9c' }]);
    });
    await c.render();
    expect(seriesOf(c, 'k').pointCount).toBe(7);
    expect(seriesOf(c, 'k__volume').pointCount).toBe(7);
    expect(seriesOf(c, 'k__volume').pointAt(6).y).toBe(321);
  });
});
