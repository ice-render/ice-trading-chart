import type { ICEChart } from '@damoqiongqiu/ice-chart';
import { formatPrice } from './format';
import { formatMarketTime } from './time';
import { plotRect, priceToY, yToPrice } from './project';
import { createChartSurface } from './shell/surface';

/**
 * 交易执行层：仓位/保证金/强平的纯函数、Broker 适配器契约、图表上的
 * 订单线 / 持仓线 / 止盈止损线（可拖价格 → 调适配器改单）、逐笔成交组件。
 *
 * 这里**不含撮合与账户业务**：所有改动都以适配器调用（`modifyOrder / modifyPosition`）的形式外抛。
 */

export type OrderSide = 'buy' | 'sell';
export type OrderType = 'limit' | 'market';
export type OrderStatus = 'open' | 'filled' | 'canceled' | 'rejected';

export interface TradeOrder {
  id: string;
  symbol?: string;
  side: OrderSide;
  type?: OrderType;
  price: number;
  size: number;
  status?: OrderStatus;
  reduceOnly?: boolean;
}

export interface TradePosition {
  id?: string;
  symbol?: string;
  side: 'long' | 'short';
  entryPrice: number;
  size: number;
  leverage?: number;
  stopPrice?: number;
  takeProfitPrice?: number;
}

export interface TradeFill {
  id?: string;
  side: OrderSide;
  price: number;
  size: number;
  /** 毫秒时间戳或可解析时间串。 */
  at?: number | string;
}

/** Broker 适配器契约（所有方法可选：只实现需要的那几个即可）。 */
export interface BrokerAdapter {
  placeOrder?(order: TradeOrder): void | Promise<unknown>;
  modifyOrder?(orderId: string, patch: { price?: number; size?: number }): void | Promise<unknown>;
  cancelOrder?(orderId: string): void | Promise<unknown>;
  closePosition?(positionId: string, size?: number): void | Promise<unknown>;
  modifyPosition?(positionId: string, patch: { stopPrice?: number; takeProfitPrice?: number }): void | Promise<unknown>;
}

export interface BrokerSnapshot {
  orders?: TradeOrder[];
  positions?: TradePosition[];
  fills?: TradeFill[];
}

// ---- 仓位 / 保证金 / 强平 纯函数 -----------------------------------------------------------

/** 未实现盈亏：多 = (mark − entry) × size；空 = (entry − mark) × size。 */
export function unrealizedPnl(position: TradePosition, markPrice: number): number {
  const diff = position.side === 'long' ? markPrice - position.entryPrice : position.entryPrice - markPrice;
  return diff * position.size;
}

/** 开仓保证金 = 开仓价 × 数量 ÷ 杠杆（杠杆默认 1）。 */
export function positionMargin(position: TradePosition, leverage?: number): number {
  const lev = leverage && leverage > 0 ? leverage : position.leverage && position.leverage > 0 ? position.leverage : 1;
  return (position.entryPrice * position.size) / lev;
}

/** 仓位收益率 ROE（%）= 未实现盈亏 ÷ 保证金 × 100。 */
export function positionRoe(position: TradePosition, markPrice: number, leverage?: number): number {
  const margin = positionMargin(position, leverage);
  return margin > 0 ? (unrealizedPnl(position, markPrice) / margin) * 100 : 0;
}

/**
 * 逐仓强平价（简化口径，忽略资金费率与阶梯维持保证金）：
 * 多 = entry × (1 − 1/lev + mmr)；空 = entry × (1 + 1/lev − mmr)。
 */
export function liquidationPrice(position: TradePosition, maintenanceMarginRate = 0.005, leverage?: number): number {
  const lev = leverage && leverage > 0 ? leverage : position.leverage && position.leverage > 0 ? position.leverage : 1;
  if (position.side === 'long') return position.entryPrice * (1 - 1 / lev + maintenanceMarginRate);
  return position.entryPrice * (1 + 1 / lev - maintenanceMarginRate);
}

/** 按价格与数量估算开仓保证金。 */
export function estimatedMargin(price: number, size: number, leverage = 1): number {
  const lev = leverage > 0 ? leverage : 1;
  return (price * size) / lev;
}

/** 把价格吸附到最小变动价位。 */
export function snapToTick(price: number, tickSize?: number): number {
  if (!tickSize || tickSize <= 0) return price;
  const steps = Math.round(price / tickSize);
  const decimals = Math.max(0, Math.min(12, Math.ceil(-Math.log10(tickSize))));
  return Number((steps * tickSize).toFixed(decimals));
}

// ---- 图表交易层 --------------------------------------------------------------------------

export type TradeLineKind = 'order' | 'position' | 'stop' | 'take-profit';

export interface TradeLineInfo {
  kind: TradeLineKind;
  id: string;
  price: number;
  label: string;
}

export interface TradeLayerAction {
  type: 'modify-order' | 'modify-position';
  id: string;
  price: number;
  field?: 'price' | 'stopPrice' | 'takeProfitPrice';
}

export interface TradeLayerOptions {
  chart: () => ICEChart | null;
  adapter?: BrokerAdapter;
  tickSize?: number;
  upColor?: string | (() => string);
  downColor?: string | (() => string);
  parent?: HTMLElement | null;
  /** 是否允许拖线改价（默认 true）。 */
  draggable?: boolean;
  precision?: number;
  onAction?: (action: TradeLayerAction) => void;
}

export interface TradeLayerHandle {
  readonly layer: HTMLDivElement;
  setData(snapshot: BrokerSnapshot): void;
  upsertOrder(order: TradeOrder): void;
  removeOrder(id: string): void;
  upsertPosition(position: TradePosition): void;
  removePosition(id: string): void;
  setFills(fills: TradeFill[]): void;
  refresh(): void;
  lines(): TradeLineInfo[];
  destroy(): void;
}

interface ManagedLine {
  key: string;
  kind: TradeLineKind;
  id: string;
  price: number;
  label: string;
  color: string;
  model: TradeOrder | TradePosition | null;
  field: 'price' | 'stopPrice' | 'takeProfitPrice';
  element?: HTMLDivElement;
  tag?: HTMLDivElement;
  fillMarker?: boolean;
}

const resolveColor = (value: string | (() => string) | undefined, fallback: string): string => {
  if (typeof value === 'function') return value();
  return value || fallback;
};

function positionId(position: TradePosition): string {
  return position.id || `${position.symbol || 'pos'}:${position.side}`;
}

export function createTradeLayer(options: TradeLayerOptions): TradeLayerHandle {
  const surface = createChartSurface(options.chart, { className: 'ice-shell-trade-layer', parent: options.parent, zIndex: 5, interactive: true });
  surface.layer.style.pointerEvents = 'none';
  const precision = options.precision;
  const draggable = options.draggable !== false;
  const managed = new Map<string, ManagedLine>();
  const fills: TradeFill[] = [];

  const colorOf = (line: ManagedLine): string => {
    if (line.kind === 'stop') return '#f6465d';
    if (line.kind === 'take-profit') return '#0ecb81';
    if (line.kind === 'order') {
      const order = line.model as TradeOrder;
      return order && order.side === 'sell' ? resolveColor(options.downColor, '#f6465d') : resolveColor(options.upColor, '#0ecb81');
    }
    const position = line.model as TradePosition;
    return position && position.side === 'short' ? resolveColor(options.downColor, '#f6465d') : resolveColor(options.upColor, '#0ecb81');
  };

  const ensureElement = (line: ManagedLine) => {
    if (line.element) return;
    const el = document.createElement('div');
    el.className = `ice-trade-line ice-trade-${line.kind}`;
    el.dataset.tradeKey = line.key;
    el.style.position = 'absolute';
    el.style.height = '0';
    el.style.borderTop = '1px dashed #999';
    el.style.pointerEvents = draggable ? 'auto' : 'none';
    el.style.cursor = draggable ? 'ns-resize' : 'default';
    const tag = document.createElement('div');
    tag.className = 'ice-trade-tag';
    tag.style.position = 'absolute';
    tag.style.right = '2px';
    tag.style.transform = 'translateY(-50%)';
    tag.style.padding = '0 4px';
    tag.style.height = '16px';
    tag.style.lineHeight = '16px';
    tag.style.font = '10px/16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    tag.style.color = '#fff';
    tag.style.borderRadius = '2px';
    tag.style.whiteSpace = 'nowrap';
    tag.style.pointerEvents = 'none';
    el.appendChild(tag);
    el.addEventListener('pointerdown', (event) => beginDrag(line, event));
    surface.layer.appendChild(el);
    line.element = el;
    line.tag = tag;
  };

  const removeElement = (line: ManagedLine) => {
    if (line.element && line.element.parentNode) line.element.parentNode.removeChild(line.element);
    line.element = undefined;
    line.tag = undefined;
  };

  let drag: { line: ManagedLine; startPrice: number; currentPrice: number; canvasTop: number; pointerId?: number } | null = null;

  const onPointerMove = (event: PointerEvent) => {
    if (!drag) return;
    const chart = options.chart();
    if (!chart) return;
    const localY = event.clientY - drag.canvasTop;
    const raw = yToPrice(chart, localY, 0);
    if (raw === null || !isFinite(raw)) return;
    drag.currentPrice = snapToTick(raw, options.tickSize);
    drag.line.price = drag.currentPrice;
    refresh();
  };

  const onPointerUp = () => {
    if (!drag) return;
    const { line, startPrice, currentPrice } = drag;
    drag = null;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    if (currentPrice === startPrice) {
      refresh();
      return;
    }
    line.price = currentPrice;
    if (line.kind === 'order') {
      const order = line.model as TradeOrder;
      order.price = currentPrice;
      if (options.adapter && options.adapter.modifyOrder) options.adapter.modifyOrder(order.id, { price: currentPrice });
      if (options.onAction) options.onAction({ type: 'modify-order', id: order.id, price: currentPrice, field: 'price' });
    } else if (line.kind === 'position' || line.kind === 'stop' || line.kind === 'take-profit') {
      const position = line.model as TradePosition;
      if (line.field === 'stopPrice') position.stopPrice = currentPrice;
      else if (line.field === 'takeProfitPrice') position.takeProfitPrice = currentPrice;
      const patch = line.field === 'stopPrice' ? { stopPrice: currentPrice } : line.field === 'takeProfitPrice' ? { takeProfitPrice: currentPrice } : {};
      if (options.adapter && options.adapter.modifyPosition && line.field !== 'price') {
        options.adapter.modifyPosition(positionId(position), patch);
      }
      if (options.onAction && line.field !== 'price') {
        options.onAction({ type: 'modify-position', id: positionId(position), price: currentPrice, field: line.field });
      }
    }
    refresh();
  };

  const beginDrag = (line: ManagedLine, event: PointerEvent) => {
    if (!draggable || !line.element) return;
    const chart = options.chart();
    if (!chart) return;
    const canvas = (chart as any).ice && (chart as any).ice.canvasEl;
    if (!canvas) return;
    event.preventDefault();
    event.stopPropagation();
    if (typeof (line.element as any).setPointerCapture === 'function' && event.pointerId !== undefined) {
      try {
        (line.element as any).setPointerCapture(event.pointerId);
      } catch (error) {
        void error;
      }
    }
    drag = {
      line,
      startPrice: line.price,
      currentPrice: line.price,
      canvasTop: canvas.getBoundingClientRect().top,
      pointerId: event.pointerId,
    };
    window.addEventListener('pointermove', onPointerMove as EventListener);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const refresh = () => {
    const box = surface.refresh();
    const chart = options.chart();
    const plot = chart ? plotRect(chart) : null;
    if (!chart || !plot) {
      for (const line of managed.values()) {
        if (line.element) line.element.style.display = 'none';
      }
      return;
    }
    // 清理已删除的行元素
    for (const [key, line] of managed) {
      if (line.element && !line.element.isConnected) {
        line.element = undefined;
      }
      if (!line.element && line.price > 0) ensureElement(line);
      if (!line.element) continue;
      const y = priceToY(chart, line.price, 0);
      if (y === null || !isFinite(y)) {
        line.element.style.display = 'none';
        continue;
      }
      const visible = y >= plot.y - 1 && y <= plot.y + plot.height + 1;
      const pinned = Math.min(Math.max(y, plot.y), plot.y + plot.height);
      const color = colorOf(line);
      line.element.style.display = visible ? 'block' : 'none';
      line.element.style.left = `${plot.x}px`;
      line.element.style.width = `${plot.width}px`;
      line.element.style.top = `${y}px`;
      line.element.style.borderTopColor = color;
      if (line.element.style.display === 'none') delete line.element.dataset.visibleKey;
      if (line.tag) {
        line.tag.style.top = `${pinned - y}px`;
        line.tag.style.background = color;
        line.tag.textContent = line.label;
      }
      void box;
    }
    // 成交标记：右缘的小三角
    for (const marker of Array.from(surface.layer.querySelectorAll('.ice-trade-fill'))) marker.remove();
    for (const fill of fills) {
      const y = priceToY(chart, fill.price, 0);
      if (y === null || y < plot.y || y > plot.y + plot.height) continue;
      const node = document.createElement('div');
      node.className = 'ice-trade-fill';
      node.style.position = 'absolute';
      node.style.left = `${plot.x + plot.width - 8}px`;
      node.style.top = `${y - 4}px`;
      node.style.width = '0';
      node.style.height = '0';
      node.style.borderTop = '4px solid transparent';
      node.style.borderBottom = '4px solid transparent';
      node.style.borderRight = `7px solid ${fill.side === 'buy' ? resolveColor(options.upColor, '#0ecb81') : resolveColor(options.downColor, '#f6465d')}`;
      node.style.pointerEvents = 'none';
      surface.layer.appendChild(node);
    }
  };

  const addLine = (line: Omit<ManagedLine, 'key' | 'color'> & { key?: string }): ManagedLine => {
    const key = line.key || `${line.kind}:${line.id}:${line.field}`;
    const item: ManagedLine = { ...line, key, color: '' };
    managed.set(key, item);
    ensureElement(item);
    return item;
  };

  const removeById = (kindPredicate: (line: ManagedLine) => boolean) => {
    for (const [key, line] of Array.from(managed.entries())) {
      if (!kindPredicate(line)) continue;
      removeElement(line);
      managed.delete(key);
    }
  };

  const upsertOrder = (order: TradeOrder) => {
    const existing = managed.get(`order:${order.id}:price`);
    if (existing) {
      existing.price = order.price;
      existing.model = { ...order };
      existing.label = `${order.side === 'buy' ? '买' : '卖'} ${formatPrice(order.price, precision)} · ${order.size}`;
      return;
    }
    if ((order.status && order.status !== 'open') || (order.type === 'market' && !order.price) || !(order.price > 0)) return;
    addLine({
      kind: 'order',
      id: order.id,
      price: order.price,
      label: `${order.side === 'buy' ? '买' : '卖'} ${formatPrice(order.price, precision)} · ${order.size}`,
      model: { ...order },
      field: 'price',
    });
  };

  const removeOrder = (id: string) => {
    removeById((line) => line.kind === 'order' && line.id === id);
  };

  const upsertPosition = (position: TradePosition) => {
    const id = positionId(position);
    const pnl = 0;
    const entryLabel = `${position.side === 'long' ? '多' : '空'} ${formatPrice(position.entryPrice, precision)} · ${position.size}`;
    const insert = (kind: TradeLineKind, price: number | undefined, field: ManagedLine['field'], labelPrefix: string) => {
      if (!(typeof price === 'number' && price > 0)) return;
      const key = `${kind}:${id}:${field}`;
      const existing = managed.get(key);
      if (existing) {
        existing.price = price;
        existing.model = { ...position };
        existing.label = `${labelPrefix} ${formatPrice(price, precision)}`;
        return;
      }
      addLine({
        kind,
        id,
        key,
        price,
        label: `${labelPrefix} ${formatPrice(price, precision)}`,
        model: { ...position },
        field,
      });
    };
    insert('position', position.entryPrice, 'price', entryLabel);
    insert('stop', position.stopPrice, 'stopPrice', '止损');
    insert('take-profit', position.takeProfitPrice, 'takeProfitPrice', '止盈');
    void pnl;
  };

  const removePosition = (id: string) => {
    removeById((line) => line.kind !== 'order' && line.id === id);
  };

  const setData = (snapshot: BrokerSnapshot) => {
    removeById((line) => line.kind === 'order');
    // 持仓线按 id 全量重建
    for (const [key, line] of Array.from(managed.entries())) {
      if (line.kind !== 'order') {
        removeElement(line);
        managed.delete(key);
      }
    }
    fills.length = 0;
    if (snapshot.fills) fills.push(...snapshot.fills);
    for (const order of snapshot.orders || []) upsertOrder(order);
    for (const position of snapshot.positions || []) upsertPosition(position);
    refresh();
  };

  refresh();

  return {
    layer: surface.layer,
    setData,
    upsertOrder,
    removeOrder,
    upsertPosition,
    removePosition,
    setFills(next) {
      fills.length = 0;
      fills.push(...(next || []));
      refresh();
    },
    refresh,
    lines() {
      return Array.from(managed.values()).map((line) => ({ kind: line.kind, id: line.id, price: line.price, label: line.label }));
    },
    destroy() {
      window.removeEventListener('pointermove', onPointerMove as EventListener);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      for (const line of managed.values()) removeElement(line);
      managed.clear();
      surface.destroy();
    },
  };
}

// ---- 逐笔成交（trade tape） ---------------------------------------------------------------

export interface TradeTapeOptions {
  container?: HTMLElement;
  maxRows?: number;
  precision?: number;
  upColor?: string;
  downColor?: string;
  locale?: string;
  timezone?: string;
}

export interface TradeTapeHandle {
  readonly element: HTMLElement;
  push(fill: TradeFill): void;
  setData(fills: TradeFill[]): void;
  clear(): void;
  list(): TradeFill[];
  destroy(): void;
}

export function createTradeTape(options: TradeTapeOptions = {}): TradeTapeHandle {
  const maxRows = options.maxRows && options.maxRows > 0 ? Math.floor(options.maxRows) : 500;
  const up = options.upColor || '#0ecb81';
  const down = options.downColor || '#f6465d';
  const root = document.createElement('div');
  root.className = 'ice-trade-tape';
  const header = document.createElement('div');
  header.className = 'ice-trade-tape-header';
  for (const caption of ['价格', '数量', '时间']) {
    const cell = document.createElement('span');
    cell.textContent = caption;
    header.appendChild(cell);
  }
  const body = document.createElement('div');
  body.className = 'ice-trade-tape-body';
  root.append(header, body);
  if (options.container) options.container.appendChild(root);

  const rows: TradeFill[] = [];

  const makeRow = (fill: TradeFill): HTMLElement => {
    const row = document.createElement('div');
    row.className = `ice-trade-tape-row ${fill.side}`;
    row.dataset.side = fill.side;
    const price = document.createElement('span');
    price.textContent = formatPrice(fill.price, options.precision);
    price.style.color = fill.side === 'buy' ? up : down;
    const size = document.createElement('span');
    size.textContent = String(fill.size);
    const time = document.createElement('span');
    time.textContent = fill.at !== undefined ? formatMarketTime(fill.at, 'full', { timezone: options.timezone, locale: options.locale }).slice(11) : '--';
    row.append(price, size, time);
    return row;
  };

  const push = (fill: TradeFill) => {
    rows.unshift({ ...fill });
    if (rows.length > maxRows) rows.length = maxRows;
    body.insertBefore(makeRow(fill), body.firstChild);
    while (body.children.length > maxRows) body.removeChild(body.lastChild as ChildNode);
  };

  return {
    element: root,
    push,
    setData(next) {
      rows.length = 0;
      body.innerHTML = '';
      for (let i = (next || []).length - 1; i >= 0; i--) {
        rows.unshift({ ...next[i] });
      }
      if (rows.length > maxRows) rows.length = maxRows;
      body.innerHTML = '';
      for (const fill of rows) body.appendChild(makeRow(fill));
    },
    clear() {
      rows.length = 0;
      body.innerHTML = '';
    },
    list: () => rows.map((one) => ({ ...one })),
    destroy() {
      if (root.parentNode) root.parentNode.removeChild(root);
      rows.length = 0;
    },
  };
}
