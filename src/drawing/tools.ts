import type {
  DrawingDefinition,
  DrawingGeometryContext,
  DrawingKind,
  DrawingPoint,
  DrawingPrimitive,
  DrawingStyle,
} from './types';

/**
 * 画线工具定义与几何计算（像素坐标系，入参是已经投影好的锚点像素）。
 *
 * 新增工具：写一个 `DrawingDefinition`（锚点数 + geometry）再 `registerDrawingTool()`；
 * 图层、命中、选中手柄、撤销重做、样式与序列化都自动接上。
 */

const registry = new Map<DrawingKind, DrawingDefinition>();

export function registerDrawingTool(definition: DrawingDefinition): void {
  if (!definition || !definition.kind || typeof definition.geometry !== 'function') {
    throw new Error('[ice-trading-chart] registerDrawingTool：需要 kind / points / geometry');
  }
  registry.set(definition.kind, definition);
}

export function getDrawingTool(kind: string): DrawingDefinition | null {
  return registry.get(kind as DrawingKind) || null;
}

export function listDrawingTools(): DrawingDefinition[] {
  return Array.from(registry.values());
}

type Box = DrawingGeometryContext['plot'];

/** Liang–Barsky：把线段裁到绘图区矩形里（两端都在外面也能裁出中间段）。 */
export function clipSegmentToBox(x1: number, y1: number, x2: number, y2: number, box: Box): [number, number, number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - box.x, box.x + box.width - x1, y1 - box.y, box.y + box.height - y1];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return [x1 + t0 * dx, y1 + t0 * dy, x1 + t1 * dx, y1 + t1 * dy];
}

/** 把「过两点的直线 / 射线 / 线段」裁到绘图区；直线与射线用足够远的端点交给裁切。 */
export function clipLine(
  p1: [number, number],
  p2: [number, number],
  box: Box,
  mode: 'segment' | 'ray' | 'extended' = 'segment'
): [number, number, number, number] | null {
  if (mode === 'segment') return clipSegmentToBox(p1[0], p1[1], p2[0], p2[1], box);
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  if (!dx && !dy) return null;
  const far = 100000;
  if (mode === 'ray') return clipSegmentToBox(p1[0], p1[1], p1[0] + dx * far, p1[1] + dy * far, box);
  return clipSegmentToBox(p1[0] - dx * far, p1[1] - dy * far, p1[0] + dx * far, p1[1] + dy * far, box);
}

const line = (x1: number, y1: number, x2: number, y2: number, dash = false): DrawingPrimitive => ({
  type: 'line',
  x1,
  y1,
  x2,
  y2,
  dash,
});

const text = (
  x: number,
  y: number,
  content: string,
  extra: Partial<Extract<DrawingPrimitive, { type: 'text' }>> = {}
): DrawingPrimitive => ({ type: 'text', x, y, text: content, ...extra });

const priceText = (value: number): string => {
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 2 : abs >= 1 ? 2 : 4;
  return value.toFixed(digits);
};

function arrowHead(x1: number, y1: number, x2: number, y2: number): string {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const size = 12;
  const spread = Math.PI / 6;
  const ax = x2 - size * Math.cos(angle - spread);
  const ay = y2 - size * Math.sin(angle - spread);
  const bx = x2 - size * Math.cos(angle + spread);
  const by = y2 - size * Math.sin(angle + spread);
  return `M ${ax} ${ay} L ${x2} ${y2} L ${bx} ${by}`;
}

const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const FIB_EXT_RATIOS = [0, 0.618, 1, 1.272, 1.618, 2.618];

const BUILTINS: DrawingDefinition[] = [
  {
    kind: 'hline',
    title: '水平线',
    points: 1,
    geometry(points, ctx) {
      const y = points[0][1];
      return [line(ctx.plot.x, y, ctx.plot.x + ctx.plot.width, y, true)];
    },
  },
  {
    kind: 'vline',
    title: '垂直线',
    points: 1,
    geometry(points, ctx) {
      const x = points[0][0];
      return [line(x, ctx.plot.y, x, ctx.plot.y + ctx.plot.height)];
    },
  },
  {
    kind: 'hline_ray',
    title: '水平射线',
    points: 1,
    geometry(points, ctx) {
      const [x, y] = points[0];
      return [line(x, y, ctx.plot.x + ctx.plot.width, y, true)];
    },
  },
  {
    kind: 'crossline',
    title: '十字线',
    points: 1,
    geometry(points, ctx) {
      const [x, y] = points[0];
      return [
        line(ctx.plot.x, y, ctx.plot.x + ctx.plot.width, y, true),
        line(x, ctx.plot.y, x, ctx.plot.y + ctx.plot.height, true),
      ];
    },
  },
  {
    kind: 'trend',
    title: '趋势线',
    points: 2,
    geometry(points) {
      return [line(points[0][0], points[0][1], points[1][0], points[1][1])];
    },
  },
  {
    kind: 'ray',
    title: '射线',
    points: 2,
    geometry(points, ctx) {
      const clipped = clipLine(points[0], points[1], ctx.plot, 'ray');
      return clipped ? [line(clipped[0], clipped[1], clipped[2], clipped[3])] : [];
    },
  },
  {
    kind: 'extended',
    title: '延长线',
    points: 2,
    geometry(points, ctx) {
      const clipped = clipLine(points[0], points[1], ctx.plot, 'extended');
      return clipped ? [line(clipped[0], clipped[1], clipped[2], clipped[3])] : [];
    },
  },
  {
    kind: 'rect',
    title: '区间矩形',
    points: 2,
    geometry(points) {
      const x = Math.min(points[0][0], points[1][0]);
      const y = Math.min(points[0][1], points[1][1]);
      const width = Math.abs(points[1][0] - points[0][0]);
      const height = Math.abs(points[1][1] - points[0][1]);
      return [{ type: 'rect', x, y, width, height, fill: 'rgba(245,165,36,0.10)' }];
    },
  },
  {
    kind: 'ellipse',
    title: '椭圆',
    points: 2,
    geometry(points) {
      const cx = (points[0][0] + points[1][0]) / 2;
      const cy = (points[0][1] + points[1][1]) / 2;
      const rx = Math.abs(points[1][0] - points[0][0]) / 2;
      const ry = Math.abs(points[1][1] - points[0][1]) / 2;
      return [{ type: 'ellipse', cx, cy, rx, ry, fill: 'rgba(59,130,246,0.10)' }];
    },
  },
  {
    kind: 'arrow',
    title: '箭头',
    points: 2,
    geometry(points) {
      const [p0, p1] = points;
      return [line(p0[0], p0[1], p1[0], p1[1]), { type: 'path', d: arrowHead(p0[0], p0[1], p1[0], p1[1]) }];
    },
  },
  {
    kind: 'text',
    title: '文字',
    points: 1,
    defaultText: '文字',
    geometry(points, _ctx, drawing) {
      const [x, y] = points[0];
      return [text(x, y, drawing.text || drawing.label || '文字', { align: 'start', baseline: 'hanging' })];
    },
  },
  {
    kind: 'channel',
    title: '平行通道',
    points: 3,
    geometry(points, ctx) {
      const [p0, p1, p2] = points;
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      if (!dx && !dy) return [];
      const a = clipLine(p0, p1, ctx.plot, 'extended');
      const b = clipLine(p2, [p2[0] + dx, p2[1] + dy], ctx.plot, 'extended');
      const out: DrawingPrimitive[] = [];
      if (a && b) {
        out.push({
          type: 'path',
          d: `M ${a[0]} ${a[1]} L ${a[2]} ${a[3]} L ${b[2]} ${b[3]} L ${b[0]} ${b[1]} Z`,
          fill: 'rgba(59,130,246,0.08)',
          stroke: false,
        });
      }
      if (a) out.push(line(a[0], a[1], a[2], a[3]));
      if (b) out.push(line(b[0], b[1], b[2], b[3]));
      return out;
    },
  },
  {
    kind: 'fib',
    title: '斐波那契回撤',
    points: 2,
    geometry(points, ctx, drawing) {
      const [[x1, y1], [x2, y2]] = points;
      const d0 = drawing.points[0];
      const d1 = drawing.points[1];
      const left = Math.min(x1, x2);
      const right = Math.max(x1, x2);
      const out: DrawingPrimitive[] = [];
      for (const ratio of FIB_RATIOS) {
        const y = y1 + (y2 - y1) * ratio;
        const price = d0.y + (d1.y - d0.y) * ratio;
        out.push(line(left, y, right, y, ratio !== 0 && ratio !== 1));
        out.push(text(right + 4, y, `${ratio} (${priceText(price)})`, { baseline: 'middle', fontSize: 10 }));
      }
      out.push({ type: 'path', d: `M ${x1} ${y1} L ${x2} ${y2}`, stroke: true });
      void ctx;
      return out;
    },
  },
  {
    kind: 'fib_ext',
    title: '斐波那契扩展',
    points: 3,
    geometry(points, ctx, drawing) {
      const [p0, p1, p2] = points;
      const d = [drawing.points[0], drawing.points[1], drawing.points[2]];
      const left = Math.min(p0[0], p1[0], p2[0]);
      const right = ctx.plot.x + ctx.plot.width;
      const baseDy = p1[1] - p0[1];
      const basePrice = d[1].y - d[0].y;
      const out: DrawingPrimitive[] = [];
      for (const ratio of FIB_EXT_RATIOS) {
        const y = p2[1] - baseDy * ratio;
        const price = d[2].y - basePrice * ratio;
        out.push(line(left, y, right, y, ratio !== 0));
        out.push(text(right - 4, y, `${ratio} (${priceText(price)})`, { align: 'end', baseline: 'middle', fontSize: 10 }));
      }
      out.push({ type: 'path', d: `M ${p0[0]} ${p0[1]} L ${p1[0]} ${p1[1]} L ${p2[0]} ${p2[1]}`, stroke: true });
      return out;
    },
  },
  {
    kind: 'measure',
    title: '测量',
    points: 2,
    geometry(points, ctx, drawing) {
      const [p0, p1] = points;
      const out: DrawingPrimitive[] = [line(p0[0], p0[1], p1[0], p1[1], true)];
      const d0 = drawing.points[0];
      const d1 = drawing.points[1];
      if (d0 && d1 && isFinite(d0.y) && isFinite(d1.y)) {
        const diff = d1.y - d0.y;
        const pct = d0.y !== 0 ? (diff / d0.y) * 100 : 0;
        const i0 = ctx.dataIndexOf ? ctx.dataIndexOf(d0.x) : -1;
        const i1 = ctx.dataIndexOf ? ctx.dataIndexOf(d1.x) : -1;
        const bars = i0 >= 0 && i1 >= 0 ? Math.abs(i1 - i0) : null;
        const midY = (p0[1] + p1[1]) / 2;
        const up = diff >= 0;
        const color = up ? '#0ecb81' : '#f6465d';
        out.push(
          text(p1[0] + 6, midY, `${up ? '+' : ''}${priceText(diff)} (${up ? '+' : ''}${pct.toFixed(2)}%)${bars !== null ? ` · ${bars} 根` : ''}`, {
            baseline: 'middle',
            fontSize: 11,
            color,
          })
        );
        out.push(line(p0[0], p0[1], p1[0], p0[1], true), line(p1[0], p0[1], p1[0], p1[1], true));
      }
      return out;
    },
  },
  {
    kind: 'position',
    title: '多空仓位',
    points: 3,
    geometry(points) {
      const [entry, stop, target] = points;
      const left = Math.min(entry[0], stop[0], target[0]);
      const right = Math.max(entry[0], stop[0], target[0]);
      const width = Math.max(1, right - left);
      const out: DrawingPrimitive[] = [];
      const profitUp = target[1] <= entry[1];
      const profitTop = Math.min(entry[1], target[1]);
      const profitH = Math.abs(target[1] - entry[1]);
      const lossTop = Math.min(entry[1], stop[1]);
      const lossH = Math.abs(stop[1] - entry[1]);
      out.push({
        type: 'rect',
        x: left,
        y: profitTop,
        width,
        height: profitH,
        fill: profitUp ? 'rgba(14,203,129,0.16)' : 'rgba(14,203,129,0.10)',
      });
      out.push({
        type: 'rect',
        x: left,
        y: lossTop,
        width,
        height: lossH,
        fill: 'rgba(246,70,93,0.16)',
      });
      out.push(line(left, entry[1], left + width, entry[1]));
      out.push(line(left, target[1], left + width, target[1], true));
      out.push(line(left, stop[1], left + width, stop[1], true));
      out.push(text(left + 4, target[1], '目标', { baseline: 'middle', fontSize: 10, color: '#0ecb81' }));
      out.push(text(left + 4, stop[1], '止损', { baseline: 'middle', fontSize: 10, color: '#f6465d' }));
      out.push(text(left + 4, entry[1], '入场', { baseline: 'middle', fontSize: 10 }));
      return out;
    },
  },
];

for (const definition of BUILTINS) registerDrawingTool(definition);

/** 每种工具需要的锚点数（未知工具返回 0）。 */
export function requiredPoints(kind: string): number {
  const definition = getDrawingTool(kind);
  return definition ? definition.points : 0;
}

/** 导出给图层：批量校验用。 */
export type { DrawingPoint, DrawingStyle };
