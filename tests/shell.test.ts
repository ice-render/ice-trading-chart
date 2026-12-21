import type { ICEChart } from '@damoqiongqiu/ice-chart';
import {
  createAxisGestures,
  createChartKeyboard,
  createCountdown,
  createCrosshair,
  createExtremaMarkers,
  createPriceLine,
  createSeriesLegend,
  createSessionLines,
  createTradingChart,
  createPaneStack,
  formatCountdown,
  formatPrice,
  plotRect,
  priceToY,
} from '../src/index';
import type { TradingChartOption } from '../src/types';

const CANDLES = [
  { x: 'D1', o: 100, c: 110, l: 95, h: 115, v: 1000 },
  { x: 'D2', o: 110, c: 105, l: 100, h: 118, v: 2000 },
  { x: 'D3', o: 105, c: 120, l: 102, h: 125, v: 4000 },
  { x: 'D4', o: 120, c: 118, l: 112, h: 126, v: 1500 },
  { x: 'D5', o: 118, c: 128, l: 116, h: 132, v: 3000 },
];

function priceOption(): TradingChartOption {
  return {
    legend: { show: false },
    animation: { enabled: false },
    xAxis: { type: 'category' },
    yAxis: { position: 'right' },
    volume: false,
    series: [{ id: 'k', type: 'candlestick', name: 'K 线', data: CANDLES.slice() }],
  };
}

function mountChart(width = 640, height = 400) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  document.body.appendChild(canvas);
  const chart = createTradingChart(canvas, priceOption());
  return { canvas, chart };
}

describe('createSurface / createPriceLine', () => {
  let canvas: HTMLCanvasElement;
  let chart: ICEChart;
  let line: ReturnType<typeof createPriceLine> | null = null;

  beforeEach(async () => {
    ({ canvas, chart } = mountChart());
    await chart.render();
  });
  afterEach(() => {
    if (line) line.destroy();
    line = null;
    chart.destroy();
    canvas.remove();
  });

  it('最新价线落在价格对应 y 上；涨用涨色、标签走报价精度', () => {
    line = createPriceLine({
      chart: () => chart,
      getLast: () => ({ price: 128, rising: true }),
      precision: 2,
      upColor: '#0ecb81',
      downColor: '#f6465d',
    });
    line.refresh();
    const layer = line.layer;
    const lineEl = layer.querySelector('.ice-shell-lastline') as HTMLElement;
    const tag = layer.querySelector('.ice-shell-tag-last') as HTMLElement;
    const plot = plotRect(chart)!;
    const y = priceToY(chart, 128, 0)!;
    expect(parseFloat(lineEl.style.left)).toBeCloseTo(plot.x, 5);
    expect(parseFloat(lineEl.style.width)).toBeCloseTo(plot.width, 5);
    expect(parseFloat(lineEl.style.top)).toBeCloseTo(y, 5);
    expect(lineEl.style.borderTop).toContain('#0ecb81');
    expect(tag.textContent).toBe(formatPrice(128, 2));
    expect(tag.style.background).toBe('rgb(14, 203, 129)');
  });

  it('最新价被推出视野时：虚线隐藏、价签钉在价格轴上/下沿', () => {
    line = createPriceLine({ chart: () => chart, getLast: () => ({ price: 9999, rising: false }) });
    line.refresh();
    const lineEl = line.layer.querySelector('.ice-shell-lastline') as HTMLElement;
    const tag = line.layer.querySelector('.ice-shell-tag-last') as HTMLElement;
    const plot = plotRect(chart)!;
    expect(lineEl.style.display).toBe('none');
    expect(tag.style.display).toBe('block');
    expect(parseFloat(tag.style.top)).toBeCloseTo(plot.y - 9, 5);
    line.destroy();
    line = createPriceLine({ chart: () => chart, getLast: () => ({ price: -9999, rising: false }) });
    line.refresh();
    const tag2 = line.layer.querySelector('.ice-shell-tag-last') as HTMLElement;
    expect(parseFloat(tag2.style.top)).toBeCloseTo(plot.y + plot.height - 9, 5);
  });
});

describe('createCountdown', () => {
  it('formatCountdown：mm:ss 与 HH:MM:SS', () => {
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(65_000)).toBe('01:05');
    expect(formatCountdown(3_661_000)).toBe('01:01:01');
  });

  it('按周期取整：距离下一根 K 线的剩余时间，可注入时钟', () => {
    const element = document.createElement('div');
    let now = 1_000_000;
    const handle = createCountdown({
      element,
      intervalMs: () => 60_000,
      now: () => now,
      tickMs: 0,
    });
    // 1_000_000 % 60000 = 40_000 → 剩 20_000
    expect(handle.text()).toBe('00:20');
    expect(element.textContent).toBe('00:20');
    now += 15_000;
    expect(handle.refresh()).toBe('00:05');
    expect(element.textContent).toBe('00:05');
    handle.destroy();
  });
});

describe('createExtremaMarkers', () => {
  it('可见窗口最高/最低价标记与价格，窗口内极值变化后跟着换', async () => {
    const { canvas, chart } = mountChart();
    await chart.render();
    const rows = CANDLES.map((row) => ({ x: row.x, h: row.h, l: row.l }));
    const markers = createExtremaMarkers({ chart: () => chart, getRows: () => rows, precision: 1 });
    const high = markers.layer.querySelector('.ice-shell-extreme-high') as HTMLElement;
    const low = markers.layer.querySelector('.ice-shell-extreme-low') as HTMLElement;
    expect(high.style.display).toBe('flex');
    expect(high.querySelector('b')!.textContent).toBe(formatPrice(132, 1));
    expect(low.querySelector('b')!.textContent).toBe(formatPrice(95, 1));
    // 行数不足两根 → 隐藏
    const single = createExtremaMarkers({ chart: () => chart, getRows: () => rows.slice(0, 1) });
    expect((single.layer.querySelector('.ice-shell-extreme-high') as HTMLElement).style.display).toBe('none');
    single.destroy();
    markers.destroy();
    chart.destroy();
    canvas.remove();
  });
});

describe('createSessionLines', () => {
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

  it('每天第一根画一条竖线；没有 key 时清空 DOM', () => {
    let keys = ['D1', 'D2', 'D3', 'D4', 'D5'];
    const groupOf = (key: string) => (key === 'D1' || key === 'D2' ? 'day1' : 'day2');
    const lines = createSessionLines({ chart: () => chart, getKeys: () => keys, groupOf });
    expect(lines.layer.querySelectorAll('i')).toHaveLength(2);
    expect(lines.layer.style.display).toBe('block');
    keys = [];
    lines.refresh();
    expect(lines.layer.querySelectorAll('i')).toHaveLength(0);
    expect(lines.layer.style.display).toBe('none');
    lines.destroy();
  });
});

describe('createCrosshair', () => {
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

  it('指针在绘图区里：竖线 + 横线 + 两侧标签；移出后隐藏', () => {
    const stack = createPaneStack(document.createElement('div'), [
      { id: 'price', primary: true, weight: 1, option: priceOption() },
    ], { height: 400 });
    return (async () => {
      for (const c of stack.charts) await c.render();
      const c = stack.chartOf('price')!;
      const plot = plotRect(c)!;
      const events: Array<unknown> = [];
      const cross = createCrosshair({
        stack,
        lineColor: '#9198a1',
        formatValue: (pane, value) => `${pane}:${value.toFixed(1)}`,
        formatTime: (xValue) => String(xValue),
        onMove: (pointer) => events.push(pointer),
      });
      // 指针落在绘图区中央：用 canvas rect（jsdom 里画布左上角为 0,0）
      const host = cross.layer.parentElement!;
      const move = new Event('pointermove') as any;
      move.clientX = plot.x + plot.width / 2;
      move.clientY = plot.y + plot.height / 2;
      host.dispatchEvent(move);
      const vline = cross.layer.querySelector('.ice-shell-crosshair-v') as HTMLElement;
      const hline = cross.layer.querySelector('.ice-shell-crosshair-h') as HTMLElement;
      const ptag = cross.layer.querySelector('.ice-shell-tag-price') as HTMLElement;
      const xtag = cross.layer.querySelector('.ice-shell-tag-time') as HTMLElement;
      expect(vline.style.display).toBe('block');
      expect(hline.style.display).toBe('block');
      expect(ptag.style.display).toBe('block');
      expect(ptag.textContent).toMatch(/^price:/);
      expect(xtag.style.display).toBe('block');
      expect(xtag.textContent).toBeTruthy();
      expect(cross.pointer()?.paneId).toBe('price');
      expect(events.length).toBe(1);

      host.dispatchEvent(new Event('pointerleave'));
      expect(cross.pointer()).toBeNull();
      expect(vline.style.display).toBe('none');
      cross.destroy();
      stack.destroy();
    })();
  });

  it('磁吸：magnetValue 返回值决定横线的位置', () => {
    const stack = createPaneStack(document.createElement('div'), [
      { id: 'price', primary: true, weight: 1, option: priceOption() },
    ], { height: 400 });
    return (async () => {
      for (const c of stack.charts) await c.render();
      const c = stack.chartOf('price')!;
      const plot = plotRect(c)!;
      const cross = createCrosshair({
        stack,
        magnetValue: () => 120,
        formatValue: (_pane, value) => String(value),
      });
      const host = cross.layer.parentElement!;
      const move = new Event('pointermove') as any;
      move.clientX = plot.x + plot.width / 2;
      move.clientY = plot.y + plot.height / 2;
      host.dispatchEvent(move);
      expect(cross.pointer()?.value).toBe(120);
      const hline = cross.layer.querySelector('.ice-shell-crosshair-h') as HTMLElement;
      expect(parseFloat(hline.style.top)).toBeCloseTo(priceToY(c, 120, 0)!, 5);
      cross.destroy();
      stack.destroy();
    })();
  });
});

describe('createChartKeyboard', () => {
  it('方向键平移/缩放、Home 回调；输入框与修饰键不拦', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 400;
    document.body.appendChild(canvas);
    const data = Array.from({ length: 120 }, (_, i) => ({ x: `T${i + 1}`, o: 100 + i * 0.1, c: 100.5 + i * 0.1, l: 99 + i * 0.1, h: 101 + i * 0.1 }));
    const chart = createTradingChart(canvas, {
      legend: { show: false },
      animation: { enabled: false },
      xAxis: { type: 'category' },
      yAxis: { position: 'right' },
      volume: false,
      series: [{ id: 'k', type: 'candlestick', name: 'K', data }],
    });
    await chart.render();
    // 先放大一点，时间轴才有可平移的余量
    const { zoomTimeAxis } = await import('../src/index');
    zoomTimeAxis(chart, { factor: 2 });
    await chart.render();
    let home = 0;
    const kb = createChartKeyboard({
      chart: () => chart,
      zoomFactor: 1.2,
      onHome: () => home++,
      target: document,
    });
    const x0 = chart.getDomain('x').slice();
    const press = (key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      document.dispatchEvent(event);
      return event;
    };
    expect(press('ArrowRight').defaultPrevented).toBe(true);
    const x1 = chart.getDomain('x');
    expect(x1).not.toEqual(x0);
    expect(press('ArrowLeft').defaultPrevented).toBe(true);
    expect(press('ArrowUp').defaultPrevented).toBe(true);
    expect(press('+').defaultPrevented).toBe(true);
    expect(press('-').defaultPrevented).toBe(true);
    expect(press('Home').defaultPrevented).toBe(true);
    expect(home).toBe(1);
    const beforeCtrl = chart.getDomain('x').slice();
    press('ArrowRight', { ctrlKey: true });
    expect(chart.getDomain('x')).toEqual(beforeCtrl);
    // 输入框里不拦截
    const input = document.createElement('input');
    document.body.appendChild(input);
    const event = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true });
    Object.defineProperty(event, 'target', { value: input });
    document.body.dispatchEvent(event);
    expect(chart.getDomain('x')).toEqual(beforeCtrl);
    input.remove();
    kb.destroy();
    chart.destroy();
    canvas.remove();
  });
});

describe('createAxisGestures', () => {
  let host: HTMLDivElement;
  beforeEach(() => {
    host = document.createElement('div');
    host.style.width = '800px';
    document.body.appendChild(host);
  });
  afterEach(() => {
    host.remove();
  });

  it('标尺命中判定：右侧轴 ≥ plot 右缘、绘图区内返回 null；时间轴在最后一块底部', async () => {
    const stack = createPaneStack(host, [
      { id: 'price', primary: true, weight: 2, option: priceOption() },
      {
        id: 'volume',
        weight: 1,
        option: {
          legend: { show: false },
          animation: { enabled: false },
          xAxis: { type: 'category' },
          yAxis: { position: 'right' },
          series: [{ id: 'v', type: 'bar', name: 'V', data: CANDLES.map((r) => ({ x: r.x, y: r.v })) }],
        },
      },
    ], { height: 600, gap: 4, axisLabelChars: 7 });
    for (const c of stack.charts) await c.render();
    const gestures = createAxisGestures({ stack, host });
    const chart = stack.chartOf('price')!;
    const plot = plotRect(chart)!;
    const canvas = (chart as any).ice.canvasEl as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();

    // 绘图区里：不是标尺
    expect(gestures.valueAxisAt(rect.left + plot.x + plot.width / 2, rect.top + plot.y + plot.height / 2)).toBeNull();
    // 右侧轴：命中 price
    const hit = gestures.valueAxisAt(rect.left + plot.x + plot.width + 4, rect.top + plot.y + plot.height / 2);
    expect(hit?.paneId).toBe('price');
    expect(hit?.chart).toBe(chart);
    // 时间轴：最后一块绘图区下缘之下
    const vchart = stack.chartOf('volume')!;
    const vplot = plotRect(vchart)!;
    const vcanvas = (vchart as any).ice.canvasEl as HTMLCanvasElement;
    const vrect = vcanvas.getBoundingClientRect();
    const timeHit = gestures.timeAxisAt(vrect.left + vplot.x + 10, vrect.top + vplot.y + vplot.height + 4);
    expect(timeHit?.paneId).toBe('volume');
    // 时间轴横坐标必须在画布内
    expect(gestures.timeAxisAt(vrect.left - 5, vrect.top + vplot.y + vplot.height + 4)).toBeNull();

    gestures.destroy();
    stack.destroy();
  });

  it('dblclick 数值轴触发自适应（x 窗口不动）；双击时间轴回调 onResetTime', async () => {
    const stack = createPaneStack(host, [
      { id: 'price', primary: true, weight: 1, option: priceOption() },
    ], { height: 400 });
    await stack.chartOf('price')!.render();
    let resets = 0;
    const gestures = createAxisGestures({ stack, host, onResetTime: () => resets++ });
    const chart = stack.chartOf('price')!;
    const plot = plotRect(chart)!;
    const rect = (chart as any).ice.canvasEl.getBoundingClientRect();
    const xBefore = chart.getDomain('x').slice();

    const dblAxis = new MouseEvent('dblclick', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + plot.x + plot.width + 4,
      clientY: rect.top + plot.y + plot.height / 2,
    });
    host.dispatchEvent(dblAxis);
    expect(dblAxis.defaultPrevented).toBe(true);
    expect(chart.getDomain('x')).toEqual(xBefore);

    const dblTime = new MouseEvent('dblclick', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + plot.x + 10,
      clientY: rect.top + plot.y + plot.height + 4,
    });
    host.dispatchEvent(dblTime);
    expect(dblTime.defaultPrevented).toBe(true);
    expect(resets).toBe(1);
    gestures.destroy();
    stack.destroy();
  });

  it('contextmenu 在标尺上回调 hit、在绘图区不拦', async () => {
    const stack = createPaneStack(host, [
      { id: 'price', primary: true, weight: 1, option: priceOption() },
    ], { height: 400 });
    await stack.chartOf('price')!.render();
    const hits: string[] = [];
    const gestures = createAxisGestures({ stack, host, onContextMenu: (hit) => hits.push(hit.paneId) });
    const chart = stack.chartOf('price')!;
    const plot = plotRect(chart)!;
    const rect = (chart as any).ice.canvasEl.getBoundingClientRect();
    const onAxis = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + plot.x + plot.width + 4,
      clientY: rect.top + plot.y + plot.height / 2,
    });
    host.dispatchEvent(onAxis);
    expect(onAxis.defaultPrevented).toBe(true);
    expect(hits).toEqual(['price']);
    const inPlot = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + plot.x + plot.width / 2,
      clientY: rect.top + plot.y + plot.height / 2,
    });
    host.dispatchEvent(inPlot);
    expect(inPlot.defaultPrevented).toBe(false);
    gestures.destroy();
    stack.destroy();
  });
});

describe('createSeriesLegend', () => {
  it('渲染叠加系列（跳过主 K 线），按读数下标取值，点击切换显隐', async () => {
    const { canvas, chart } = mountChart();
    await chart.render();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const legend = createSeriesLegend({
      chart: () => chart,
      container,
      precision: 2,
      index: () => 4,
      xValue: () => 'D5',
    });
    // 直接给 chart option 塞一条叠加线（模拟指标叠加）
    const opt = chart.getOption() as any;
    opt.series.push({ id: 'ma5', type: 'line', name: 'MA(5)', color: '#f5a524', data: CANDLES.map((r) => ({ x: r.x, y: r.c })) });
    chart.setOption(opt);
    await chart.render();
    legend.refresh();
    const items = container.querySelectorAll('.ice-shell-legend-item');
    expect(items).toHaveLength(1);
    expect(items[0].querySelector('.ice-shell-legend-name')!.textContent).toBe('MA(5)');
    expect(items[0].querySelector('.ice-shell-legend-value')!.textContent).toBe(formatPrice(128, 2));
    (items[0] as HTMLElement).click();
    expect(chart.isSeriesSelected && typeof chart.toggleSeries).toBe('function');
    legend.destroy();
    container.remove();
    chart.destroy();
    canvas.remove();
  });

  it('图例节点按 series id 复用：数值 / 颜色原地更新、隐显态与增删跟着 option 走', async () => {
    const { canvas, chart } = mountChart();
    await chart.render();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const legend = createSeriesLegend({
      chart: () => chart,
      container,
      precision: 2,
      index: () => 4,
      xValue: () => 'D5',
    });
    const opt = chart.getOption() as any;
    opt.series.push({ id: 'ma5', type: 'line', name: 'MA(5)', color: '#f5a524', data: CANDLES.map((r) => ({ x: r.x, y: r.c })) });
    opt.series.push({ id: 'ma10', type: 'line', name: 'MA(10)', color: '#3b82f6', data: CANDLES.map((r) => ({ x: r.x, y: r.o })) });
    chart.setOption(opt);
    await chart.render();
    legend.refresh();
    const nodes = Array.from(container.querySelectorAll('.ice-shell-legend-item')) as HTMLElement[];
    expect(nodes).toHaveLength(2);
    const [ma5Node, ma10Node] = nodes;
    const valNode = ma5Node.querySelector('.ice-shell-legend-value')!;
    const swatchNode = ma5Node.querySelector('.ice-shell-legend-swatch') as HTMLElement;
    expect(valNode.textContent).toBe(formatPrice(128, 2));

    // 数值 / 颜色变了：刷新后还是同一个节点（旧实现每次 innerHTML='' 重建）
    const opt2 = chart.getOption() as any;
    const ma5 = opt2.series.find((series: any) => series.id === 'ma5');
    ma5.color = 'red';
    ma5.data = CANDLES.map((r) => ({ x: r.x, y: r.o }));
    chart.setOption(opt2);
    await chart.render();
    legend.refresh();
    expect(container.querySelectorAll('.ice-shell-legend-item')[0]).toBe(ma5Node);
    expect(container.querySelectorAll('.ice-shell-legend-item')[1]).toBe(ma10Node);
    expect(valNode.textContent).toBe(formatPrice(118, 2));
    expect(swatchNode.style.background).toMatch(/red|255,\s*0,\s*0/i);

    // 隐藏态：点击切换后同一节点加 off 类与透明度
    (ma5Node as HTMLElement).click();
    expect(ma5Node.className).toContain('off');
    expect(ma5Node.style.opacity).toBe('0.35');
    (ma5Node as HTMLElement).click();
    expect(ma5Node.className).not.toContain('off');
    expect(ma5Node.style.opacity).toBe('');

    // 删一条：另一条节点保留、顺序重排也不重建
    const opt3 = chart.getOption() as any;
    opt3.series = opt3.series.filter((series: any) => series.id !== 'ma5');
    chart.setOption(opt3);
    await chart.render();
    legend.refresh();
    expect(container.children).toHaveLength(1);
    expect(container.children[0]).toBe(ma10Node);

    // 全删：容器清空（下次出现时是新节点，不会留着旧条目）
    const opt4 = chart.getOption() as any;
    opt4.series = opt4.series.filter((series: any) => series.id === 'k');
    chart.setOption(opt4);
    await chart.render();
    legend.refresh();
    expect(container.children).toHaveLength(0);

    legend.destroy();
    container.remove();
    chart.destroy();
    canvas.remove();
  });
});
