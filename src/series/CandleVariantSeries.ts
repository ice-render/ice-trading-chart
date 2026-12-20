import type { SeriesType } from '@damoqiongqiu/ice-chart';
import { CandlestickSeries, resolveCandleStyle } from './CandlestickSeries';

/**
 * K 线的几种**变体渲染**：OHLC 美国线、HLC 收盘线、柱状图。
 *
 * 复用 `CandlestickSeries` 的列存 / 可见窗口 / 命中 / 入场与主题，只换 `doRender` 的落墨：
 * - `ohlc_bars`：竖线（高→低）+ 左侧开盘短横 + 右侧收盘短横；
 * - `hlc_bars`：竖线（高→低）+ 右侧收盘短横；
 * - `columns`：实体柱（开→收）加粗，不画影线；极密时退化为高低竖线。
 */
type VariantMode = 'ohlc' | 'hlc' | 'columns';

function renderVariant(host: CandlestickSeries, mode: VariantMode): void {
  const anyHost = host as any;
  const coord = anyHost.coord;
  if (!coord) return;
  const columns = anyHost.columns();
  if (!columns || !columns.count) return;
  const ctx = anyHost.ctx;
  const option = anyHost.series.option;
  const style = resolveCandleStyle(option);
  const borderWidth = Math.max(anyHost.unit(), style.borderWidth * anyHost.cssUnit());
  const bandWidth = coord.xScale.bandwidth() || coord.xScale.step() * 0.6;
  const range = anyHost.visibleRange();
  const from: number = range.from;
  const to: number = range.to;
  if (to < from) return;
  const plotWidth = coord.plot.width || 1;
  const compact = to - from + 1 > plotWidth * 4;
  const tick = Math.max(2, bandWidth * 0.36);
  const columnWidth = Math.max(2, bandWidth * 0.72);

  anyHost.beginDraw();
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  ctx.lineWidth = borderWidth;

  for (let i = from; i <= to; i++) {
    if (!columns.valid[i]) continue;
    const centerX = coord.xScale.map(anyHost.series.xValueAt(i));
    if (!isFinite(centerX)) continue;
    const yOpen = coord.yScale.map(columns.open[i]);
    const yClose = coord.yScale.map(columns.close[i]);
    const yLow = coord.yScale.map(columns.low[i]);
    const yHigh = coord.yScale.map(columns.high[i]);
    if (![yOpen, yClose, yLow, yHigh].every((v: number) => isFinite(v))) continue;
    const rising = columns.close[i] >= columns.open[i];
    const color = rising ? style.upColor : style.downColor;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;

    if (mode === 'columns') {
      if (compact) {
        ctx.beginPath();
        ctx.moveTo(centerX, yHigh);
        ctx.lineTo(centerX, yLow);
        ctx.stroke();
      } else {
        const top = Math.min(yOpen, yClose);
        const height = Math.max(1, Math.abs(yClose - yOpen));
        ctx.fillRect(centerX - columnWidth / 2, top, columnWidth, height);
      }
      continue;
    }

    ctx.beginPath();
    ctx.moveTo(centerX, yHigh);
    ctx.lineTo(centerX, yLow);
    ctx.stroke();

    if (compact) continue;
    ctx.beginPath();
    if (mode === 'ohlc') {
      ctx.moveTo(centerX - tick, yOpen);
      ctx.lineTo(centerX, yOpen);
      ctx.moveTo(centerX, yClose);
      ctx.lineTo(centerX + tick, yClose);
    } else {
      ctx.moveTo(centerX, yClose);
      ctx.lineTo(centerX + tick, yClose);
    }
    ctx.stroke();
  }

  anyHost.endDraw();
}

export class OhlcBarSeries extends CandlestickSeries {
  public seriesType: SeriesType = 'ohlc_bars';
  protected doRender(): void {
    renderVariant(this, 'ohlc');
  }
}

export class HlcBarSeries extends CandlestickSeries {
  public seriesType: SeriesType = 'hlc_bars';
  protected doRender(): void {
    renderVariant(this, 'hlc');
  }
}

export class ColumnsSeries extends CandlestickSeries {
  public seriesType: SeriesType = 'columns';
  protected doRender(): void {
    renderVariant(this, 'columns');
  }
}
