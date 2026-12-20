import {
  buildIndicatorInput,
  createIndicatorController,
  getIndicator,
  listIndicators,
  pivotLevels,
  pivotPoints,
  volumeProfile,
} from '../src/index';
import type { TradingSeriesOption } from '../src/index';

function daySeries(): TradingSeriesOption {
  // 两天：第一天 H=120 L=90 C=110；第二天三根
  return {
    id: 'k',
    type: 'candlestick',
    data: [
      { x: '2026-12-19 09:00', o: 100, c: 110, l: 90, h: 120, v: 100 },
      { x: '2026-12-20 09:00', o: 110, c: 115, l: 105, h: 118, v: 50 },
      { x: '2026-12-20 10:00', o: 115, c: 112, l: 108, h: 116, v: 80 },
      { x: '2026-12-20 11:00', o: 112, c: 113, l: 106, h: 114, v: 70 },
    ],
  };
}

describe('Pivot Points（轴心点）', () => {
  const H = 120;
  const L = 90;
  const C = 110;
  const P = (H + L + C) / 3; // 106.6667

  it('pivotLevels：标准算法的 P / R1-3 / S1-3', () => {
    const levels = pivotLevels(H, L, C, 'standard');
    expect(levels.p).toBeCloseTo(P, 10);
    expect(levels.r1).toBeCloseTo(2 * P - L, 10);
    expect(levels.s1).toBeCloseTo(2 * P - H, 10);
    expect(levels.r2).toBeCloseTo(P + (H - L), 10);
    expect(levels.s2).toBeCloseTo(P - (H - L), 10);
    expect(levels.r3).toBeCloseTo(H + 2 * (P - L), 10);
    expect(levels.s3).toBeCloseTo(L - 2 * (H - P), 10);
  });

  it('pivotLevels：斐波那契算法', () => {
    const levels = pivotLevels(H, L, C, 'fib');
    const range = H - L;
    expect(levels.p).toBeCloseTo(P, 10);
    expect(levels.r1).toBeCloseTo(P + 0.382 * range, 10);
    expect(levels.r2).toBeCloseTo(P + 0.618 * range, 10);
    expect(levels.r3).toBeCloseTo(P + range, 10);
    expect(levels.s1).toBeCloseTo(P - 0.382 * range, 10);
    expect(levels.s2).toBeCloseTo(P - 0.618 * range, 10);
    expect(levels.s3).toBeCloseTo(P - range, 10);
  });

  it('pivotPoints：用前一日 HLC 给次日每根 K 填轴心位；首日 null', () => {
    const input = buildIndicatorInput(daySeries());
    const result = pivotPoints(input, { method: 'standard' });
    expect(result.levels.p[0]).toBeNull();
    expect(result.levels.p[1]).toBeCloseTo(P, 10);
    expect(result.levels.p[2]).toBeCloseTo(P, 10);
    expect(result.levels.p[3]).toBeCloseTo(P, 10);
    expect(result.levels.r1[3]).toBeCloseTo(2 * P - L, 10);
    expect(result.levels.s3[3]).toBeCloseTo(L - 2 * (H - P), 10);
    expect(result.periods[1]?.prevHigh).toBe(120);
    expect(result.periods[0]).toBeNull();
  });

  it('注册表：pivot 为 overlay 指标，7 条水平线；fib 参数生效', () => {
    expect(listIndicators().some((one) => one.id === 'pivot')).toBe(true);
    expect(getIndicator('pivot')?.kind).toBe('overlay');
    const controller = createIndicatorController({ getCandles: () => daySeries() });
    const inst = controller.add('pivot')!;
    const series = controller.overlaySeries();
    expect(series).toHaveLength(7);
    expect(series.map((one) => one.name)).toEqual(['P', 'R1', 'R2', 'R3', 'S1', 'S2', 'S3']);
    expect((series[0].data as any[])[0].y).toBeNull();
    expect((series[0].data as any[])[1].y).toBeCloseTo(P, 10);

    controller.setParams(inst.uid, { method: 'fib' });
    const fibSeries = controller.overlaySeries();
    const r1 = (fibSeries.find((one) => one.name === 'R1')!.data as any[])[1].y;
    expect(r1).toBeCloseTo(P + 0.382 * (H - L), 10);
  });
});

describe('Volume Profile（成交量分布）', () => {
  const series: TradingSeriesOption = {
    id: 'k',
    type: 'candlestick',
    data: [
      { x: 'D1', o: 10, c: 12, l: 9, h: 12, v: 100 }, // 上涨买量 100，[9,12]
      { x: 'D2', o: 14, c: 11, l: 11, h: 14, v: 60 }, // 下跌卖量 60，[11,14]
      { x: 'D3', o: 13, c: 13, l: 13, h: 13, v: 20 }, // 一字线 卖/平量 20，price 13
    ],
  };

  it('分桶守恒、买卖拆分、POC 与价值区', () => {
    const result = volumeProfile(series, { bins: 6, valueAreaRatio: 0.7 });
    expect(result.bins).toHaveLength(6);
    expect(result.priceMin).toBe(9);
    expect(result.priceMax).toBe(14);
    expect(result.binSize).toBeCloseTo(5 / 6, 10);
    expect(result.totalVolume).toBeCloseTo(180, 8);
    const sum = result.bins.reduce((acc, bin) => acc + bin.volume, 0);
    expect(sum).toBeCloseTo(180, 8);
    const buy = result.bins.reduce((acc, bin) => acc + bin.buyVolume, 0);
    const sell = result.bins.reduce((acc, bin) => acc + bin.sellVolume, 0);
    expect(buy).toBeCloseTo(120, 8); // 含一字线的平盘量（close >= open 记买）
    expect(sell).toBeCloseTo(60, 8);
    expect(result.poc).not.toBeNull();
    expect(result.valueArea).not.toBeNull();
    expect(result.valueArea!.high).toBeGreaterThan(result.valueArea!.low);
    const vaVolume = result.valueArea!.bins.reduce((acc, bin) => acc + bin.volume, 0);
    expect(vaVolume).toBeGreaterThanOrEqual(180 * 0.7 - 1e-6);
    expect(result.valueArea!.bins).toContain(result.poc);
  });

  it('lookback 只看最近 N 根；空输入 / 无成交量安全返回空', () => {
    const recent = volumeProfile(series, { bins: 4, lookback: 1 });
    expect(recent.totalVolume).toBeCloseTo(20, 8);
    expect(recent.priceMin).toBe(13);
    expect(volumeProfile(undefined)).toMatchObject({ bins: [], poc: null, totalVolume: 0 });
    expect(volumeProfile({ id: 'k', type: 'candlestick', data: [{ x: 'D1', o: 1, c: 2, l: 0.5, h: 3 }] }).bins).toEqual([]);
  });
});
