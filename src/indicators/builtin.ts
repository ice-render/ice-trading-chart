import { bollinger, ema, macd, rsi, sma } from './math';
import { registerIndicator } from './registry';
import type { IndicatorDescriptor } from './types';
import { paramNumber, paramNumbers } from './params';
import { WMA_INDICATOR, VWMA_INDICATOR, SMMA_INDICATOR } from './movingAverages';
import {
  ATR_INDICATOR,
  PSAR_INDICATOR,
  SUPERTREND_INDICATOR,
  KELTNER_INDICATOR,
  DONCHIAN_INDICATOR,
  ICHIMOKU_INDICATOR,
} from './volatility';
import {
  KDJ_INDICATOR,
  STOCHRSI_INDICATOR,
  CCI_INDICATOR,
  ADX_INDICATOR,
  WILLR_INDICATOR,
  ROC_INDICATOR,
} from './momentum';
import { OBV_INDICATOR, MFI_INDICATOR, VWAP_INDICATOR } from './volume';
import { PIVOT_INDICATOR } from './pivot';

/**
 * 内置指标（第一版：把原来的 5 个接入注册表）。
 *
 * 序列名保持与原有 `createOverlaySeries` / `createMacdPaneOption` / `createRsiPaneOption`
 * 同样的口径（`MA(7)`、`BOLL(20)`、`MACD` / `DIF` / `DEA`、`RSI(14)`）。
 */

export const MA_INDICATOR: IndicatorDescriptor = {
  id: 'ma',
  title: 'MA',
  kind: 'overlay',
  params: [{ id: 'periods', label: '周期', type: 'numbers', default: [7, 25, 99] }],
  compute(input, params) {
    const periods = paramNumbers(params, 'periods', [7, 25, 99]);
    return {
      series: periods.map((period, i) => ({
        key: `ma${period}`,
        label: `MA(${period})`,
        data: sma(input.close, period),
        style: 'line' as const,
        paletteIndex: i,
        lineWidth: 1.2,
      })),
    };
  },
};

export const EMA_INDICATOR: IndicatorDescriptor = {
  id: 'ema',
  title: 'EMA',
  kind: 'overlay',
  params: [{ id: 'periods', label: '周期', type: 'numbers', default: [12, 26] }],
  compute(input, params) {
    const periods = paramNumbers(params, 'periods', [12, 26]);
    return {
      series: periods.map((period, i) => ({
        key: `ema${period}`,
        label: `EMA(${period})`,
        data: ema(input.close, period),
        style: 'line' as const,
        paletteIndex: (i + 2) % 5,
        lineWidth: 1.2,
        dashed: true,
      })),
    };
  },
};

export const BOLL_INDICATOR: IndicatorDescriptor = {
  id: 'boll',
  title: 'BOLL',
  kind: 'overlay',
  params: [
    { id: 'period', label: '周期', type: 'number', default: 20, min: 1, integer: true },
    { id: 'multiplier', label: '倍数', type: 'number', default: 2, min: 0.1, step: 0.1 },
  ],
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 20));
    const multiplier = paramNumber(params, 'multiplier', 2);
    const band = bollinger(input.close, period, multiplier);
    return {
      series: [
        {
          key: 'boll-mid',
          label: `BOLL(${period})`,
          data: band.middle,
          style: 'line' as const,
          color: '#94a3b8',
          dashed: true,
          lineWidth: 1.2,
        },
        {
          key: 'boll-up',
          label: `BOLL(${period})+`,
          data: band.upper,
          style: 'line' as const,
          color: 'rgba(148,163,184,0.75)',
          lineWidth: 1.2,
        },
        {
          key: 'boll-low',
          label: `BOLL(${period})-`,
          data: band.lower,
          style: 'line' as const,
          color: 'rgba(148,163,184,0.75)',
          lineWidth: 1.2,
        },
      ],
    };
  },
};

export const MACD_INDICATOR: IndicatorDescriptor = {
  id: 'macd',
  title: 'MACD',
  kind: 'pane',
  params: [
    { id: 'fast', label: '快线', type: 'number', default: 12, min: 1, integer: true },
    { id: 'slow', label: '慢线', type: 'number', default: 26, min: 1, integer: true },
    { id: 'signal', label: '信号', type: 'number', default: 9, min: 1, integer: true },
  ],
  axis: { symmetricZero: true, padding: 0.25 },
  compute(input, params) {
    const fast = Math.floor(paramNumber(params, 'fast', 12));
    const slow = Math.floor(paramNumber(params, 'slow', 26));
    const signal = Math.floor(paramNumber(params, 'signal', 9));
    const result = macd(input.close, fast, slow, signal);
    return {
      series: [
        {
          key: 'hist',
          label: 'MACD',
          data: result.histogram,
          style: 'histogram' as const,
          barWidth: 0.42,
          colorBySign: true,
        },
        {
          key: 'dif',
          label: 'DIF',
          data: result.dif,
          style: 'line' as const,
          color: '#f5a524',
          lineWidth: 1.1,
        },
        {
          key: 'dea',
          label: 'DEA',
          data: result.dea,
          style: 'line' as const,
          color: '#3b82f6',
          lineWidth: 1.1,
        },
      ],
    };
  },
};

export const RSI_INDICATOR: IndicatorDescriptor = {
  id: 'rsi',
  title: 'RSI',
  kind: 'pane',
  params: [{ id: 'period', label: '周期', type: 'number', default: 14, min: 1, integer: true }],
  axis: { min: 0, max: 100 },
  compute(input, params) {
    const period = Math.floor(paramNumber(params, 'period', 14));
    return {
      series: [
        {
          key: 'rsi',
          label: `RSI(${period})`,
          data: rsi(input.close, period),
          style: 'line' as const,
          color: '#a78bfa',
          lineWidth: 1.3,
        },
      ],
      guides: [70, 50, 30],
    };
  },
};

/** 内置指标清单（注册顺序）。 */
export const BUILTIN_INDICATORS: IndicatorDescriptor[] = [
  MA_INDICATOR,
  EMA_INDICATOR,
  BOLL_INDICATOR,
  MACD_INDICATOR,
  RSI_INDICATOR,
  WMA_INDICATOR,
  VWMA_INDICATOR,
  SMMA_INDICATOR,
  ATR_INDICATOR,
  PSAR_INDICATOR,
  SUPERTREND_INDICATOR,
  KELTNER_INDICATOR,
  DONCHIAN_INDICATOR,
  ICHIMOKU_INDICATOR,
  KDJ_INDICATOR,
  STOCHRSI_INDICATOR,
  CCI_INDICATOR,
  ADX_INDICATOR,
  WILLR_INDICATOR,
  ROC_INDICATOR,
  OBV_INDICATOR,
  MFI_INDICATOR,
  VWAP_INDICATOR,
  PIVOT_INDICATOR,
];

export {
  WMA_INDICATOR,
  VWMA_INDICATOR,
  SMMA_INDICATOR,
  ATR_INDICATOR,
  PSAR_INDICATOR,
  SUPERTREND_INDICATOR,
  KELTNER_INDICATOR,
  DONCHIAN_INDICATOR,
  ICHIMOKU_INDICATOR,
  KDJ_INDICATOR,
  STOCHRSI_INDICATOR,
  CCI_INDICATOR,
  ADX_INDICATOR,
  WILLR_INDICATOR,
  ROC_INDICATOR,
  OBV_INDICATOR,
  MFI_INDICATOR,
  VWAP_INDICATOR,
  PIVOT_INDICATOR,
};

let registered = false;

/** 幂等注册：模块加载时自动跑一次，应用也可显式调用（覆盖前先 unregister 同名）。 */
export function registerBuiltinIndicators(): void {
  if (registered) return;
  registered = true;
  for (const descriptor of BUILTIN_INDICATORS) registerIndicator(descriptor);
}

registerBuiltinIndicators();
