/**
 * 图表外壳组件（DOM 覆盖层）出口。
 *
 * 这些组件把原本只在示例页里实现的通用外壳交互收进库：
 * 十字准星、最新价线、极值标记、会话分隔线、图例、倒计时、键盘手势、标尺手势。
 */

export { canvasOfChart, createChartSurface } from './shell/surface';
export type { ChartSurface, ChartSurfaceOptions, SurfaceBox } from './shell/surface';

export { createChartKeyboard } from './shell/keyboard';
export type { ChartKeyboard, ChartKeyboardOptions } from './shell/keyboard';

export { createAxisGestures } from './shell/axisGestures';
export type { AxisGestures, AxisGesturesOptions, TimeAxisHit, ValueAxisHit } from './shell/axisGestures';

export { createPriceLine } from './shell/priceLine';
export type { PriceLineHandle, PriceLineOptions } from './shell/priceLine';

export { createCountdown, formatCountdown } from './shell/countdown';
export type { CountdownHandle, CountdownOptions } from './shell/countdown';

export { createExtremaMarkers } from './shell/extrema';
export type { ExtremaMarkers, ExtremaMarkersOptions, ExtremaRow } from './shell/extrema';

export { createSessionLines } from './shell/sessionLines';
export type { SessionLinesHandle, SessionLinesOptions } from './shell/sessionLines';

export { createCrosshair } from './shell/crosshair';
export type { CrosshairHandle, CrosshairOptions, CrosshairPointer } from './shell/crosshair';

export { createSeriesLegend } from './shell/legend';
export type { SeriesLegendHandle, SeriesLegendOptions } from './shell/legend';
