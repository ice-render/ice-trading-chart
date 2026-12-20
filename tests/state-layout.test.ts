import type { ICEChart } from '@damoqiongqiu/ice-chart';
import {
  applyChartState,
  buildCompareSeries,
  captureChartState,
  cloneChartState,
  createChartLayout,
  createLayoutStore,
  createTradingChart,
  exportChartCSV,
  exportChartPNG,
  gridDims,
  indexTo100,
  isChartState,
  serializeDrawingSVG,
  zoomTimeAxis,
} from '../src/index';
import type { ChartLayoutHandle, KeyValueStorage, TradingChartOption } from '../src/index';

const CANDLES = Array.from({ length: 40 }, (_, i) => ({
  x: `D${i + 1}`,
  o: 100 + i,
  c: 101 + i,
  l: 99 + i,
  h: 102 + i,
  v: 1000 + i,
}));

function makeOption(): TradingChartOption {
  return {
    legend: { show: false },
    animation: { enabled: false },
    xAxis: { type: 'category' },
    yAxis: { position: 'right' },
    volume: false,
    series: [{ id: 'k', type: 'candlestick', name: 'K', data: CANDLES.slice() }],
  };
}

function mountChart() {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 400;
  document.body.appendChild(canvas);
  const chart = createTradingChart(canvas, makeOption());
  return { canvas, chart };
}

describe('状态快照（capture / apply）', () => {
  let canvas: HTMLCanvasElement;
  let chart: ICEChart;
  beforeEach(async () => {
    ({ canvas, chart } = mountChart());
    await chart.render();
  });
  afterEach(() => {
    chart.destroy();
    canvas.remove();
  });

  it('抓取包含上游快照与交易层 meta；能还原视图窗口', async () => {
    zoomTimeAxis(chart, { factor: 2 });
    await chart.render();
    const domain = chart.getDomain('x').slice();
    const state = captureChartState(chart, {
      symbol: 'SYN/USDT',
      interval: '5m',
      theme: 'dark',
      drawings: [{ id: 'd1', kind: 'hline', points: [{ x: 'D2', y: 105 }] }],
    });
    expect(isChartState(state)).toBe(true);
    expect(state.version).toBe(1);
    expect(state.meta.symbol).toBe('SYN/USDT');
    expect(state.meta.drawings?.version).toBe(2);
    expect((state.meta.drawings as any).items[0].kind).toBe('hline');
    expect(state.chart && Array.isArray(state.chart.option.series)).toBe(true);

    // 改变视图（放大更多），再还原
    zoomTimeAxis(chart, { factor: 2 });
    await chart.render();
    expect(chart.getDomain('x')).not.toEqual(domain);
    expect(applyChartState(chart, state)).toBe(true);
    await chart.render();
    expect(chart.getDomain('x')).toEqual(domain);
  });

  it('非法状态返回 false；cloneChartState 深拷贝互不影响', () => {
    expect(applyChartState(chart, { version: 2 } as any)).toBe(false);
    expect(isChartState(null)).toBe(false);
    const state = captureChartState(chart, { symbol: 'A' });
    const copy = cloneChartState(state);
    copy.meta.symbol = 'B';
    copy.chart.option.series[0].name = 'changed';
    expect(state.meta.symbol).toBe('A');
    expect(state.chart.option.series[0].name).toBe('K');
  });
});

describe('布局存储（createLayoutStore）', () => {
  function fakeStorage(): { storage: KeyValueStorage; map: Map<string, string> } {
    const map = new Map<string, string>();
    return {
      map,
      storage: {
        getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
        setItem: (key, value) => void map.set(key, value),
        removeItem: (key) => void map.delete(key),
      },
    };
  }

  it('save / load / list / remove / clear，同名覆盖', () => {
    const store = createLayoutStore(fakeStorage().storage, 'layouts-test');
    const layout = { charts: [{ version: 1, chart: {}, meta: { symbol: 'A' } }], grid: { rows: 1, cols: 1 }, meta: { theme: 'dark' } };
    const saved = store.save('默认布局', layout as any);
    expect(saved?.name).toBe('默认布局');
    expect(saved?.version).toBe(1);
    expect(store.list()).toEqual(['默认布局']);
    expect(store.load('默认布局')?.charts).toHaveLength(1);
    expect(store.load('默认布局')?.charts[0].meta.symbol).toBe('A');

    store.save('默认布局', { ...layout, grid: { rows: 2, cols: 2 } });
    expect(store.load('默认布局')?.grid).toEqual({ rows: 2, cols: 2 });
    expect(store.save('  ', layout as any)).toBeNull();

    store.save('第二套', layout as any);
    expect(store.list().sort()).toEqual(['默认布局', '第二套'].sort());
    expect(store.remove('第二套')).toBe(true);
    expect(store.remove('第二套')).toBe(false);
    expect(store.list()).toEqual(['默认布局']);
    store.clear();
    expect(store.list()).toEqual([]);
    expect(store.load('不存在')).toBeNull();
  });

  it('没有 storage 时用内存；坏数据安全回退', () => {
    const store = createLayoutStore(null, 'mem');
    store.save('a', { charts: [] });
    expect(store.load('a')?.charts).toEqual([]);

    const { storage, map } = fakeStorage();
    map.set('bad', '{not json');
    const store2 = createLayoutStore(storage, 'bad');
    expect(store2.list()).toEqual([]);
    expect(store2.load('a')).toBeNull();
  });
});

describe('导出（CSV / PNG 辅助）', () => {
  it('exportChartCSV：表头 + 数据行，字段可裁剪、分隔符可换', () => {
    const csv = exportChartCSV({ id: 'k', type: 'candlestick', data: CANDLES.slice(0, 2) });
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('x,open,high,low,close,volume');
    expect(lines[1]).toBe('D1,100,102,99,101,1000');
    expect(lines[2]).toBe('D2,101,103,100,102,1001');

    const custom = exportChartCSV({ id: 'k', type: 'candlestick', data: [{ x: 'a,b', o: 1, c: 2, l: 0.5, h: 3 }] }, {
      fields: ['x', 'close'],
      delimiter: ';',
    });
    expect(custom.split('\r\n')[1]).toBe('"a,b";2');

    const arrayCsv = exportChartCSV([{ x: 'D1', o: 1, c: 2, l: 0.5, h: 3, v: 9 }], { includeHeader: false });
    expect(arrayCsv).toBe('D1,1,3,0.5,2,9');
  });

  it('serializeDrawingSVG 补 xmlns / 宽高 / viewBox；exportChartPNG 无画线时直接返回画布', async () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', '1');
    svg.appendChild(line);
    const text = serializeDrawingSVG(svg, 640, 400);
    expect(text).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(text).toContain('width="640"');
    expect(text).toContain('height="400"');
    expect(text).toContain('viewBox="0 0 640 400"');
    expect(text).toContain('<line');

    const url = await exportChartPNG({ toDataURL: () => 'data:image/png;base64,AAAA' });
    expect(url).toBe('data:image/png;base64,AAAA');
  });
});

describe('对比叠加（buildCompareSeries / indexTo100）', () => {
  const main = { id: 'k', type: 'candlestick' as const, data: [{ x: 'D1', o: 1, c: 10, l: 1, h: 11 }, { x: 'D2', o: 1, c: 12, l: 1, h: 13 }, { x: 'D3', o: 1, c: 11, l: 1, h: 12 }] };
  const target = { id: 't', type: 'candlestick' as const, data: [{ x: 'D1', o: 1, c: 50, l: 1, h: 51 }, { x: 'D2', o: 1, c: 60, l: 1, h: 61 }, { x: 'D4', o: 1, c: 70, l: 1, h: 71 }] };

  it('按类目对齐（缺失给 null）；percent 以首值为 100', () => {
    const result = buildCompareSeries(main, target, { mode: 'percent', name: 'ETH', color: '#ff0000' })!;
    expect(result.meta.mode).toBe('percent');
    expect(result.meta.base).toBe(50);
    expect(result.meta.points).toBe(2);
    expect(result.series.name).toBe('ETH');
    expect(result.series.color).toBe('#ff0000');
    expect(result.series.type).toBe('line');
    const data = result.series.data as Array<{ x: string; y: number | null }>;
    expect(data[0]).toEqual({ x: 'D1', y: 100 });
    expect(data[1].y).toBeCloseTo(120, 8);
    expect(data[2]).toEqual({ x: 'D3', y: null });
  });

  it('absolute 原始价 / invert 反向指数 / baseIndex 指定基期', () => {
    const abs = buildCompareSeries(main, target, { mode: 'absolute' })!;
    expect((abs.series.data as any[])[1].y).toBe(60);
    expect((abs.series.data as any[])[2].y).toBeNull();

    const inv = buildCompareSeries(main, target, { mode: 'invert', baseIndex: 1 })!;
    expect(inv.meta.base).toBe(60);
    expect((inv.series.data as any[])[0].y).toBeCloseTo((60 / 50) * 100, 8);
    expect((inv.series.data as any[])[1].y).toBeCloseTo(100, 8);

    expect(buildCompareSeries(main, undefined)).toBeNull();
    expect(buildCompareSeries(main, { ...target, data: [] })).toBeNull();
  });

  it('indexTo100：主系列按首收盘归一', () => {
    const indexed = indexTo100(main);
    expect(indexed[0].y).toBeCloseTo(100, 8);
    expect(indexed[1].y).toBeCloseTo(120, 8);
    expect(indexed[2].y).toBeCloseTo(110, 8);
    expect(indexTo100(undefined)).toEqual([]);
  });
});

describe('多图网格布局（createChartLayout）', () => {
  let host: HTMLDivElement;
  let layout: ChartLayoutHandle | null = null;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    if (layout) layout.destroy();
    layout = null;
    host.remove();
  });

  it('gridDims 预设：1/2/3/4/6/8', () => {
    expect(gridDims('1')).toEqual({ rows: 1, cols: 1 });
    expect(gridDims('2')).toEqual({ rows: 1, cols: 2 });
    expect(gridDims('3')).toEqual({ rows: 1, cols: 3 });
    expect(gridDims('4')).toEqual({ rows: 2, cols: 2 });
    expect(gridDims('6')).toEqual({ rows: 2, cols: 3 });
    expect(gridDims('8')).toEqual({ rows: 2, cols: 4 });
    expect(gridDims('bad')).toEqual({ rows: 1, cols: 1 });
  });

  it('四图网格：建 4 张图、可改维度 / 切预设、同步时间窗口、销毁清空', async () => {
    const cells = Array.from({ length: 4 }, (_, i) => ({
      id: `c${i + 1}`,
      option: () => makeOption(),
    }));
    layout = createChartLayout({ container: host, preset: '4', cells, cellWidth: 320, cellHeight: 240 });
    for (const chart of layout.charts) await chart.render();
    expect(layout.charts).toHaveLength(4);
    expect(layout.ids).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(host.dataset.gridRows).toBe('2');
    expect(host.dataset.gridCols).toBe('2');
    expect(host.style.gridTemplateColumns).toContain('repeat(2');
    expect(layout.chartOf('c2')).toBe(layout.charts[1]);
    expect(layout.chartOf('nope')).toBeNull();
    expect(layout.holderOf('c3')?.dataset.chartId).toBe('c3');

    layout.setPreset('2');
    expect(layout.dims()).toEqual({ rows: 1, cols: 2 });
    expect(host.dataset.gridCols).toBe('2');
    layout.setGrid(3, 2);
    expect(layout.dims()).toEqual({ rows: 3, cols: 2 });

    // 时间窗口同步：第一张放大后 syncDomains 把同一窗口写给其余图
    zoomTimeAxis(layout.charts[0], { factor: 2 });
    await layout.charts[0].render();
    const domain = layout.charts[0].getDomain('x');
    layout.syncDomains('c1');
    for (const chart of layout.charts) {
      expect(chart.getDomain('x')[0]).toBe(domain[0]);
      expect(chart.getDomain('x')[chart.getDomain('x').length - 1]).toBe(domain[domain.length - 1]);
    }

    layout.destroy();
    layout = null;
    expect(host.children.length).toBe(0);
  });

  it('空格子占位；sync:false 不建联动', async () => {
    layout = createChartLayout({
      container: host,
      preset: '4',
      cells: [{ id: 'only', option: () => makeOption() }],
      sync: false,
      cellWidth: 320,
      cellHeight: 240,
    });
    await layout.charts[0].render();
    expect(layout.charts).toHaveLength(1);
    expect(layout.link).toBeNull();
    expect(host.querySelectorAll('[data-empty-cell="true"]').length).toBe(3);
  });
});
