import type { Series } from './math';
import { paramNumber } from './params';
import type { IndicatorDescriptor, IndicatorInput } from './types';

/**
 * 量价类指标：OBV、MFI、VWAP。
 *
 * 这些指标依赖成交量列（`input.volume`）；缺失的量（null）按 0 处理，不会把整条线打断。
 */

function volumeAt(input: IndicatorInput, index: number): number {
  const value = input.volume[index];
  return value !== null && value !== undefined && isFinite(value) && value > 0 ? value : 0;
}

/** 能量潮 OBV：收涨加量、收跌减量、平收不变。 */
export function obv(close: number[], volume: Array<number | null>): Series {
  const out: Series = new Array(close.length).fill(null);
  let total = 0;
  for (let i = 0; i < close.length; i++) {
    const vol = volume[i] !== null && volume[i] !== undefined && isFinite(volume[i] as number) ? Math.max(0, volume[i] as number) : 0;
    if (i > 0) {
      if (close[i] > close[i - 1]) total += vol;
      else if (close[i] < close[i - 1]) total -= vol;
    }
    out[i] = total;
  }
  return out;
}

/** 资金流量指数 MFI（默认 14），范围 0~100。 */
export function mfi(input: IndicatorInput, period = 14): Series {
  const n = input.count;
  const out: Series = new Array(n).fill(null);
  if (n <= period || period <= 0) return out;
  const positive: number[] = new Array(n).fill(0);
  const negative: number[] = new Array(n).fill(0);
  let prevTp = (input.high[0] + input.low[0] + input.close[0]) / 3;
  for (let i = 1; i < n; i++) {
    const tp = (input.high[i] + input.low[i] + input.close[i]) / 3;
    const flow = tp * volumeAt(input, i);
    if (tp > prevTp) positive[i] = flow;
    else if (tp < prevTp) negative[i] = flow;
    prevTp = tp;
  }
  let posSum = 0;
  let negSum = 0;
  for (let i = 1; i <= period; i++) {
    posSum += positive[i];
    negSum += negative[i];
  }
  const calc = () => {
    if (posSum + negSum === 0) return 50;
    if (negSum === 0) return 100;
    if (posSum === 0) return 0;
    return 100 - 100 / (1 + posSum / negSum);
  };
  out[period] = calc();
  for (let i = period + 1; i < n; i++) {
    posSum = posSum - positive[i - period] + positive[i];
    negSum = negSum - negative[i - period] + negative[i];
    out[i] = calc();
  }
  return out;
}

/** VWAP：已加载窗口内从第一根起的累计均价（Σ(TP×V) / ΣV）。 */
export function vwap(input: IndicatorInput): Series {
  const n = input.count;
  const out: Series = new Array(n).fill(null);
  let pv = 0;
  let volume = 0;
  for (let i = 0; i < n; i++) {
    const vol = volumeAt(input, i);
    const tp = (input.high[i] + input.low[i] + input.close[i]) / 3;
    if (vol > 0) {
      pv += tp * vol;
      volume += vol;
    }
    out[i] = volume > 0 ? pv / volume : null;
  }
  return out;
}

export const OBV_INDICATOR: IndicatorDescriptor = {
  id: 'obv',
  title: 'OBV',
  kind: 'pane',
  params: [],
  axis: { padding: 0.08 },
  compute(input) {
    return {
      series: [
        {
          key: 'obv',
          label: 'OBV',
          data: obv(input.close, input.volume),
          style: 'line',
          color: '#f5a524',
          lineWidth: 1.3,
        },
      ],
    };
  },
};

export const MFI_INDICATOR: IndicatorDescriptor = {
  id: 'mfi',
  title: 'MFI',
  kind: 'pane',
  params: [{ id: 'period', label: '周期', type: 'number', default: 14, min: 1, integer: true }],
  axis: { min: 0, max: 100 },
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 14));
    return {
      series: [
        {
          key: 'mfi',
          label: `MFI(${period})`,
          data: mfi(input, period),
          style: 'line',
          color: '#a78bfa',
          lineWidth: 1.2,
        },
      ],
      guides: [80, 50, 20],
    };
  },
};

export const VWAP_INDICATOR: IndicatorDescriptor = {
  id: 'vwap',
  title: 'VWAP',
  kind: 'overlay',
  params: [],
  compute(input) {
    return {
      series: [
        {
          key: 'vwap',
          label: 'VWAP',
          data: vwap(input),
          style: 'line',
          color: '#f5a524',
          lineWidth: 1.3,
        },
      ],
    };
  },
};
