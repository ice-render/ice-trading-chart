import type { ICEChart } from '@damoqiongqiu/ice-chart';
import { categoryToX, plotRect, priceToY, xToCategoryIndex, yToPrice } from '../project';
import { getDrawingTool, requiredPoints } from './tools';
import type {
  Drawing,
  DrawingDocument,
  DrawingKind,
  DrawingLayer,
  DrawingLayerOptions,
  DrawingPoint,
  DrawingPrimitive,
  DrawingStyle,
} from './types';

/**
 * 画线图层（SVG 覆盖层）：按数据坐标持久化，缩放 / 平移后按当前比例尺重投影。
 *
 * - 画线工具走**注册表**（`tools.ts`）：每个工具只声明锚点数与几何；
 * - 支持撤销 / 重做（命令栈是整份图形快照，上限 `historyLimit`）；
 * - 序列化 v2（`serialize()`），`load()` 同时接受 v2 与旧的数组形式；
 * - 代价：图形画在 DOM 里而不是 canvas 里，导出图片时要宿主动手合成（`exportPNG` 阶段处理）。
 *
 * ⚠️ 依赖**类目轴**：x 以类目标签存储、靠 `xToCategoryIndex` 反查下标；数值 / 时间轴不适用。
 */

const NS = 'http://www.w3.org/2000/svg';

function cloneStyle(style: DrawingStyle | undefined): DrawingStyle | undefined {
  if (!style) return undefined;
  return { ...style, lineDash: style.lineDash ? style.lineDash.slice() : undefined };
}

function cloneDrawing(item: Drawing): Drawing {
  const out: Drawing = {
    ...item,
    points: (item.points || []).map((point) => ({ x: point.x, y: point.y })),
  };
  if (item.style) out.style = cloneStyle(item.style);
  else delete out.style;
  return out;
}

function normalizeItem(raw: any, fallbackId: string): Drawing | null {
  if (!raw || typeof raw !== 'object') return null;
  const definition = getDrawingTool(raw.kind);
  if (!definition) return null;
  const points: DrawingPoint[] = Array.isArray(raw.points)
    ? raw.points.map((point: any) => ({ x: point && point.x, y: Number(point && point.y) }))
    : [];
  if (points.length !== definition.points) return null;
  if (points.some((point) => !isFinite(point.y))) return null;
  const out: Drawing = {
    id: raw.id || fallbackId,
    kind: raw.kind as DrawingKind,
    points,
  };
  if (raw.color !== undefined) out.color = raw.color;
  if (raw.label !== undefined) out.label = raw.label;
  if (raw.text !== undefined) out.text = raw.text;
  else if (raw.kind === 'text' && definition.defaultText) out.text = definition.defaultText;
  if (raw.style && typeof raw.style === 'object') out.style = cloneStyle(raw.style);
  if (raw.locked) out.locked = true;
  if (raw.hidden) out.hidden = true;
  return out;
}

function normalizeDocument(next: Drawing[] | DrawingDocument | null | undefined): Drawing[] {
  const items: any[] = Array.isArray(next) ? next : next && Array.isArray((next as DrawingDocument).items) ? (next as DrawingDocument).items : [];
  const out: Drawing[] = [];
  items.forEach((raw, index) => {
    const item = normalizeItem(raw, `d${index + 1}`);
    if (item) out.push(item);
  });
  return out;
}

export function createDrawingLayer(chart: ICEChart, options: DrawingLayerOptions = {}): DrawingLayer {
  const color = options.color || '#f5a524';
  const activeColor = options.activeColor || '#3b82f6';
  const radius = options.handleRadius === undefined ? 4 : options.handleRadius;
  const historyLimit = options.historyLimit && options.historyLimit > 0 ? Math.floor(options.historyLimit) : 100;

  const canvas = (chart as unknown as { ice?: { canvasEl?: HTMLCanvasElement } }).ice?.canvasEl;
  const host = options.container || (canvas && canvas.parentElement) || null;
  if (!host) {
    throw new Error('[ice-trading-chart] createDrawingLayer：找不到覆盖层容器，请显式传 container。');
  }
  host.style.position = host.style.position || 'relative';

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('data-role', 'drawing-layer');
  svg.style.position = 'absolute';
  svg.style.inset = '0';
  svg.style.width = '100%';
  svg.style.height = '100%';
  svg.style.pointerEvents = 'none';
  svg.style.overflow = 'visible';
  host.appendChild(svg);

  let drawings: Drawing[] = [];
  let selectedId: string | null = null;
  let mode: DrawingKind | null = null;
  let pendingPoints: DrawingPoint[] = [];
  let seq = 0;
  let drag: { id: string; pointIndex: number; origin: DrawingPoint[]; grab: DrawingPoint; before: Drawing[] } | null = null;
  let signature = '';
  let undoStack: Drawing[][] = [];
  let redoStack: Drawing[][] = [];

  const snapshot = () => drawings.map(cloneDrawing);
  const pushUndo = (before?: Drawing[]) => {
    undoStack.push(before ? before.map(cloneDrawing) : snapshot());
    if (undoStack.length > historyLimit) undoStack.shift();
    redoStack = [];
  };

  const notify = () => {
    if (options.onChange) options.onChange(drawings.map(cloneDrawing));
  };

  /** 数据坐标 → 画布 CSS 像素。 */
  const toPixel = (point: DrawingPoint): [number, number] | null => {
    const x = categoryToX(chart, point.x);
    const y = priceToY(chart, point.y, 0);
    if (x === null || y === null) return null;
    return [x, y];
  };

  /** 画布 CSS 像素 → 数据坐标。 */
  const toData = (px: number, py: number): DrawingPoint | null => {
    const price = yToPrice(chart, py, 0);
    const index = xToCategoryIndex(chart, px);
    if (price === null || index === null) return null;
    const domain = chart.getDomain('x');
    if (!domain.length) return null;
    const clamped = Math.max(0, Math.min(domain.length - 1, index));
    return { x: domain[clamped], y: price };
  };

  const indexOf = (value: unknown): number => chart.getDomain('x').indexOf(value);

  const shiftX = (value: unknown, delta: number): unknown => {
    if (!delta) return value;
    const domain = chart.getDomain('x');
    const index = domain.indexOf(value);
    if (index < 0) return value;
    return domain[Math.max(0, Math.min(domain.length - 1, index + delta))];
  };

  const localPoint = (event: PointerEvent): [number, number] => {
    const rect = svg.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };

  const effectiveColor = (drawing: Drawing, active: boolean): string => {
    return (drawing.style && drawing.style.color) || drawing.color || (active ? activeColor : color);
  };

  const markShape = (element: SVGElement, drawing: Drawing, locked: boolean) => {
    element.dataset.drawingId = drawing.id;
    element.style.pointerEvents = 'auto';
    element.style.cursor = locked ? 'default' : 'move';
  };

  const renderPrimitive = (primitive: DrawingPrimitive, drawing: Drawing, isActive: boolean) => {
    const stroke = effectiveColor(drawing, isActive);
    const style = drawing.style || {};
    const width = style.lineWidth || (isActive ? 2 : 1.3);
    const opacity = style.opacity === undefined ? 1 : style.opacity;
    const locked = !!drawing.locked;

    if (primitive.type === 'line') {
      const line = document.createElementNS(NS, 'line');
      line.setAttribute('x1', String(primitive.x1));
      line.setAttribute('y1', String(primitive.y1));
      line.setAttribute('x2', String(primitive.x2));
      line.setAttribute('y2', String(primitive.y2));
      line.setAttribute('stroke', stroke);
      line.setAttribute('stroke-width', String(width));
      const dash = style.lineDash ? style.lineDash.join(' ') : primitive.dash ? '5 4' : '0';
      line.setAttribute('stroke-dasharray', dash);
      line.setAttribute('opacity', String(opacity));
      markShape(line, drawing, locked);
      svg.appendChild(line);
      return;
    }
    if (primitive.type === 'rect') {
      const box = document.createElementNS(NS, 'rect');
      box.setAttribute('x', String(primitive.x));
      box.setAttribute('y', String(primitive.y));
      box.setAttribute('width', String(Math.max(0, primitive.width)));
      box.setAttribute('height', String(Math.max(0, primitive.height)));
      const fill = style.fill || primitive.fill || (isActive && drawing.kind === 'rect' ? 'rgba(59,130,246,0.14)' : 'none');
      box.setAttribute('fill', fill);
      box.setAttribute('stroke', stroke);
      box.setAttribute('stroke-width', String(width));
      box.setAttribute('opacity', String(opacity));
      markShape(box, drawing, locked);
      svg.appendChild(box);
      return;
    }
    if (primitive.type === 'ellipse') {
      const ellipse = document.createElementNS(NS, 'ellipse');
      ellipse.setAttribute('cx', String(primitive.cx));
      ellipse.setAttribute('cy', String(primitive.cy));
      ellipse.setAttribute('rx', String(Math.max(0, primitive.rx)));
      ellipse.setAttribute('ry', String(Math.max(0, primitive.ry)));
      ellipse.setAttribute('fill', style.fill || primitive.fill || 'none');
      ellipse.setAttribute('stroke', stroke);
      ellipse.setAttribute('stroke-width', String(width));
      ellipse.setAttribute('opacity', String(opacity));
      markShape(ellipse, drawing, locked);
      svg.appendChild(ellipse);
      return;
    }
    if (primitive.type === 'path') {
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', primitive.d);
      path.setAttribute('fill', primitive.fill || 'none');
      path.setAttribute('stroke', primitive.stroke === false ? 'none' : stroke);
      path.setAttribute('stroke-width', String(width));
      path.setAttribute('opacity', String(opacity));
      if (primitive.stroke !== false) path.style.pointerEvents = 'auto';
      markShape(path, drawing, locked);
      svg.appendChild(path);
      return;
    }
    const node = document.createElementNS(NS, 'text');
    node.setAttribute('x', String(primitive.x));
    node.setAttribute('y', String(primitive.y));
    node.setAttribute('fill', primitive.color || stroke);
    node.setAttribute('font-size', String(primitive.fontSize || style.fontSize || 11));
    node.setAttribute('font-family', 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace');
    if (primitive.align) node.setAttribute('text-anchor', primitive.align === 'middle' ? 'middle' : primitive.align === 'end' ? 'end' : 'start');
    if (primitive.baseline === 'middle') node.setAttribute('dominant-baseline', 'middle');
    else if (primitive.baseline === 'hanging') node.setAttribute('dominant-baseline', 'hanging');
    node.setAttribute('opacity', String(opacity));
    node.textContent = primitive.text;
    markShape(node, drawing, locked);
    svg.appendChild(node);
  };

  const render = () => {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const plot = plotRect(chart);
    if (!plot) return;
    const domain = chart.getDomain('x');

    for (const drawing of drawings) {
      if (drawing.hidden) continue;
      const definition = getDrawingTool(drawing.kind);
      if (!definition) continue;
      const pixels = drawing.points.map(toPixel);
      if (pixels.some((item) => item === null)) continue;
      const points = pixels as Array<[number, number]>;
      const primitives = definition.geometry(points, { plot, dataIndexOf: (x) => domain.indexOf(x as never) }, drawing);
      const isActive = drawing.id === selectedId;
      for (const primitive of primitives) renderPrimitive(primitive, drawing, isActive);

      if (isActive) {
        drawing.points.forEach((point, index) => {
          const pixel = toPixel(point);
          if (!pixel) return;
          const dot = document.createElementNS(NS, 'circle');
          dot.setAttribute('cx', String(pixel[0]));
          dot.setAttribute('cy', String(pixel[1]));
          dot.setAttribute('r', String(radius));
          dot.setAttribute('fill', '#0b0f16');
          dot.setAttribute('stroke', activeColor);
          dot.setAttribute('stroke-width', '2');
          dot.style.pointerEvents = 'auto';
          dot.style.cursor = drawing.locked ? 'default' : 'grab';
          dot.dataset.drawingId = drawing.id;
          dot.dataset.pointIndex = String(index);
          svg.appendChild(dot);
        });
      }
    }

    for (const point of pendingPoints) {
      const pixel = toPixel(point);
      if (!pixel) continue;
      const dot = document.createElementNS(NS, 'circle');
      dot.setAttribute('cx', String(pixel[0]));
      dot.setAttribute('cy', String(pixel[1]));
      dot.setAttribute('r', '3');
      dot.setAttribute('fill', activeColor);
      svg.appendChild(dot);
    }
  };

  const drawingSignature = () =>
    drawings
      .map(
        (item) =>
          `${item.id}:${item.kind}:${item.points.map((p) => `${p.x}@${p.y}`).join(',')}:${JSON.stringify(item.style || {})}:${item.text || ''}:${item.color || ''}:${item.locked ? 1 : 0}:${item.hidden ? 1 : 0}`
      )
      .join('|');

  const refresh = (force = false) => {
    const plot = plotRect(chart);
    if (!plot) return;
    const xDomain = chart.getDomain('x');
    const next = [
      plot.x,
      plot.y,
      plot.width,
      plot.height,
      xDomain.length,
      xDomain[0],
      xDomain[xDomain.length - 1],
      selectedId || '-',
      pendingPoints.map((p) => `${p.x}:${p.y}`).join(','),
      drawingSignature(),
    ].join('~');
    if (!force && next === signature) return;
    signature = next;
    render();
  };

  const select = (id: string | null) => {
    selectedId = id;
    refresh(true);
  };

  const add = (input: Omit<Drawing, 'id'> & { id?: string }): Drawing | null => {
    const definition = getDrawingTool(input.kind);
    if (!definition) return null;
    if (!Array.isArray(input.points) || input.points.length !== definition.points) return null;
    if (input.points.some((point) => !point || !isFinite(point.y))) return null;
    pushUndo();
    seq += 1;
    const drawing: Drawing = {
      id: input.id || `d${seq}`,
      kind: input.kind,
      points: input.points.map((point) => ({ x: point.x, y: point.y })),
    };
    if (input.color !== undefined) drawing.color = input.color;
    if (input.label !== undefined) drawing.label = input.label;
    if (input.text !== undefined) drawing.text = input.text;
    else if (input.kind === 'text' && definition.defaultText) drawing.text = definition.defaultText;
    if (input.style) drawing.style = cloneStyle(input.style);
    if (input.locked) drawing.locked = true;
    if (input.hidden) drawing.hidden = true;
    drawings = [...drawings, drawing];
    selectedId = drawing.id;
    pendingPoints = [];
    refresh(true);
    notify();
    return cloneDrawing(drawing);
  };

  const hitTest = (target: EventTarget | null): { id: string; pointIndex: number | null } | null => {
    const element = target as HTMLElement | null;
    const id = element && element.dataset ? element.dataset.drawingId : undefined;
    if (!id) return null;
    const raw = element!.dataset.pointIndex;
    return { id, pointIndex: raw === undefined ? null : Number(raw) };
  };

  const onPointerDown = (event: PointerEvent) => {
    const [px, py] = localPoint(event);
    const hit = hitTest(event.target);

    if (hit) {
      const drawing = drawings.find((item) => item.id === hit.id);
      if (!drawing || drawing.hidden) return;
      selectedId = hit.id;
      if (drawing.locked) {
        refresh(true);
        event.preventDefault();
        return;
      }
      const grab = toData(px, py);
      if (!grab) return;
      drag = {
        id: hit.id,
        pointIndex: hit.pointIndex === null ? -1 : hit.pointIndex,
        origin: drawing.points.map((p) => ({ ...p })),
        grab,
        before: snapshot(),
      };
      if (typeof (svg as unknown as { setPointerCapture?: unknown }).setPointerCapture === 'function') {
        try {
          svg.setPointerCapture(event.pointerId);
        } catch (error) {
          void error;
        }
      }
      refresh(true);
      event.preventDefault();
      return;
    }

    if (!mode) {
      select(null);
      return;
    }
    const point = toData(px, py);
    if (!point) return;
    const definition = getDrawingTool(mode);
    if (!definition) return;
    pendingPoints = [...pendingPoints, point];
    if (pendingPoints.length >= definition.points) {
      const points = pendingPoints.slice(0, definition.points);
      pendingPoints = [];
      add({ kind: mode, points });
      mode = null;
      svg.style.pointerEvents = 'none';
      svg.style.cursor = 'default';
      return;
    }
    refresh(true);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!drag) return;
    const [px, py] = localPoint(event);
    const drawing = drawings.find((item) => item.id === drag!.id);
    if (!drawing) return;
    const target = toData(px, py);
    if (!target) return;

    if (drag.pointIndex >= 0) {
      const point = drawing.points[drag.pointIndex];
      if (point) {
        point.x = target.x;
        point.y = target.y;
      }
    } else {
      const deltaIndex = indexOf(target.x) - indexOf(drag.grab.x);
      const deltaPrice = target.y - drag.grab.y;
      drawing.points = drag.origin.map((point) => ({
        x: shiftX(point.x, deltaIndex),
        y: point.y + deltaPrice,
      }));
    }
    refresh(true);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!drag) return;
    const drawing = drawings.find((item) => item.id === drag!.id);
    const moved = !!drawing && JSON.stringify(drawing.points) !== JSON.stringify(drag.origin);
    if (moved) pushUndo(drag.before);
    drag = null;
    if (typeof (svg as unknown as { releasePointerCapture?: unknown }).releasePointerCapture === 'function') {
      try {
        svg.releasePointerCapture(event.pointerId);
      } catch (error) {
        void error;
      }
    }
    notify();
  };

  svg.addEventListener('pointerdown', onPointerDown);
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', onPointerUp);
  svg.addEventListener('pointercancel', onPointerUp);
  chart.on('zoom:change', refresh);
  chart.on('pan:change', refresh);
  chart.on('render', refresh);

  refresh(true);

  const applyDocument = (next: Drawing[] | DrawingDocument, recordHistory: boolean) => {
    if (recordHistory) pushUndo();
    drawings = normalizeDocument(next);
    seq = Math.max(seq, drawings.length);
    selectedId = null;
    pendingPoints = [];
    refresh(true);
    notify();
  };

  return {
    list: () => drawings.map(cloneDrawing),
    add,
    remove: (id: string) => {
      const before = drawings.length;
      if (!drawings.some((item) => item.id === id)) return false;
      pushUndo();
      drawings = drawings.filter((item) => item.id !== id);
      if (selectedId === id) selectedId = null;
      refresh(true);
      notify();
      return drawings.length !== before;
    },
    clear: () => {
      pushUndo();
      drawings = [];
      selectedId = null;
      pendingPoints = [];
      refresh(true);
      notify();
    },
    select,
    selected: () => {
      const found = drawings.find((item) => item.id === selectedId);
      return found ? cloneDrawing(found) : null;
    },
    load: (next: Drawing[] | DrawingDocument) => {
      applyDocument(next, true);
    },
    dump: () => drawings.map(cloneDrawing),
    serialize: () => ({ version: 2, items: drawings.map(cloneDrawing) }),
    update: (id, patch) => {
      const drawing = drawings.find((item) => item.id === id);
      if (!drawing) return false;
      if (patch.points !== undefined) {
        if (drawing.locked) return false;
        const definition = getDrawingTool(drawing.kind);
        if (!definition || !Array.isArray(patch.points) || patch.points.length !== definition.points) return false;
        if (patch.points.some((point) => !point || !isFinite(point.y))) return false;
      }
      pushUndo();
      if (patch.color !== undefined) drawing.color = patch.color;
      if (patch.label !== undefined) drawing.label = patch.label;
      if (patch.text !== undefined) drawing.text = patch.text;
      if (patch.style !== undefined) drawing.style = cloneStyle({ ...(drawing.style || {}), ...patch.style });
      if (patch.locked !== undefined) drawing.locked = !!patch.locked;
      if (patch.hidden !== undefined) drawing.hidden = !!patch.hidden;
      if (patch.points !== undefined) drawing.points = patch.points.map((point) => ({ x: point.x, y: point.y }));
      refresh(true);
      notify();
      return true;
    },
    setMode: (kind: DrawingKind | null) => {
      if (kind !== null && !getDrawingTool(kind)) return;
      mode = kind;
      pendingPoints = [];
      svg.style.pointerEvents = kind ? 'auto' : 'none';
      svg.style.cursor = kind ? 'crosshair' : 'default';
      refresh(true);
    },
    mode: () => mode,
    undo: () => {
      if (!undoStack.length) return false;
      redoStack.push(snapshot());
      drawings = (undoStack.pop() as Drawing[]).map(cloneDrawing);
      selectedId = null;
      pendingPoints = [];
      refresh(true);
      notify();
      return true;
    },
    redo: () => {
      if (!redoStack.length) return false;
      undoStack.push(snapshot());
      drawings = (redoStack.pop() as Drawing[]).map(cloneDrawing);
      selectedId = null;
      pendingPoints = [];
      refresh(true);
      notify();
      return true;
    },
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    refresh,
    destroy: () => {
      chart.off('zoom:change', refresh);
      chart.off('pan:change', refresh);
      chart.off('render', refresh);
      svg.removeEventListener('pointerdown', onPointerDown);
      svg.removeEventListener('pointermove', onPointerMove);
      svg.removeEventListener('pointerup', onPointerUp);
      svg.removeEventListener('pointercancel', onPointerUp);
      if (svg.parentNode) svg.parentNode.removeChild(svg);
    },
  };
}

export { requiredPoints };
