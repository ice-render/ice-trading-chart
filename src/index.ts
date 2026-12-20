/**
 * ice-trading-chart 的公开导出面。
 *
 * 分块：
 * - `./chart`     交易图表的装配（option 补齐 + 建图）
 * - `./axisView`  数值轴的视图控制（标尺双击自适应 / 标尺滚轮缩放）
 * - `./theme`     终端主题（一套 token 同时驱动图表 / 盘口 / 页面外壳）
 * - `./messages`  文案目录 + 数字格式化（i18n 的接入点）
 * - `./realtime`  实时行情接入（WS 客户端 + 多 topic 中枢 + K 线 / 深度 / 仓位 store）
 * - `./indicators` 技术指标（纯函数 + 叠加/副图 option）
 * - `./panes`      真副图（多实例 + 联动 + 横向对齐）
 * - `./drawing`    画线工具（SVG 覆盖层，按数据坐标持久化）
 * - `./orderBook`  盘口（买卖十档，独立组件）
 * - `./toolbar`    图表工具条（周期/类型/指标/画线/显示，三层定制）
 * - `./volume`     成交量（同图第二轴压底）
 * - `./project`    画布内坐标投影（HTML 外壳对齐用）
 * - `./readout`    光标 → 一根 K 线的读数
 */
export { createTradingChart, toTradingOption } from './chart';
export type { TradingChartExtras } from './chart';
export { computePriceRange, DEFAULT_PRICE_PADDING } from './axisRange';
export {
  applyValueAxisScale,
  beginValueAxisScale,
  panTimeAxis,
  resetAutoScale,
  zoomTimeAxis,
  zoomValueAxis,
} from './axisView';
export type { TimeAxisPanOptions, TimeAxisZoomOptions, ValueAxisScale, ValueZoomOptions } from './axisView';
export {
  applyTerminalTheme,
  resolveTerminalTheme,
  terminalThemeToChartTheme,
  DARK_TERMINAL_THEME,
  LIGHT_TERMINAL_THEME,
  TERMINAL_THEME_VARS,
} from './theme';
export type { TerminalTheme } from './theme';
export {
  createIntlNumberFormat,
  resolveTerminalMessages,
  DEFAULT_NUMBER_FORMAT,
  DEFAULT_TERMINAL_MESSAGES,
  DEFAULT_VOLUME_FORMAT,
  EN_TERMINAL_MESSAGES,
  ZH_TERMINAL_MESSAGES,
} from './messages';
export type { TerminalMessages, TerminalNumberFormat, TerminalVolumeFormat } from './messages';
export { createRealtimeClient } from './realtime/client';
export type {
  RealtimeClient,
  RealtimeClientEvent,
  RealtimeClientOptions,
  RealtimeHeartbeatOptions,
  RealtimeReconnectOptions,
  RealtimeState,
  WebSocketLike,
} from './realtime/client';
export { createCandleStream, createDepthStore, createPositionStore } from './realtime/topics';
export type {
  CandleStream,
  CandleStreamEvent,
  DepthDiffMessage,
  DepthLevel,
  DepthMessage,
  DepthSnapshotMessage,
  DepthStore,
  DepthStoreEvent,
  PositionDatum,
  PositionStore,
} from './realtime/topics';
export {
  createCandleTopic,
  createDepthTopic,
  createPositionTopic,
  createRealtimeHub,
  resolveApiUrl,
} from './realtime/hub';
export type {
  CandleTopicOptions,
  CandleTopicParams,
  DepthTopicOptions,
  DepthTopicParams,
  PositionTopicOptions,
  RealtimeChange,
  RealtimeDecoded,
  RealtimeDecodeResult,
  RealtimeFallbackOptions,
  RealtimeFallbackState,
  RealtimeHub,
  RealtimeHubOptions,
  RealtimeTopic,
  RealtimeTopicFallback,
} from './realtime/hub';
export {
  RealtimeParseError,
  asArray,
  attachTopicParser,
  createRecordParser,
  getPath,
  maybeJson,
  parseNumber,
  parseRows,
  parseTimestamp,
} from './realtime/parse';
export type {
  FieldReader,
  FieldSpec,
  ParsedPayload,
  ParserMessageResult,
  RecordParser,
  RecordParserOptions,
  RecordSchema,
  TimeUnit,
  TopicParser,
} from './realtime/parse';
export {
  createCandleParser,
  createDepthParser,
  createPositionParser,
  parseDepthLevel,
  parseDepthLevels,
} from './realtime/parsers';
export type {
  CandleParser,
  CandleParserSpec,
  CandlePayload,
  CandleRawEvent,
  DepthParser,
  DepthParserSpec,
  DepthRawEvent,
  ParserItemContext,
  PositionParser,
  PositionParserSpec,
  PositionPayload,
  PositionRawEvent,
} from './realtime/parsers';
export {
  BOLL_INDICATOR,
  BUILTIN_INDICATORS,
  EMA_INDICATOR,
  MA_INDICATOR,
  MACD_INDICATOR,
  RSI_INDICATOR,
  bollinger,
  buildIndicatorInput,
  closeSeries,
  applyIndicatorPreset,
  captureIndicatorPreset,
  createIndicatorController,
  createIndicatorPicker,
  createIndicatorSettingsForm,
  createLocalStoragePresetStore,
  createMemoryPresetStore,
  createMacdPaneOption,
  createOverlaySeries,
  createRsiPaneOption,
  createToolbarIndicatorHost,
  defaultIndicatorParams,
  ema,
  getIndicator,
  hasIndicator,
  listIndicatorDescriptors,
  listIndicators,
  macd,
  macdRange,
  registerBuiltinIndicators,
  registerIndicator,
  resolveIndicatorParams,
  rsi,
  seriesData,
  sma,
  stdev,
  unregisterIndicator,
} from './indicators';
export type {
  IndicatorAxisSpec,
  IndicatorColorKey,
  IndicatorController,
  IndicatorControllerOptions,
  IndicatorControllerState,
  IndicatorDescriptor,
  IndicatorGuide,
  IndicatorInput,
  IndicatorInstance,
  IndicatorOutput,
  IndicatorPaneBuild,
  IndicatorParamSpec,
  IndicatorPicker,
  IndicatorPickerOptions,
  IndicatorPreset,
  IndicatorPresetStore,
  StorageLike,
  IndicatorParamType,
  IndicatorParamValue,
  IndicatorParams,
  IndicatorSeriesSpec,
  OverlaySpec,
  Series,
  SeriesDataOptions,
  ToolbarIndicatorHostOptions,
} from './indicators';
export {
  axisTickCount,
  createPaneStack,
  fixedWidthAxisFormatter,
  DEFAULT_AXIS_LABEL_CHARS,
  DEFAULT_AXIS_TICK_SPACING,
  PANE_FONT_FAMILY,
} from './panes';
export type { PaneSpec, PaneStack, PaneStackOptions } from './panes';
export type { PaneToolbarSlot } from './panes';
export {
  createDrawingLayer,
  clipLine,
  clipSegmentToBox,
  DRAWING_KINDS,
  getDrawingTool,
  listDrawingTools,
  registerDrawingTool,
  requiredPoints,
} from './drawing';
export { createOrderBook } from './orderBook';
export type { OrderBook, OrderBookData, OrderBookLevel, OrderBookOptions } from './orderBook';
export { createChartToolbar, TOOLBAR_ICONS } from './toolbar';
export type {
  ChartToolbar,
  ToolbarContext,
  ToolbarCustomItem,
  ToolbarHost,
  ToolbarIndicator,
  ToolbarItemName,
  ToolbarItemSpec,
  ToolbarOptions,
} from './toolbar';
export type {
  Drawing,
  DrawingDefinition,
  DrawingDocument,
  DrawingGeometryBuilder,
  DrawingGeometryContext,
  DrawingKind,
  DrawingLayer,
  DrawingLayerOptions,
  DrawingPoint,
  DrawingPrimitive,
  DrawingPrimitiveBase,
  DrawingStyle,
} from './drawing';
export { DEFAULT_PRICE_PRECISION, formatPct, formatPctFixed, formatPrice, formatSigned, formatVolume } from './format';
export { amplitudePct } from './metrics';
export { createDepthSeries, cumulativeDepth, depthPriceRange } from './depth';
export type { DepthBook } from './depth';
export { readOhlc, hasOhlc, CANDLE_FIELDS } from './ohlc';
export { plotRect, priceToY, yToPrice, categoryToX, xToCategoryIndex } from './project';
export { createOhlcReadout } from './readout';
export { registerTradingSeries, CANDLESTICK_TYPE } from './register';
export { CandlestickSeries, DEFAULT_UP_COLOR, DEFAULT_DOWN_COLOR, resolveCandleStyle } from './series/CandlestickSeries';
export { createOhlcTooltipFormatter, DEFAULT_CANDLE_LABELS } from './tooltip';
export {
  buildVolumeItem,
  buildVolumeSeries,
  collectVolumes,
  computeVolumeRange,
  readCandleX,
  readVolume,
  DEFAULT_VOLUME_BAR_WIDTH,
  DEFAULT_VOLUME_FIELD,
  DEFAULT_VOLUME_RATIO,
} from './volume';
export type { CandleLabels, OhlcTooltipOptions } from './tooltip';
export type { OhlcReading, OhlcReadout, OhlcReadoutOptions } from './readout';
export type { ResolvedCandleStyle } from './series/CandlestickSeries';
export type {
  CandleDatum,
  CandleRenderType,
  CandleFieldOptions,
  CandleStyle,
  Ohlc,
  PriceRange,
  PriceRangeOptions,
  TradingChartOption,
  TradingSeriesOption,
  VolumeOption,
} from './types';

// 指标第一档（纯函数与描述符）
export {
  ADX_INDICATOR,
  ATR_INDICATOR,
  CCI_INDICATOR,
  DONCHIAN_INDICATOR,
  ICHIMOKU_INDICATOR,
  KDJ_INDICATOR,
  KELTNER_INDICATOR,
  MFI_INDICATOR,
  OBV_INDICATOR,
  PSAR_INDICATOR,
  ROC_INDICATOR,
  SMMA_INDICATOR,
  STOCHRSI_INDICATOR,
  SUPERTREND_INDICATOR,
  VWAP_INDICATOR,
  VWMA_INDICATOR,
  WILLR_INDICATOR,
  WMA_INDICATOR,
  adx,
  atr,
  cci,
  donchian,
  ichimoku,
  kdj,
  keltner,
  mfi,
  obv,
  psar,
  roc,
  rollingHighest,
  rollingLowest,
  smma,
  stochRsi,
  superTrend,
  trueRange,
  vwap,
  vwma,
  williamsR,
  wma,
} from './indicators';
export { PIVOT_INDICATOR, pivotLevels, pivotPoints } from './indicators';
export type { AdxResult, IchimokuResult, KdjResult, PivotLevels, PivotMethod, PivotPointResult } from './indicators';
export { volumeProfile } from './indicators';
export type { VolumeProfileBin, VolumeProfileOptions, VolumeProfileResult } from './indicators';

// 时间工具（时区 / 会话日历）
export { createSessionCalendar, createTimeFormatter, formatMarketTime } from './time';
export type { MarketTimeMode, MarketTimeOptions, SessionCalendar, SessionCalendarOptions, SessionState } from './time';

// 图表类型注册表
export {
  expandTradingSeries,
  getChartType,
  heikinAshiData,
  listChartTypes,
  registerChartType,
} from './chartTypes';
export type { ChartTypeDescriptor } from './chartTypes';

// 状态快照 / 布局存储 / 导出 / 对比叠加 / 多图网格
export {
  applyChartState,
  captureChartState,
  cloneChartState,
  createLayoutStore,
  isChartState,
} from './state';
export type {
  ApplyChartStateOptions,
  CaptureChartStateOptions,
  ChartLayoutState,
  ChartSnapshotState,
  KeyValueStorage,
  LayoutStore,
} from './state';
export { exportChartCSV, exportChartPNG, serializeDrawingSVG } from './export';
export type { ChartLikeForExport, ExportPngOptions } from './export';
export { buildCompareSeries, indexTo100 } from './compare';
export type { CompareMode, CompareSeriesResult, CompareSeriesSpec } from './compare';
export { createChartLayout, gridDims } from './layout';
export type { ChartCellSpec, ChartLayoutHandle, ChartLayoutOptions, GridPreset } from './layout';

// 预警 / 回放
export {
  changePctAlert,
  createAlertEngine,
  createBrowserNotificationNotifier,
  createWebhookNotifier,
  indicatorAlert,
  priceCross,
  rangeAlert,
} from './alerts';
export type {
  AlertCandle,
  AlertCondition,
  AlertContext,
  AlertDirection,
  AlertEngine,
  AlertEngineOptions,
  AlertRecord,
  AlertTriggered,
} from './alerts';
export { createReplayController } from './replay';
export type { ReplayController, ReplayEvent, ReplayOptions, ReplayScheduler, ReplayState } from './replay';
export { createReplayBar } from './replayBar';
export type { ReplayBarHandle, ReplayBarOptions } from './replayBar';

// 交易执行层
export {
  createTradeLayer,
  createTradeTape,
  estimatedMargin,
  liquidationPrice,
  positionMargin,
  positionRoe,
  snapToTick,
  unrealizedPnl,
} from './trading';
export type {
  BrokerAdapter,
  BrokerSnapshot,
  OrderSide,
  OrderStatus,
  OrderType,
  TradeFill,
  TradeLayerAction,
  TradeLayerHandle,
  TradeLayerOptions,
  TradeLineInfo,
  TradeLineKind,
  TradeOrder,
  TradePosition,
  TradeTapeHandle,
  TradeTapeOptions,
} from './trading';

// 工程化：i18n / 无障碍 / 触屏 / 数据契约
export {
  applyLocale,
  getLocale,
  isRtlLocale,
  listLocales,
  messagesForLocale,
  registerLocale,
  resolveLocale,
} from './i18n';
export type { LocaleDescriptor, LocaleDirection } from './i18n';
export { createA11yDataTable } from './a11y';
export type { A11yDataTableHandle, A11yDataTableOptions } from './a11y';
export { createTouchGestures } from './touch';
export type { TouchGestureInfo, TouchGesturesHandle, TouchGesturesOptions } from './touch';
export { createHistoryPager } from './datafeed';
export type {
  BarsSubscriptionParams,
  HistoryPage,
  HistoryPagerHandle,
  HistoryPagerOptions,
  HistoryRequest,
  TradingDataProvider,
} from './datafeed';

// 外壳组件（DOM 覆盖层）
export {
  canvasOfChart,
  createAxisGestures,
  createChartKeyboard,
  createChartSurface,
  createCountdown,
  createCrosshair,
  createExtremaMarkers,
  createPriceLine,
  createSeriesLegend,
  createSessionLines,
  formatCountdown,
} from './shell';
export type {
  AxisGestures,
  AxisGesturesOptions,
  ChartKeyboard,
  ChartKeyboardOptions,
  ChartSurface,
  ChartSurfaceOptions,
  CountdownHandle,
  CountdownOptions,
  CrosshairHandle,
  CrosshairOptions,
  CrosshairPointer,
  ExtremaMarkers,
  ExtremaMarkersOptions,
  ExtremaRow,
  PriceLineHandle,
  PriceLineOptions,
  SeriesLegendHandle,
  SeriesLegendOptions,
  SessionLinesHandle,
  SessionLinesOptions,
  SurfaceBox,
  TimeAxisHit,
  ValueAxisHit,
} from './shell';
