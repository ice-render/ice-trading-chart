import { LineSeries } from '@damoqiongqiu/ice-chart';
import type { SeriesType } from '@damoqiongqiu/ice-chart';

/**
 * 阶梯线（step line）：相邻两点之间先水平后垂直（`(x0,y0) → (x1,y0) → (x1,y1)`）。
 *
 * 复用 `LineSeries` 的像素缓存 / 可见窗口 / 命中 / 悬停 / 提示框，只换 `doRender` 的连线方式；
 * `null` 点照旧抬笔（与折线同一条断点纪律）。
 */
export class StepLineSeries extends LineSeries {
  public seriesType: SeriesType = 'step_line' as SeriesType;

  protected doRender(): void {
    const host = this as any;
    if (!host.series.virtual) host.rebuildPixels();
    const sequence = host.renderSequence();
    const pts: Array<[number, number] | null> = sequence.pts;
    if (!pts.length) return;
    const option = host.series.option || {};
    const color = host.pointColor(0);
    const unit = host.unit();
    const lineWidth = host.lineWidthDevice() * unit;
    const ctx = host.ctx;

    host.beginDraw();
    ctx.beginPath();
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = color;
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'butt';
    if (Array.isArray(option.lineDash) && option.lineDash.length && typeof ctx.setLineDash === 'function') {
      try {
        ctx.setLineDash(option.lineDash.map((d: number) => Number(d) * unit));
      } catch (error) {
        void error;
      }
    }
    let prev: [number, number] | null = null;
    for (const point of pts) {
      if (!point) {
        prev = null;
        continue;
      }
      if (prev) {
        ctx.lineTo(point[0], prev[1]);
        ctx.lineTo(point[0], point[1]);
      } else {
        ctx.moveTo(point[0], point[1]);
      }
      prev = point;
    }
    ctx.stroke();
    if (typeof ctx.setLineDash === 'function') {
      try {
        ctx.setLineDash([]);
      } catch (error) {
        void error;
      }
    }
    host.endDraw();
  }
}
