import type { ICEChart } from '@damoqiongqiu/ice-chart';
import {
  createDrawingLayer,
  DRAWING_KINDS,
  getDrawingTool,
  listDrawingTools,
  requiredPoints,
} from '../src/drawing';
import type { DrawingLayer, DrawingKind } from '../src/drawing';
import { createTradingChart } from '../src/index';
import type { TradingChartOption } from '../src/types';

const OPTION: TradingChartOption = {
  legend: { show: false },
  animation: { enabled: false },
  xAxis: { type: 'category' },
  yAxis: { position: 'right' },
  volume: false,
  series: [
    {
      id: 'k',
      type: 'candlestick',
      name: 'K 线',
      data: [
        { x: 'D1', o: 100, c: 110, l: 95, h: 115 },
        { x: 'D2', o: 110, c: 105, l: 100, h: 118 },
        { x: 'D3', o: 105, c: 120, l: 102, h: 125 },
        { x: 'D4', o: 120, c: 118, l: 112, h: 126 },
        { x: 'D5', o: 118, c: 130, l: 116, h: 135 },
      ],
    },
  ],
};

describe('画线工具框架（N 点 / 注册表 / 撤销重做 / 样式 / 序列化 v2）', () => {
  let host: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let chart: ICEChart;
  let layer: DrawingLayer;
  let changes: number[];

  beforeEach(async () => {
    host = document.createElement('div');
    host.style.width = '800px';
    canvas = document.createElement('canvas');
    host.appendChild(canvas);
    document.body.appendChild(host);
    chart = createTradingChart(canvas, OPTION);
    await chart.render();
    changes = [];
    layer = createDrawingLayer(chart, { onChange: (items) => changes.push(items.length) });
  });

  afterEach(() => {
    layer.destroy();
    chart.destroy();
    host.remove();
  });

  const svgOf = () => host.querySelector('svg[data-role="drawing-layer"]') as SVGSVGElement;

  it('工具注册表：16 个内置工具，锚点数正确', () => {
    expect(listDrawingTools().length).toBeGreaterThanOrEqual(16);
    for (const kind of DRAWING_KINDS) expect(getDrawingTool(kind)).toBeTruthy();
    expect(requiredPoints('hline')).toBe(1);
    expect(requiredPoints('hline_ray')).toBe(1);
    expect(requiredPoints('crossline')).toBe(1);
    expect(requiredPoints('text')).toBe(1);
    expect(requiredPoints('trend')).toBe(2);
    expect(requiredPoints('ray')).toBe(2);
    expect(requiredPoints('extended')).toBe(2);
    expect(requiredPoints('fib')).toBe(2);
    expect(requiredPoints('measure')).toBe(2);
    expect(requiredPoints('channel')).toBe(3);
    expect(requiredPoints('fib_ext')).toBe(3);
    expect(requiredPoints('position')).toBe(3);
    expect(requiredPoints('unknown-kind')).toBe(0);
  });

  it('两点 / 一点工具：射线与延长线裁到绘图区，文字与箭头生效', () => {
    const plot = chart.layout.plot;
    const ray = layer.add({ kind: 'ray', points: [{ x: 'D1', y: 100 }, { x: 'D2', y: 110 }] })!;
    const ext = layer.add({ kind: 'extended', points: [{ x: 'D1', y: 100 }, { x: 'D2', y: 110 }] })!;
    const arrow = layer.add({ kind: 'arrow', points: [{ x: 'D1', y: 100 }, { x: 'D3', y: 120 }] })!;
    const textItem = layer.add({ kind: 'text', points: [{ x: 'D2', y: 108 }] })!;
    const ellipse = layer.add({ kind: 'ellipse', points: [{ x: 'D1', y: 100 }, { x: 'D4', y: 120 }] })!;
    const cross = layer.add({ kind: 'crossline', points: [{ x: 'D3', y: 110 }] })!;
    expect(ray && ext && arrow && textItem && ellipse && cross).toBeTruthy();
    expect(svgOf().querySelectorAll('line').length).toBe(5); // 射线 + 延长线 + 箭头 + 十字线×2
    expect(svgOf().querySelectorAll('path').length).toBeGreaterThanOrEqual(1);
    expect(svgOf().querySelectorAll('ellipse')).toHaveLength(1);
    expect(svgOf().querySelectorAll('text')).toHaveLength(1);
    expect(svgOf().querySelector('text')!.textContent).toBe('文字');
    // 延长线两端都在绘图区内
    const extEls = Array.from(svgOf().querySelectorAll('line')).filter((el) => el.dataset.drawingId === ext.id);
    expect(extEls.length).toBe(1);
    for (const el of extEls) {
      expect(Number(el.getAttribute('x1'))).toBeGreaterThanOrEqual(plot.x - 0.001);
      expect(Number(el.getAttribute('x2'))).toBeLessThanOrEqual(plot.x + plot.width + 0.001);
    }
  });

  it('三点工具：平行通道（边线 + 填充）、斐波那契扩展、多空仓位（两块色区）', () => {
    const channel = layer.add({ kind: 'channel', points: [{ x: 'D1', y: 100 }, { x: 'D3', y: 120 }, { x: 'D2', y: 100 }] })!;
    const fibExt = layer.add({ kind: 'fib_ext', points: [{ x: 'D1', y: 100 }, { x: 'D2', y: 120 }, { x: 'D3', y: 110 }] })!;
    const position = layer.add({ kind: 'position', points: [{ x: 'D1', y: 110 }, { x: 'D3', y: 100 }, { x: 'D4', y: 125 }] })!;
    expect(channel && fibExt && position).toBeTruthy();
    expect(svgOf().querySelectorAll('path[fill]:not([fill="none"])').length).toBeGreaterThanOrEqual(1); // 通道填充
    expect(svgOf().querySelectorAll('rect').length).toBeGreaterThanOrEqual(2);
    const texts = Array.from(svgOf().querySelectorAll('text')).map((node) => node.textContent || '');
    expect(texts.some((text) => text.includes('1.618'))).toBe(true);
    expect(texts).toEqual(expect.arrayContaining(['目标', '止损', '入场']));
  });

  it('斐波那契回撤：7 档水平线与比例/价格标签；测量：涨跌幅 + 根数', () => {
    const fib = layer.add({ kind: 'fib', points: [{ x: 'D1', y: 100 }, { x: 'D5', y: 120 }] })!;
    const measure = layer.add({ kind: 'measure', points: [{ x: 'D1', y: 100 }, { x: 'D5', y: 120 }] })!;
    expect(fib && measure).toBeTruthy();
    const texts = Array.from(svgOf().querySelectorAll('text')).map((node) => node.textContent || '');
    for (const ratio of ['0', '0.236', '0.382', '0.5', '0.618', '0.786', '1']) {
      expect(texts.some((text) => text.startsWith(`${ratio} (`))).toBe(true);
    }
    expect(texts.some((text) => text.includes('%') && text.includes('4 根'))).toBe(true);
  });

  it('三点工具交互模式：点三下才成形，画完自动退出模式', () => {
    const plot = chart.layout.plot;
    layer.setMode('position');
    expect(layer.mode()).toBe('position');
    const scaleX = chart.norm.xAxis.scale!;
    const scaleY = chart.norm.yAxes[0].scale!;
    const points: Array<[string, number]> = [
      ['D1', 110],
      ['D2', 100],
      ['D4', 125],
    ];
    for (const [x, y] of points) {
      const event = new Event('pointerdown', { bubbles: true, cancelable: true }) as any;
      event.clientX = plot.x + scaleX.map(x);
      event.clientY = plot.y + scaleY.map(y);
      event.pointerId = 1;
      svgOf().dispatchEvent(event);
    }
    const list = layer.list();
    expect(list).toHaveLength(1);
    expect(list[0].kind).toBe('position');
    expect(list[0].points).toHaveLength(3);
    expect(layer.mode()).toBeNull();
    expect(svgOf().querySelectorAll('circle').length).toBe(3); // 选中态三个锚点
  });

  it('撤销 / 重做：增删都可回退，新操作清空重做栈', () => {
    const a = layer.add({ kind: 'hline', points: [{ x: 'D1', y: 100 }] })!;
    const b = layer.add({ kind: 'vline', points: [{ x: 'D2', y: 100 }] })!;
    expect(layer.canUndo()).toBe(true);
    expect(layer.canRedo()).toBe(false);
    expect(layer.undo()).toBe(true);
    expect(layer.list().map((d) => d.id)).toEqual([a.id]);
    expect(layer.canRedo()).toBe(true);
    expect(layer.redo()).toBe(true);
    expect(layer.list().map((d) => d.id)).toEqual([a.id, b.id]);
    layer.undo();
    layer.remove(a.id);
    expect(layer.canRedo()).toBe(false);
    expect(layer.list()).toEqual([]);
    expect(layer.undo()).toBe(true);
    expect(layer.list().map((d) => d.id)).toEqual([a.id]);
    expect(changes.length).toBeGreaterThan(0);
  });

  it('样式 / 文本 / 隐藏 / 锁定', () => {
    const textItem = layer.add({ kind: 'text', points: [{ x: 'D2', y: 108 }] })!;
    expect(layer.update(textItem.id, { text: '入场点' })).toBe(true);
    expect(svgOf().querySelector('text')!.textContent).toBe('入场点');

    const line = layer.add({ kind: 'trend', points: [{ x: 'D1', y: 100 }, { x: 'D3', y: 120 }] })!;
    expect(layer.update(line.id, { style: { color: '#ff0000', lineWidth: 3, lineDash: [6, 2] } })).toBe(true);
    const el = svgOf().querySelector(`[data-drawing-id="${line.id}"]`)!;
    expect(el.getAttribute('stroke')).toBe('#ff0000');
    expect(el.getAttribute('stroke-width')).toBe('3');
    expect(el.getAttribute('stroke-dasharray')).toBe('6 2');

    expect(layer.update(line.id, { locked: true })).toBe(true);
    expect(layer.update(line.id, { points: [{ x: 'D2', y: 100 }, { x: 'D4', y: 110 }] })).toBe(false);
    expect(layer.update(line.id, { hidden: true })).toBe(true);
    expect(svgOf().querySelector(`[data-drawing-id="${line.id}"]`)).toBeNull();
    expect(layer.update(line.id, { hidden: false, locked: false })).toBe(true);
    expect(svgOf().querySelector(`[data-drawing-id="${line.id}"]`)).not.toBeNull();
    expect(layer.update('nope', { hidden: true })).toBe(false);
  });

  it('序列化 v2 往返；v1 数组与非法项迁移', () => {
    layer.add({ kind: 'fib', points: [{ x: 'D1', y: 100 }, { x: 'D4', y: 120 }] });
    layer.add({ kind: 'text', text: '标注', points: [{ x: 'D2', y: 110 }] });
    const doc = layer.serialize();
    expect(doc.version).toBe(2);
    expect(doc.items).toHaveLength(2);

    layer.clear();
    layer.load(JSON.parse(JSON.stringify(doc)));
    expect(layer.serialize()).toEqual(doc);

    // v1 数组（无 style / locked / hidden）+ 非法项被丢弃
    layer.load([
      { id: 'a', kind: 'hline', points: [{ x: 'D1', y: 100 }] } as any,
      { id: 'bad', kind: 'trend', points: [{ x: 'D1', y: 100 }] } as any,
      { id: 'unknown', kind: 'whatever', points: [] } as any,
    ]);
    expect(layer.list().map((d) => d.id)).toEqual(['a']);
    // 文本工具缺 text 时补默认文案
    layer.load({ version: 2, items: [{ id: 't', kind: 'text', points: [{ x: 'D1', y: 100 }] } as any] });
    expect(layer.list()[0].text).toBe('文字');
  });

  it('拖拽结束才入历史（一次拖动 = 一步撤销）', () => {
    const plot = chart.layout.plot;
    const line = layer.add({ kind: 'trend', points: [{ x: 'D1', y: 100 }, { x: 'D3', y: 120 }] })!;
    const before = layer.list()[0].points.map((p) => ({ ...p }));
    // 拖第一个锚点（D1 / 100）
    const scaleX = chart.norm.xAxis.scale!;
    const scaleY = chart.norm.yAxes[0].scale!;
    const anchor = svgOf().querySelector(`[data-drawing-id="${line.id}"][data-point-index="0"]`) as SVGCircleElement;
    expect(anchor).toBeTruthy();
    const fire = (target: EventTarget, type: string, x: number, y: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true }) as any;
      event.clientX = plot.x + scaleX.map(x);
      event.clientY = plot.y + scaleY.map(y);
      event.pointerId = 1;
      target.dispatchEvent(event);
    };
    fire(anchor, 'pointerdown', 'D1', 100);
    fire(svgOf(), 'pointermove', 'D2', 110);
    fire(svgOf(), 'pointerup', 'D2', 110);
    const moved = layer.list()[0].points[0];
    expect(moved.x).toBe('D2');
    expect(moved.y).not.toBeCloseTo(before[0].y, 4);
    expect(layer.undo()).toBe(true);
    expect(layer.list()[0].points[0]).toEqual(before[0]);
  });
});
