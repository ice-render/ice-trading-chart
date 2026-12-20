import { smma, vwma, wma } from './calc';
import { paramNumbers } from './params';
import type { IndicatorDescriptor } from './types';

/** WMA（线性加权移动平均，多周期叠加）。 */
export const WMA_INDICATOR: IndicatorDescriptor = {
  id: 'wma',
  title: 'WMA',
  kind: 'overlay',
  params: [{ id: 'periods', label: '周期', type: 'numbers', default: [20] }],
  compute(input, params) {
    const periods = paramNumbers(params, 'periods', [20]);
    return {
      series: periods.map((period, i) => ({
        key: `wma${period}`,
        label: `WMA(${period})`,
        data: wma(input.close, period),
        style: 'line' as const,
        paletteIndex: i,
        lineWidth: 1.2,
      })),
    };
  },
};

/** VWMA（成交量加权移动平均）。 */
export const VWMA_INDICATOR: IndicatorDescriptor = {
  id: 'vwma',
  title: 'VWMA',
  kind: 'overlay',
  params: [{ id: 'periods', label: '周期', type: 'numbers', default: [20] }],
  compute(input, params) {
    const periods = paramNumbers(params, 'periods', [20]);
    return {
      series: periods.map((period, i) => ({
        key: `vwma${period}`,
        label: `VWMA(${period})`,
        data: vwma(input.close, input.volume, period),
        style: 'line' as const,
        paletteIndex: i,
        lineWidth: 1.2,
      })),
    };
  },
};

/** SMMA / RMA（Wilder 平滑均线）。 */
export const SMMA_INDICATOR: IndicatorDescriptor = {
  id: 'smma',
  title: 'SMMA',
  kind: 'overlay',
  params: [{ id: 'periods', label: '周期', type: 'numbers', default: [14] }],
  compute(input, params) {
    const periods = paramNumbers(params, 'periods', [14]);
    return {
      series: periods.map((period, i) => ({
        key: `smma${period}`,
        label: `SMMA(${period})`,
        data: smma(input.close, period),
        style: 'line' as const,
        paletteIndex: i,
        lineWidth: 1.2,
      })),
    };
  },
};
