import { LineSeries } from '@damoqiongqiu/ice-chart';
import type { SeriesType } from '@damoqiongqiu/ice-chart';
import { CandlestickSeries, resolveCandleStyle } from './CandlestickSeries';

/**
 * 两种面积类变体：
 * - `baseline`（基线图）：以基线（`option.baselineValue`，缺省为可见首点）为轴，上方用涨色、下方用跌色；
 * - `hlc_area`（HLC 面积）：最高 ~ 最低之间的带状填充 + 收盘折线。
 */

export class BaselineSeries extends LineSeries {
  public seriesType: SeriesType = 'baseline' as SeriesType;

  protected doRender(): void {
    const host = this as any;
    if (!host.series.virtual) host.rebuildPixels();
    const pts: Array<[number, number] | null> = host.renderSequence().pts;
    if (!pts.length) return;
    const coord = host.coord;
    const plot = coord && coord.plot;
    const ctx = host.ctx;
    if (!plot || !ctx) return;
    const option = host.series.option || {};
    const style = resolveCandleStyle(option);
    const up = option.baselineUpColor || style.upColor;
    const down = option.baselineDownColor || style.downColor;
    const first = pts.find((point) => !!point) as [number, number] | undefined;
    if (!first) return;
    let baseY = first[1];
    if (option.baselineValue !== undefined && coord.yScale) {
      const mapped = coord.yScale.map(Number(option.baselineValue));
      if (isFinite(mapped)) baseY = mapped;
    }
    const unit = host.unit();
    const lineWidth = host.lineWidthDevice() * unit;

    const segments: Array<Array<[number, number]>> = [];
    let current: Array<[number, number]> = [];
    for (const point of pts) {
      if (!point) {
        if (current.length) segments.push(current);
        current = [];
      } else current.push(point);
    }
    if (current.length) segments.push(current);

    host.beginDraw();
    const regions: Array<{ color: string; top: number; height: number }> = [
      { color: up, top: plot.y, height: Math.max(0, baseY - plot.y) },
      { color: down, top: baseY, height: Math.max(0, plot.y + plot.height - baseY) },
    ];
    for (const region of regions) {
      if (region.height <= 0) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(plot.x, region.top, plot.width, region.height);
      ctx.clip();
      // 面积填充（半透明）
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = region.color;
      for (const seg of segments) {
        ctx.beginPath();
        ctx.moveTo(seg[0][0], baseY);
        for (const point of seg) ctx.lineTo(point[0], point[1]);
        ctx.lineTo(seg[seg.length - 1][0], baseY);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      // 折线
      ctx.beginPath();
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = region.color;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      let started = false;
      for (const point of pts) {
        if (!point) {
          started = false;
          continue;
        }
        if (started) ctx.lineTo(point[0], point[1]);
        else {
          ctx.moveTo(point[0], point[1]);
          started = true;
        }
      }
      ctx.stroke();
      ctx.restore();
    }
    host.endDraw();
  }
}

export class HlcAreaSeries extends CandlestickSeries {
  public seriesType: SeriesType = 'hlc_area' as SeriesType;

  protected doRender(): void {
    const host = this as any;
    const coord = host.coord;
    if (!coord) return;
    const columns = host.columns();
    if (!columns || !columns.count) return;
    const ctx = host.ctx;
    const option = host.series.option || {};
    const style = resolveCandleStyle(option);
    const color = option.color || style.upColor;
    const borderWidth = Math.max(host.unit(), style.borderWidth * host.cssUnit());
    const range = host.visibleRange();
    const plot = coord.plot;
    const centers: number[] = [];
    const highs: number[] = [];
    const lows: number[] = [];
    const closes: number[] = [];
    for (let i = range.from; i <= range.to; i++) {
      if (!columns.valid[i]) continue;
      const centerX = coord.xScale.map(host.series.xValueAt(i));
      const yHigh = coord.yScale.map(columns.high[i]);
      const yLow = coord.yScale.map(columns.low[i]);
      const yClose = coord.yScale.map(columns.close[i]);
      if (![centerX, yHigh, yLow, yClose].every((v: number) => isFinite(v))) continue;
      centers.push(centerX);
      highs.push(yHigh);
      lows.push(yLow);
      closes.push(yClose);
    }
    if (!centers.length) return;
    host.beginDraw();
    // 带状填充（高 ~ 低）
    ctx.save();
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(centers[0], highs[0]);
    for (let i = 1; i < centers.length; i++) ctx.lineTo(centers[i], highs[i]);
    for (let i = centers.length - 1; i >= 0; i--) ctx.lineTo(centers[i], lows[i]);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    // 收盘折线
    ctx.beginPath();
    ctx.lineWidth = borderWidth;
    ctx.strokeStyle = color;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (let i = 0; i < centers.length; i++) {
      if (i === 0) ctx.moveTo(centers[i], closes[i]);
      else ctx.lineTo(centers[i], closes[i]);
    }
    ctx.stroke();
    host.endDraw();
    void plot;
  }
}
