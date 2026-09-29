import { createDepthSeries, cumulativeDepth, depthPriceRange } from '../src/depth';

describe('cumulativeDepth（一侧的累计深度）', () => {
  it('从最优价往外累加，并按价格升序返回', () => {
    // 买盘梯子给的是「最优价在前」（价格降序）：排序后累计量应当**递减**
    expect(
      cumulativeDepth([
        { price: 100, size: 1 },
        { price: 99, size: 2 },
        { price: 98, size: 3 },
      ])
    ).toEqual([
      { x: 98, y: 6 },
      { x: 99, y: 3 },
      { x: 100, y: 1 },
    ]);
  });

  it('卖盘（价格升序）累计量递增', () => {
    expect(
      cumulativeDepth([
        { price: 101, size: 1 },
        { price: 102, size: 2 },
      ])
    ).toEqual([
      { x: 101, y: 1 },
      { x: 102, y: 3 },
    ]);
  });

  it('非法价格跳过、非法量当 0 —— 不让一档坏数据污染整条线', () => {
    expect(
      cumulativeDepth([
        { price: NaN, size: 5 },
        { price: 100, size: NaN },
        { price: 99, size: 2 },
      ] as never)
    ).toEqual([
      { x: 99, y: 2 },
      // 100 那一档的量是 NaN → 当 0 累加；它在梯子里**更靠前**（更接近最优价），
      // 所以按输入顺序先被累计，到 99 时才是 2
      { x: 100, y: 0 },
    ]);
  });

  it('空输入不炸', () => {
    expect(cumulativeDepth(undefined)).toEqual([]);
  });
});

describe('createDepthSeries（深度图的两条面积）', () => {
  it('买卖各一条，序列名走文案目录，颜色默认取涨 / 跌', () => {
    const series = createDepthSeries({ bids: [{ price: 99, size: 1 }], asks: [{ price: 101, size: 2 }] }) as never[];
    expect(series.map((item: never) => (item as { id: string }).id)).toEqual(['depth-bid', 'depth-ask']);
    expect(series.map((item: never) => (item as { name: string }).name)).toEqual(['买盘深度', '卖盘深度']);
    expect((series[0] as { color: string }).color).toBe('#0ecb81');
    expect((series[1] as { color: string }).color).toBe('#f6465d');
    expect((series[0] as { type: string }).type).toBe('area');
  });

  it('英文目录与自定义颜色都生效', () => {
    const series = createDepthSeries(
      { bids: [], asks: [] },
      { upColor: '#0f0', downColor: '#f00', messages: 'en' }
    ) as never[];
    expect(series.map((item: never) => (item as { name: string }).name)).toEqual(['Bid depth', 'Ask depth']);
    expect((series[0] as { color: string }).color).toBe('#0f0');
  });
});

describe('depthPriceRange（横轴贴合的区间）', () => {
  it('两条系列合起来取 min / max', () => {
    expect(
      depthPriceRange([
        { data: [{ x: 99, y: 1 }, { x: 100, y: 2 }] },
        { data: [{ x: 101, y: 1 }, { x: 103, y: 4 }] },
      ] as never)
    ).toEqual([99, 103]);
  });

  it('退化（只有一个价位 / 没有数据）返回 null，调用方跳过即可', () => {
    expect(depthPriceRange([{ data: [{ x: 100, y: 1 }] }] as never)).toBeNull();
    expect(depthPriceRange([] as never)).toBeNull();
  });
});
