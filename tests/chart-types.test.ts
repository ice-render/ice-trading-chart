import type { ICEChart } from '@damoqiongqiu/ice-chart';
import {
  createTradingChart,
  expandTradingSeries,
  getChartType,
  heikinAshiData,
  listChartTypes,
  registerChartType,
  toTradingOption,
} from '../src/index';
import { computePriceRange } from '../src/index';
import type { TradingChartOption, TradingSeriesOption } from '../src/types';

const CANDLES = [
  { x: 'D1', o: 10, c: 12, l: 9, h: 13, v: 100 },
  { x: 'D2', o: 11, c: 13, l: 10, h: 15, v: 120 },
  { x: 'D3', o: 13, c: 12, l: 11, h: 14, v: 140 },
  { x: 'D4', o: 12, c: 15, l: 11.5, h: 16, v: 160 },
];

function optionWith(renderAs?: TradingSeriesOption['renderAs']): TradingChartOption {
  return {
    legend: { show: false },
    animation: { enabled: false },
    xAxis: { type: 'category' },
    yAxis: { position: 'right' },
    volume: false,
    series: [{ id: 'k', type: 'candlestick', name: 'K', data: CANDLES.slice(), renderAs }],
  };
}

describe('图表类型注册表', () => {
  it('内置类型齐全；registerChartType 可扩展', () => {
    const ids = listChartTypes().map((one) => one.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'candlestick',
        'candle',
        'hollow',
        'ohlc',
        'hlc',
        'columns',
        'heikin',
        'line',
        'step',
        'baseline',
        'area',
        'hlc_area',
        'line_markers',
      ])
    );
    registerChartType({ id: 'test-type', title: 'X', seriesType: 'bar' });
    expect(getChartType('test-type')?.seriesType).toBe('bar');
    expect(() => registerChartType({} as never)).toThrow();
  });

  it('heikinAshiData：HA 收 / HA 开 / 高低的推导', () => {
    const out = heikinAshiData(CANDLES, { id: 'k', type: 'candlestick' });
    expect(out).toHaveLength(4);
    expect(out[0]).toMatchObject({ x: 'D1', o: 11, c: 11, l: 9, h: 13, v: 100 });
    expect(out[1].c).toBeCloseTo(12.25, 10);
    expect(out[1].o).toBeCloseTo(11, 10);
    expect(out[1].h).toBeCloseTo(15, 10);
    expect(out[1].l).toBeCloseTo(10, 10);
    expect(out[2].c).toBeCloseTo(12.5, 10);
    expect(out[2].o).toBeCloseTo(11.625, 10);
    expect(out[2].h).toBeCloseTo(14, 10);
    expect(out[2].l).toBeCloseTo(11, 10);
    // 原数据不被修改
    expect(CANDLES[0]).toMatchObject({ o: 10, c: 12, l: 9, h: 13 });
  });

  it('expandTradingSeries：各 renderAs 映射到对应的系列类型 / 数据', () => {
    const ohlc = expandTradingSeries({ id: 'k', type: 'candlestick', data: CANDLES.slice(), renderAs: 'ohlc' });
    expect(ohlc).toHaveLength(1);
    expect(ohlc[0].type).toBe('ohlc_bars');
    expect((ohlc[0] as any).virtual).toBe(true);

    const hlc = expandTradingSeries({ id: 'k', type: 'candlestick', data: CANDLES.slice(), renderAs: 'hlc' });
    expect(hlc[0].type).toBe('hlc_bars');

    const columns = expandTradingSeries({ id: 'k', type: 'candlestick', data: CANDLES.slice(), renderAs: 'columns' });
    expect(columns[0].type).toBe('columns');

    const heikin = expandTradingSeries({ id: 'k', type: 'candlestick', data: CANDLES.slice(), renderAs: 'heikin' });
    expect(heikin[0].type).toBe('candlestick');
    expect((heikin[0].data as any[])[0].o).toBeCloseTo(11, 10);
    expect(CANDLES[0].o).toBe(10);

    const hollow = expandTradingSeries({ id: 'k', type: 'candlestick', data: CANDLES.slice(), renderAs: 'hollow' });
    expect((hollow[0] as any).candle.hollowUp).toBe(true);

    const line = expandTradingSeries({ id: 'k', type: 'candlestick', data: CANDLES.slice(), renderAs: 'line' });
    expect(line[0].type).toBe('line');
    expect((line[0] as any).virtual).toBeUndefined();

    const step = expandTradingSeries({ id: 'k', type: 'candlestick', data: CANDLES.slice(), renderAs: 'step' });
    expect(step[0].type).toBe('step_line');
    expect((step[0] as any).virtual).toBe(true);

    const baseline = expandTradingSeries({ id: 'k', type: 'candlestick', data: CANDLES.slice(), renderAs: 'baseline' });
    expect(baseline[0].type).toBe('baseline');
    expect((baseline[0] as any).virtual).toBe(true);

    const hlcArea = expandTradingSeries({ id: 'k', type: 'candlestick', data: CANDLES.slice(), renderAs: 'hlc_area' });
    expect(hlcArea[0].type).toBe('hlc_area');

    const area = expandTradingSeries({ id: 'k', type: 'candlestick', data: CANDLES.slice(), renderAs: 'area' });
    expect(area[0].type).toBe('area');

    const markers = expandTradingSeries({ id: 'k', type: 'candlestick', data: CANDLES.slice(), renderAs: 'line_markers' });
    expect(markers).toHaveLength(2);
    expect(markers[0].type).toBe('line');
    expect(markers[1].type).toBe('scatter');
    expect((markers[1].data as any[]).map((one) => one.y)).toEqual([12, 13, 12, 15]);
  });

  it('toTradingOption：新类型的交易语义仍在（量程含影线 / 提示框 / 成交量）', () => {
    const opt = toTradingOption(optionWith('ohlc'));
    expect(opt.series![0].type).toBe('ohlc_bars');
    expect(opt.yAxis).toBeTruthy();
    expect((opt.tooltip as any).formatter).toBeTruthy();
    // 量程按原始 K 线的影线极值算
    const range = computePriceRange([{ id: 'k', type: 'candlestick', data: CANDLES.slice() }]);
    expect(range!.min).toBeLessThanOrEqual(9);
    expect(range!.max).toBeGreaterThanOrEqual(16);
    // 非 K 线系列原样透传
    const plain = toTradingOption({
      legend: { show: false },
      animation: { enabled: false },
      series: [{ id: 's', type: 'line', data: [{ x: 'D1', y: 1 }] }],
    });
    expect(plain.series).toHaveLength(1);
    expect(plain.series![0].type).toBe('line');
  });

  it.each(['ohlc', 'hlc', 'columns', 'heikin', 'line_markers', 'step', 'baseline', 'hlc_area'] as const)('真实建图并渲染：%s', async (type) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 400;
    document.body.appendChild(canvas);
    let chart: ICEChart | null = null;
    try {
      chart = createTradingChart(canvas, optionWith(type));
      await chart.render();
      const expected = { ohlc: 'ohlc_bars', hlc: 'hlc_bars', columns: 'columns', heikin: 'candlestick', line_markers: 'line', step: 'step_line', baseline: 'baseline', hlc_area: 'hlc_area' }[type];
      expect(chart.option.series![0].type).toBe(expected);
      if (type === 'line_markers') expect(chart.option.series).toHaveLength(2);
    } finally {
      if (chart) chart.destroy();
      canvas.remove();
    }
  });
});
