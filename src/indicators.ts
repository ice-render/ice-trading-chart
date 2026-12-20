/**
 * 技术指标（对外出口）。
 *
 * 分块：
 * - `./indicators/math`       纯函数（MA / EMA / 标准差 / 布林 / MACD / RSI）
 * - `./indicators/series`     指标 → 系列 option 的装配（旧公开 API 的落点）
 * - `./indicators/registry`   指标注册表（`registerIndicator` / `getIndicator` / `listIndicators`）
 * - `./indicators/builtin`    内置指标（MA / EMA / BOLL / MACD / RSI）
 * - `./indicators/controller` 指标控制器（实例 / 参数 / 叠加与副图系列 / 轴域）
 * - `./indicators/form`       参数表单（按描述符自动生成）
 * - `./indicators/toolbar`    工具条适配器
 */

// 纯函数
export { bollinger, closeSeries, ema, macd, rsi, sma, stdev } from './indicators/math';
export type { BollingerBands, MacdResult, Series } from './indicators/math';

// 系列装配（原有公开 API）
export {
  createMacdPaneOption,
  createOverlaySeries,
  createRsiPaneOption,
  macdRange,
  seriesData,
} from './indicators/series';
export type { OverlaySpec, SeriesDataOptions } from './indicators/series';

// 描述符类型
export type {
  IndicatorAxisSpec,
  IndicatorColorKey,
  IndicatorDescriptor,
  IndicatorGuide,
  IndicatorInput,
  IndicatorOutput,
  IndicatorParamSpec,
  IndicatorParamType,
  IndicatorParamValue,
  IndicatorParams,
  IndicatorSeriesSpec,
} from './indicators/types';

// 注册表
export { getIndicator, hasIndicator, listIndicators, registerIndicator, unregisterIndicator } from './indicators/registry';

// 内置指标（第一档：5 个原有 + 18 个新增）
export {
  ADX_INDICATOR,
  ATR_INDICATOR,
  BOLL_INDICATOR,
  BUILTIN_INDICATORS,
  CCI_INDICATOR,
  DONCHIAN_INDICATOR,
  EMA_INDICATOR,
  ICHIMOKU_INDICATOR,
  KDJ_INDICATOR,
  KELTNER_INDICATOR,
  MA_INDICATOR,
  MACD_INDICATOR,
  MFI_INDICATOR,
  OBV_INDICATOR,
  PSAR_INDICATOR,
  ROC_INDICATOR,
  RSI_INDICATOR,
  SMMA_INDICATOR,
  STOCHRSI_INDICATOR,
  SUPERTREND_INDICATOR,
  PIVOT_INDICATOR,
  VWAP_INDICATOR,
  VWMA_INDICATOR,
  WILLR_INDICATOR,
  WMA_INDICATOR,
  registerBuiltinIndicators,
} from './indicators/builtin';

// 指标纯函数 / 计算件
export {
  atr,
  rollingHighest,
  rollingLowest,
  smma,
  trueRange,
  vwma,
  wma,
} from './indicators/calc';
export {
  adx,
  cci,
  kdj,
  roc,
  stochRsi,
  williamsR,
} from './indicators/momentum';
export type { AdxResult, KdjResult } from './indicators/momentum';
export {
  donchian,
  ichimoku,
  keltner,
  psar,
  superTrend,
} from './indicators/volatility';
export type { IchimokuResult } from './indicators/volatility';
export { mfi, obv, vwap } from './indicators/volume';
export { pivotLevels, pivotPoints } from './indicators/pivot';
export type { PivotLevels, PivotMethod, PivotPointResult } from './indicators/pivot';
export { volumeProfile } from './indicators/profile';
export type { VolumeProfileBin, VolumeProfileOptions, VolumeProfileResult } from './indicators/profile';

// 控制器
export {
  buildIndicatorInput,
  createIndicatorController,
  defaultIndicatorParams,
  listIndicatorDescriptors,
  resolveIndicatorParams,
} from './indicators/controller';
export type {
  IndicatorController,
  IndicatorControllerOptions,
  IndicatorControllerState,
  IndicatorInstance,
  IndicatorPaneBuild,
} from './indicators/controller';

// 参数表单 / 工具条适配
export { createIndicatorSettingsForm } from './indicators/form';
export { createToolbarIndicatorHost } from './indicators/toolbar';
export type { ToolbarIndicatorHostOptions } from './indicators/toolbar';

export { createIndicatorPicker } from './indicators/picker';
export type { IndicatorPicker, IndicatorPickerOptions } from './indicators/picker';

export {
  applyIndicatorPreset,
  captureIndicatorPreset,
  createLocalStoragePresetStore,
  createMemoryPresetStore,
} from './indicators/presets';
export type { IndicatorPreset, IndicatorPresetStore, StorageLike } from './indicators/presets';
