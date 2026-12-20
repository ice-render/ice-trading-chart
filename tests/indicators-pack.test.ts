import {
  buildIndicatorInput,
  cci,
  createIndicatorController,
  getIndicator,
  ichimoku,
  kdj,
  listIndicators,
  mfi,
  obv,
  psar,
  rollingHighest,
  rollingLowest,
  roc,
  smma,
  stochRsi,
  superTrend,
  trueRange,
  atr,
  vwap,
  williamsR,
  wma,
  adx,
} from '../src/indicators';
import type { TradingSeriesOption } from '../src/types';

function makeCandles(n = 120): TradingSeriesOption {
  const data = [];
  for (let i = 0; i < n; i++) {
    // 先涨 60 根、再跌 30 根、再涨 30 根
    const base = i < 60 ? 100 + i : i < 90 ? 160 - (i - 60) : 130 + (i - 90);
    const o = base - 0.5;
    const c = base + 0.3;
    data.push({ x: `D${i + 1}`, o, c, l: base - 2, h: base + 2, v: 1000 + i * 3 });
  }
  return { id: 'k', type: 'candlestick', name: 'K', data };
}

const candles = makeCandles();
const input = buildIndicatorInput(candles);

describe('指标计算件（calc）', () => {
  it('rollingHighest / rollingLowest 预热期 null，之后是窗口极值', () => {
    expect(rollingHighest([1, 3, 2, 5, 4], 3)).toEqual([null, null, 3, 5, 5]);
    expect(rollingLowest([1, 3, 2, 5, 4], 3)).toEqual([null, null, 1, 2, 2]);
  });

  it('wma：线性权重（1,2,3）', () => {
    const out = wma([1, 2, 3, 4], 3);
    expect(out[0]).toBeNull();
    expect(out[1]).toBeNull();
    expect(out[2]).toBeCloseTo(14 / 6, 10);
    expect(out[3]).toBeCloseTo(20 / 6, 10);
  });

  it('smma：种子是前 period 个值的均值，之后按 (prev×(n−1)+v)/n', () => {
    const out = smma([1, 2, 3, 4, 5], 3);
    expect(out[1]).toBeNull();
    expect(out[2]).toBeCloseTo(2, 10);
    expect(out[3]).toBeCloseTo((2 * 2 + 4) / 3, 10);
    expect(out[4]).toBeCloseTo((((2 * 2 + 4) / 3) * 2 + 5) / 3, 10);
  });

  it('trueRange / atr：常数振幅序列的 ATR 等于振幅', () => {
    const flatInput = buildIndicatorInput({
      id: 'k',
      type: 'candlestick',
      data: [1, 2, 3, 4, 5].map((i) => ({ x: `D${i}`, o: 100, c: 100, l: 99, h: 101 })),
    });
    expect(trueRange(flatInput)).toEqual([2, 2, 2, 2, 2]);
    const atr14 = atr(flatInput, 3);
    expect(atr14[1]).toBeNull();
    expect(atr14[2]).toBeCloseTo(2, 10);
    expect(atr14[4]).toBeCloseTo(2, 10);
  });
});

describe('新增指标（第一档）', () => {
  it('注册表包含 23 个指标', () => {
    const ids = listIndicators().map((one) => one.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'ma', 'ema', 'boll', 'macd', 'rsi',
        'wma', 'vwma', 'smma', 'atr', 'psar', 'supertrend', 'keltner', 'donchian', 'ichimoku',
        'kdj', 'stochrsi', 'cci', 'adx', 'willr', 'roc', 'obv', 'mfi', 'vwap',
      ])
    );
    expect(ids.length).toBeGreaterThanOrEqual(23);
  });

  it('Parabolic SAR：首根 null、之后有值；纸面上涨时 SAR 低于收盘', () => {
    const values = psar(input, 0.02, 0.2);
    expect(values).toHaveLength(input.count);
    expect(values[0]).toBeNull();
    expect(values[1]).not.toBeNull();
    const rising = values.slice(10, 50).filter((v): v is number => v !== null);
    expect(rising.length).toBeGreaterThan(0);
    expect(rising[rising.length - 1]).toBeLessThan(input.close[49]);
  });

  it('SuperTrend：预热后上升/下降两条互斥；单边上涨时处于上升段', () => {
    const { up, down } = superTrend(input, 10, 3);
    let seen = 0;
    for (let i = 0; i < input.count; i++) {
      expect(up[i] !== null && down[i] !== null).toBe(false);
      if (up[i] !== null || down[i] !== null) seen++;
    }
    expect(seen).toBeGreaterThan(60);
    expect(up[55]).not.toBeNull();
    expect(down[55]).toBeNull();
    expect(down[85]).not.toBeNull(); // 下跌段
  });

  it('KDJ：上涨段 K 在高位；三条等长、有限', () => {
    const result = kdj(input, 9, 3, 3);
    expect(result.k).toHaveLength(input.count);
    expect(result.k[55] as number).toBeGreaterThan(50);
    expect(result.d[55] as number).toBeGreaterThan(50);
    expect(result.j[55] as number).toBeGreaterThan(50);
  });

  it('Stochastic RSI：K/D 在 0~100 内', () => {
    const result = stochRsi(input.close, 14, 14, 3, 3);
    const values = [...result.k, ...result.d].filter((v): v is number => v !== null);
    expect(values.length).toBeGreaterThan(30);
    for (const v of values) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });

  it('CCI：常数价格为 0；上涨段为正', () => {
    const flat = buildIndicatorInput({
      id: 'k',
      type: 'candlestick',
      data: Array.from({ length: 30 }, (_, i) => ({ x: `D${i}`, o: 100, c: 100, l: 100, h: 100 })),
    });
    const flatCci = cci(flat, 20);
    expect(flatCci[25]).toBeCloseTo(0, 10);
    const values = cci(input, 20);
    expect(values[50] as number).toBeGreaterThan(0);
  });

  it('ADX：单边趋势下 ADX > 20，三条序列等长', () => {
    const result = adx(input, 14);
    expect(result.adx).toHaveLength(input.count);
    expect(result.plusDi).toHaveLength(input.count);
    expect(result.plusDi[50] as number).toBeGreaterThan(0);
    expect(result.minusDi[50] as number).toBe(0);
    expect(result.adx[55] as number).toBeGreaterThan(20);
    expect(result.adx[0]).toBeNull();
  });

  it('Williams %R 在 [-100, 0]，ROC 涨跌与价格一致', () => {
    const wr = williamsR(input, 14);
    const values = wr.filter((v): v is number => v !== null);
    expect(values.length).toBeGreaterThan(50);
    for (const v of values) {
      expect(v).toBeGreaterThanOrEqual(-100);
      expect(v).toBeLessThanOrEqual(0);
    }
    expect(roc([100, 110, 99], 1)).toEqual([null, expect.closeTo(10, 8), expect.closeTo(-10, 8)]);
    expect(roc([100, 101, 105], 2)[2]).toBeCloseTo(5, 8);
  });

  it('OBV：涨加量、跌减量', () => {
    const close = [10, 11, 10, 12];
    const volume = [5, 10, 20, 7];
    expect(obv(close, volume)).toEqual([0, 10, -10, -3]);
  });

  it('MFI：连续上涨资金全部流入 → 100；区间 0~100', () => {
    const rising = buildIndicatorInput({
      id: 'k',
      type: 'candlestick',
      data: Array.from({ length: 30 }, (_, i) => ({ x: `D${i}`, o: 100 + i, c: 100 + i, l: 99 + i, h: 101 + i, v: 10 })),
    });
    expect(mfi(rising, 14)[20]).toBeCloseTo(100, 8);
    const values = mfi(input, 14).filter((v): v is number => v !== null);
    for (const v of values) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });

  it('VWAP：累计 Σ(TP×V)/ΣV', () => {
    const simple = buildIndicatorInput({
      id: 'k',
      type: 'candlestick',
      data: [
        { x: 'D1', o: 10, c: 10, l: 10, h: 10, v: 1 },
        { x: 'D2', o: 20, c: 20, l: 20, h: 20, v: 1 },
        { x: 'D3', o: 30, c: 30, l: 30, h: 30, v: 2 },
      ],
    });
    const out = vwap(simple);
    expect(out[0]).toBeCloseTo(10, 8);
    expect(out[1]).toBeCloseTo(15, 8);
    expect(out[2]).toBeCloseTo((10 + 20 + 60) / 4, 8);
  });

  it('Ichimoku：先行 A 前移 kijun 周期、迟行线后移 kijun 周期', () => {
    const result = ichimoku(input, 9, 26, 52);
    expect(result.kijun[25]).not.toBeNull();
    expect(result.senkouA[50]).toBeNull(); // 第一根有效 spanA 在 25，前移 26 → 51
    expect(result.senkouA[51]).not.toBeNull();
    expect(result.chikou[0]).toBe(input.close[26]);
    expect(result.chikou[input.count - 27]).toBe(input.close[input.count - 1]);
    expect(result.chikou[input.count - 26]).toBeNull();
  });

  it('控制器：新增指标默认参数可装配出系列 / 参考线 / 轴域', () => {
    const controller = createIndicatorController({ getCandles: () => candles });
    for (const id of ['kdj', 'stochrsi', 'cci', 'adx', 'willr', 'roc', 'obv', 'mfi', 'atr']) {
      const inst = controller.add(id)!;
      expect(inst).not.toBeNull();
      expect(getIndicator(id)?.kind).toBe('pane');
    }
    const series = controller.paneSeries('indicator');
    expect(series.length).toBe(14);
    const labels = series.map((one) => one.name);
    expect(labels).toEqual(expect.arrayContaining(['K(9)', 'ADX(14)', 'ATR(14)', 'OBV', 'MFI(14)']));
    expect(series.every((one) => Array.isArray(one.data) && one.data.length === input.count)).toBe(true);
    const annotation = controller.paneAnnotation('indicator')!;
    expect(annotation.lines.length).toBeGreaterThan(0);
    const axis = controller.paneAxis('indicator')!;
    expect(axis.min!).toBeLessThanOrEqual(0);

    const overlay = createIndicatorController({ getCandles: () => candles });
    for (const id of ['ma', 'ema', 'boll', 'wma', 'vwma', 'smma', 'psar', 'supertrend', 'keltner', 'donchian', 'ichimoku', 'vwap']) {
      expect(overlay.add(id)).not.toBeNull();
    }
    const lines = overlay.overlaySeries();
    expect(lines.length).toBeGreaterThan(15);
    const sar = lines.find((one) => one.name === 'SAR')!;
    expect(sar.type).toBe('scatter');
    expect(lines.some((one) => one.name === 'VWAP')).toBe(true);
    expect(lines.some((one) => one.name === 'VWMA(20)')).toBe(true);
  });
});
