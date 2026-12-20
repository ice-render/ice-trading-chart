import type { ICEChart } from '@damoqiongqiu/ice-chart';
import {
  createTradeLayer,
  createTradeTape,
  createTradingChart,
  estimatedMargin,
  liquidationPrice,
  positionMargin,
  positionRoe,
  priceToY,
  snapToTick,
  unrealizedPnl,
} from '../src/index';
import type { BrokerAdapter, TradeLayerHandle, TradeTapeHandle, TradingChartOption } from '../src/index';

const CANDLES = [
  { x: 'D1', o: 100, c: 102, l: 99, h: 103 },
  { x: 'D2', o: 102, c: 105, l: 101, h: 106 },
  { x: 'D3', o: 105, c: 104, l: 103, h: 108 },
  { x: 'D4', o: 104, c: 110, l: 103, h: 112 },
  { x: 'D5', o: 110, c: 108, l: 106, h: 113 },
];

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

describe('仓位 / 保证金 / 强平纯函数', () => {
  const long = { side: 'long' as const, entryPrice: 100, size: 2, leverage: 10 };
  const short = { side: 'short' as const, entryPrice: 100, size: 2, leverage: 10 };

  it('unrealizedPnl：多空方向相反', () => {
    expect(unrealizedPnl(long, 110)).toBe(20);
    expect(unrealizedPnl(long, 90)).toBe(-20);
    expect(unrealizedPnl(short, 90)).toBe(20);
    expect(unrealizedPnl(short, 110)).toBe(-20);
  });

  it('positionMargin / positionRoe / estimatedMargin', () => {
    expect(positionMargin(long)).toBeCloseTo(20, 8); // 100×2/10
    expect(positionMargin(long, 5)).toBeCloseTo(40, 8);
    expect(positionMargin({ side: 'long', entryPrice: 100, size: 2 })).toBe(200);
    expect(positionRoe(long, 110)).toBeCloseTo(100, 8); // pnl 20 / margin 20
    expect(estimatedMargin(40000, 0.5, 20)).toBeCloseTo(1000, 8);
    expect(estimatedMargin(100, 1, 0)).toBe(100);
  });

  it('liquidationPrice：多低于开仓、空高于开仓；mmr 影响', () => {
    const longLiq = liquidationPrice(long);
    const shortLiq = liquidationPrice(short);
    expect(longLiq).toBeCloseTo(100 * (1 - 0.1 + 0.005), 8);
    expect(shortLiq).toBeCloseTo(100 * (1 + 0.1 - 0.005), 8);
    expect(longLiq).toBeLessThan(100);
    expect(shortLiq).toBeGreaterThan(100);
    expect(liquidationPrice(long, 0.01)).toBeGreaterThan(longLiq);
  });

  it('snapToTick：按最小变动价位取整并处理小数位', () => {
    expect(snapToTick(101.26, 0.5)).toBe(101.5);
    expect(snapToTick(101.24, 0.5)).toBe(101);
    expect(snapToTick(0.12345, 0.0001)).toBe(0.1235);
    expect(snapToTick(101.26)).toBe(101.26);
    expect(snapToTick(101.26, 0)).toBe(101.26);
  });
});

describe('图表交易层（createTradeLayer）', () => {
  let canvas: HTMLCanvasElement;
  let chart: ICEChart;
  let layer: TradeLayerHandle | null = null;
  let adapter: BrokerAdapter;
  const actions: any[] = [];

  beforeEach(async () => {
    canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 400;
    document.body.appendChild(canvas);
    chart = createTradingChart(canvas, makeOption());
    await chart.render();
    adapter = {
      modifyOrder: jest.fn(),
      modifyPosition: jest.fn(),
    };
    actions.length = 0;
    layer = createTradeLayer({
      chart: () => chart,
      adapter,
      tickSize: 0.5,
      upColor: '#0ecb81',
      downColor: '#f6465d',
      onAction: (action) => actions.push(action),
    });
  });

  afterEach(() => {
    if (layer) layer.destroy();
    layer = null;
    chart.destroy();
    canvas.remove();
  });

  it('setData 渲染订单线 / 持仓线 / 止盈止损线 / 成交标记；成交与已撤订单忽略', () => {
    layer!.setData({
      orders: [
        { id: 'o1', side: 'buy', type: 'limit', price: 110, size: 2 },
        { id: 'o2', side: 'sell', price: 120, size: 1 },
        { id: 'o3', side: 'buy', price: 100, size: 1, status: 'filled' },
        { id: 'o4', side: 'buy', type: 'market', price: 0, size: 1 },
      ],
      positions: [{ id: 'p1', side: 'long', entryPrice: 105, size: 1, stopPrice: 100, takeProfitPrice: 125 }],
      fills: [{ side: 'buy', price: 106, size: 1 }],
    });
    const lines = layer!.lines();
    expect(lines.filter((l) => l.kind === 'order').map((l) => l.id)).toEqual(['o1', 'o2']);
    expect(lines.map((l) => l.kind)).toEqual(expect.arrayContaining(['order', 'position', 'stop', 'take-profit']));
    expect(lines.find((l) => l.kind === 'order' && l.id === 'o1')!.label).toContain('买');
    expect(lines.find((l) => l.kind === 'stop')!.label).toContain('止损');
    expect(layer!.layer.querySelectorAll('.ice-trade-line').length).toBe(5);
    expect(layer!.layer.querySelectorAll('.ice-trade-fill').length).toBe(1);

    const buyLine = layer!.layer.querySelector('[data-trade-key="order:o1:price"]') as HTMLElement;
    expect(['#0ecb81', 'rgb(14, 203, 129)']).toContain(buyLine.style.borderTopColor);
    const sellLine = layer!.layer.querySelector('[data-trade-key="order:o2:price"]') as HTMLElement;
    expect(['#f6465d', 'rgb(246, 70, 93)']).toContain(sellLine.style.borderTopColor);
    expect(parseFloat(buyLine.style.top)).toBeCloseTo(priceToY(chart, 110, 0)!, 5);
  });

  it('拖订单线改价：吸附 tick → adapter.modifyOrder + onAction', () => {
    layer!.setData({ orders: [{ id: 'o1', side: 'buy', price: 110, size: 2 }] });
    const el = layer!.layer.querySelector('[data-trade-key="order:o1:price"]') as HTMLElement;
    const down = new Event('pointerdown', { bubbles: true, cancelable: true }) as any;
    down.clientX = 100;
    down.clientY = priceToY(chart, 110, 0);
    down.pointerId = 1;
    el.dispatchEvent(down);

    const targetY = priceToY(chart, 116.3, 0)!;
    const move = new Event('pointermove') as any;
    move.clientY = targetY;
    window.dispatchEvent(move);
    window.dispatchEvent(new Event('pointerup'));

    expect(adapter.modifyOrder).toHaveBeenCalledTimes(1);
    const [id, patch] = (adapter.modifyOrder as jest.Mock).mock.calls[0];
    expect(id).toBe('o1');
    expect(patch.price).toBeCloseTo(116.5, 1); // 吸附到 0.5
    expect(actions[0]).toMatchObject({ type: 'modify-order', id: 'o1', field: 'price' });
    expect(layer!.lines()[0].price).toBeCloseTo(116.5, 1);
  });

  it('拖止损线：adapter.modifyPosition({ stopPrice })；拖回原价不调适配器', () => {
    layer!.setData({ positions: [{ id: 'p1', side: 'long', entryPrice: 105, size: 1, stopPrice: 100, takeProfitPrice: 125 }] });
    const stop = layer!.layer.querySelector('[data-trade-key="stop:p1:stopPrice"]') as HTMLElement;
    const startDrag = () => {
      const down = new Event('pointerdown', { bubbles: true, cancelable: true }) as any;
      down.clientX = 90;
      down.clientY = priceToY(chart, 100, 0);
      down.pointerId = 1;
      stop.dispatchEvent(down);
    };
    startDrag();
    const move = new Event('pointermove') as any;
    move.clientY = priceToY(chart, 98, 0);
    window.dispatchEvent(move);
    window.dispatchEvent(new Event('pointerup'));
    expect(adapter.modifyPosition).toHaveBeenCalledWith('p1', { stopPrice: 98 });
    expect(actions[0]).toMatchObject({ type: 'modify-position', id: 'p1', field: 'stopPrice' });

    // 拖回原价：不触发
    const calls = (adapter.modifyPosition as jest.Mock).mock.calls.length;
    startDrag();
    window.dispatchEvent(new Event('pointerup'));
    expect((adapter.modifyPosition as jest.Mock).mock.calls.length).toBe(calls);
  });

  it('removeOrder / removePosition / setFills / destroy', () => {
    layer!.setData({
      orders: [{ id: 'o1', side: 'buy', price: 110, size: 2 }],
      positions: [{ id: 'p1', side: 'short', entryPrice: 108, size: 1, takeProfitPrice: 100 }],
    });
    layer!.removeOrder('o1');
    expect(layer!.lines().some((l) => l.kind === 'order')).toBe(false);
    layer!.removePosition('p1');
    expect(layer!.lines()).toEqual([]);
    layer!.setFills([
      { side: 'buy', price: 105, size: 1 },
      { side: 'sell', price: 107, size: 1 },
    ]);
    expect(layer!.layer.querySelectorAll('.ice-trade-fill').length).toBe(2);
    layer!.destroy();
    layer = null;
    expect(canvas.parentElement!.querySelector('.ice-shell-trade-layer')).toBeNull();
  });
});

describe('逐笔成交（createTradeTape）', () => {
  let host: HTMLDivElement;
  let tape: TradeTapeHandle | null = null;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    if (tape) tape.destroy();
    tape = null;
    host.remove();
  });

  it('push 新数据在最前、按侧着色、超过上限裁掉最旧', () => {
    tape = createTradeTape({ container: host, maxRows: 2, precision: 2, upColor: '#0ecb81', downColor: '#f6465d', timezone: 'UTC' });
    tape.push({ side: 'buy', price: 100.5, size: 1.2, at: Date.UTC(2026, 11, 20, 10, 0, 1) });
    tape.push({ side: 'sell', price: 99, size: 3, at: Date.UTC(2026, 11, 20, 10, 0, 2) });
    tape.push({ side: 'buy', price: 101, size: 0.5 });
    expect(tape.list()).toHaveLength(2);
    expect(tape.list()[0].price).toBe(101);
    const rows = host.querySelectorAll('.ice-trade-tape-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('101.00');
    expect(rows[1].textContent).toContain('99.00');
    expect(['#f6465d', 'rgb(246, 70, 93)']).toContain((rows[1].children[0] as HTMLElement).style.color);

    tape.clear();
    expect(tape.list()).toEqual([]);
    expect(host.querySelectorAll('.ice-trade-tape-row')).toHaveLength(0);

    tape.setData([
      { side: 'buy', price: 10, size: 1 },
      { side: 'sell', price: 9, size: 2 },
    ]);
    expect(tape.list().map((f) => f.price)).toEqual([10, 9]);
    expect(host.querySelectorAll('.ice-trade-tape-row')).toHaveLength(2);
    tape.destroy();
    tape = null;
    expect(host.querySelector('.ice-trade-tape')).toBeNull();
  });
});
