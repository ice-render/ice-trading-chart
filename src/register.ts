import { getSeriesTypeFactory, registerSeriesType } from '@damoqiongqiu/ice-chart';
import { CandlestickSeries } from './series/CandlestickSeries';
import { ColumnsSeries, HlcBarSeries, OhlcBarSeries } from './series/CandleVariantSeries';
import { StepLineSeries } from './series/StepLineSeries';
import { BaselineSeries, HlcAreaSeries } from './series/AreaVariants';

/** 系列类型名。与 ice-chart 0.28 之前的内置名保持一致：用户的 option 不用改。 */
export const CANDLESTICK_TYPE = 'candlestick';

/**
 * 把本包的 K 线系列（蜡烛 + 三种变体）注册进 ice-chart。
 *
 * 幂等：逐个类型检查，已有工厂就沿用（宿主装的是还没摘掉内置 candlestick 的旧版
 * ice-chart ≤0.27.x 时不会覆盖内置实现 —— 上游对内置名注册是抛错的）。
 */
export function registerTradingSeries(): void {
  const factories: Record<string, (series: any, props: any) => any> = {
    [CANDLESTICK_TYPE]: (series, props) => new CandlestickSeries(series, props),
    ohlc_bars: (series, props) => new OhlcBarSeries(series, props),
    hlc_bars: (series, props) => new HlcBarSeries(series, props),
    columns: (series, props) => new ColumnsSeries(series, props),
    step_line: (series, props) => new StepLineSeries(series, props),
    baseline: (series, props) => new BaselineSeries(series, props),
    hlc_area: (series, props) => new HlcAreaSeries(series, props),
  };
  for (const type of Object.keys(factories)) {
    if (getSeriesTypeFactory(type)) continue;
    registerSeriesType(type, factories[type]);
  }
}
