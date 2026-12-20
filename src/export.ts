import { formatPrice } from './format';
import { readOhlc } from './ohlc';
import { readVolume } from './volume';
import type { TradingSeriesOption } from './types';

/**
 * 导出：CSV（K 线数据）+ PNG（图表画布，可选把画线 SVG 覆盖层合成进来）。
 */

/** 导出 K 线 / 数据表为 CSV 文本（带表头，逗号分隔，按 RFC 4180 转义）。 */
export function exportChartCSV(
  source: TradingSeriesOption | Array<Record<string, unknown>> | undefined,
  options: { fields?: string[]; delimiter?: string; includeHeader?: boolean } = {}
): string {
  const delimiter = options.delimiter || ',';
  const includeHeader = options.includeHeader !== false;
  const rows: string[][] = [];
  const headers = options.fields || ['x', 'open', 'high', 'low', 'close', 'volume'];
  if (includeHeader) rows.push(headers);

  const escape = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    const text = String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  const pushRow = (x: unknown, ohlc: [number, number, number, number] | null, volume: number | null) => {
    const record: Record<string, unknown> = {
      x,
      open: ohlc ? ohlc[0] : null,
      close: ohlc ? ohlc[1] : null,
      low: ohlc ? ohlc[2] : null,
      high: ohlc ? ohlc[3] : null,
      volume: volume === null || volume === undefined ? null : volume,
    };
    rows.push(headers.map((field) => escape(record[field])));
  };

  if (Array.isArray(source)) {
    source.forEach((item, index) => {
      const raw = item as any;
      const x = raw && typeof raw === 'object' && raw.x !== undefined ? raw.x : index;
      if (raw && typeof raw === 'object') {
        const ohlc: [number, number, number, number] | null =
          [raw.o, raw.c, raw.l, raw.h].every((v) => typeof v === 'number' && isFinite(v))
            ? [raw.o, raw.c, raw.l, raw.h]
            : null;
        const vol = typeof raw.v === 'number' ? raw.v : typeof raw.volume === 'number' ? raw.volume : null;
        if (ohlc) pushRow(x, ohlc, vol);
        else rows.push(headers.map((field) => escape(raw[field])));
      }
    });
  } else if (source && Array.isArray(source.data)) {
    const field = source.xField || 'x';
    source.data.forEach((raw, index) => {
      const item: any = raw;
      const x =
        item && typeof item === 'object' && !Array.isArray(item)
          ? item[field] !== undefined
            ? item[field]
            : item.name !== undefined
              ? item.name
              : index
          : index;
      pushRow(x, readOhlc(raw, source), readVolume(raw));
    });
  } else {
    const list = Array.isArray(source && (source as any).data) ? (source as any).data : [];
    void list;
  }

  return rows.map((row) => row.join(delimiter)).join('\r\n');
}

export interface ExportPngOptions {
  type?: 'image/png' | 'image/jpeg';
  quality?: number;
  /** 画线 SVG（覆盖层）或它的容器；给了就把画线合成进图片。 */
  drawings?: SVGSVGElement | HTMLElement | null;
  /** 合成时图片的底/画布尺寸（默认用画布像素尺寸）。 */
  width?: number;
  height?: number;
}

export interface ChartLikeForExport {
  toDataURL(type?: string, quality?: any): string;
  ice?: { canvasEl?: HTMLCanvasElement };
}

/**
 * 把画线 SVG 覆盖层序列化成可独立栅格化的 SVG 文本（补 xmlns / 宽高 / viewBox）。
 * 没有 viewBox 的 SVG 被 Image 加载时会被当成 300×150 —— 必须显式补齐。
 */
export function serializeDrawingSVG(svg: SVGSVGElement, width: number, height: number): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
  clone.style.position = 'static';
  clone.style.inset = 'auto';
  clone.style.width = `${width}px`;
  clone.style.height = `${height}px`;
  return new XMLSerializer().serializeToString(clone);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('image load failed'));
    image.src = src;
  });
}

/**
 * 导出图表为图片（data URL）：先取画布 `toDataURL`，若传了画线层则把 SVG 转成图片叠上去。
 * 任何一步失败都退回画布本身（画线不进去，但不让导出整体失败）。
 */
export async function exportChartPNG(chart: ChartLikeForExport, options: ExportPngOptions = {}): Promise<string> {
  const type = options.type || 'image/png';
  const base = chart.toDataURL(type, options.quality);
  const drawings = options.drawings || null;
  if (!drawings) return base;
  const svg = drawings.tagName && drawings.tagName.toLowerCase() === 'svg' ? (drawings as SVGSVGElement) : (drawings.querySelector('svg') as SVGSVGElement | null);
  if (!svg || typeof document === 'undefined' || typeof Image === 'undefined') return base;

  try {
    const canvasEl = chart.ice && chart.ice.canvasEl;
    const box = svg.getBoundingClientRect();
    const cssWidth = options.width || (box.width > 0 ? box.width : canvasEl ? canvasEl.clientWidth || canvasEl.width : 0);
    const cssHeight = options.height || (box.height > 0 ? box.height : canvasEl ? canvasEl.clientHeight || canvasEl.height : 0);
    if (!cssWidth || !cssHeight) return base;
    const baseImage = await loadImage(base);
    const outWidth = baseImage.naturalWidth || (canvasEl && canvasEl.width) || cssWidth;
    const outHeight = baseImage.naturalHeight || (canvasEl && canvasEl.height) || cssHeight;
    const canvas = document.createElement('canvas');
    canvas.width = outWidth;
    canvas.height = outHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return base;
    ctx.drawImage(baseImage, 0, 0, outWidth, outHeight);

    const svgText = serializeDrawingSVG(svg, cssWidth, cssHeight);
    const svgImage = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`);
    ctx.drawImage(svgImage, 0, 0, outWidth, outHeight);
    return canvas.toDataURL(type, options.quality);
  } catch (error) {
    return base;
  }
}

export { formatPrice };
