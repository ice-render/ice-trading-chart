import type { Series } from './math';

/** 参数值：数值 / 数值列表（多周期均线）/ 下拉 / 开关。 */
export type IndicatorParamValue = number | string | boolean | number[];

/** 指标实例的参数表（键是 spec.id）。 */
export type IndicatorParams = Record<string, IndicatorParamValue>;

export type IndicatorParamType = 'number' | 'numbers' | 'select' | 'boolean';

export interface IndicatorParamSpec {
  id: string;
  label: string;
  type: IndicatorParamType;
  default: IndicatorParamValue;
  min?: number;
  max?: number;
  step?: number;
  /** 只接受整数（周期类）。 */
  integer?: boolean;
  /** select 的候选项。 */
  options?: Array<{ value: string; label: string }>;
}

/**
 * 指标的输入：**按列**给，不给「每根一个对象」。
 *
 * 上百万根时逐根建对象是纯浪费；控制器按数据版本建一次数组，所有指标共享。
 */
export interface IndicatorInput {
  count: number;
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: Array<number | null>;
  /** 每根的类目标签（与 count 对齐）。构造系列数据项时用。 */
  x: unknown[];
}

export type IndicatorColorKey = 'up' | 'down' | 'neutral' | 'accent' | 'cool' | 'violet' | 'warm';

/** 指标输出的一条系列。 */
export interface IndicatorSeriesSpec {
  /** 指标内的唯一键（决定系列 id 后缀，如 `ma7` / `dif`）。 */
  key: string;
  /** 图例 / 提示框里显示的名字（如 `MA(7)` / `DIF`）。 */
  label: string;
  data: Series;
  style: 'line' | 'histogram' | 'area' | 'scatter';
  color?: string;
  colorKey?: IndicatorColorKey;
  /** 取控制器调色板的第几项（叠加多条均线时用）。 */
  paletteIndex?: number;
  lineWidth?: number;
  dashed?: boolean;
  barWidth?: number;
  /** 柱状系列按正负上色（≥ 0 用涨色，< 0 用跌色）。 */
  colorBySign?: boolean;
}

export interface IndicatorGuide {
  value: number;
  color?: string;
  dashed?: boolean;
  lineWidth?: number;
}

export interface IndicatorOutput {
  series: IndicatorSeriesSpec[];
  /** 水平参考线（副图画成标注线）。 */
  guides?: Array<number | IndicatorGuide>;
  /** 输出自带的轴域（优先于描述符的 axis 规则）。 */
  axis?: { min?: number; max?: number };
}

/** 副图/叠加的轴域规则。 */
export interface IndicatorAxisSpec {
  /** 固定下限（如 RSI 的 0）。 */
  min?: number;
  /** 固定上限（如 RSI 的 100）。 */
  max?: number;
  /** 把 0 纳入量程（柱状 / 振荡器）。 */
  includeZero?: boolean;
  /** 上下各留的比例（数据跨度的比例），默认 0。 */
  padding?: number;
  /** 以 0 为对称中心（MACD 那种）：峰值 × (1 + padding)。 */
  symmetricZero?: boolean;
}

/**
 * 指标描述符：**加一个指标 = 写一个 compute + 一份参数表**。
 *
 * 面板、图例、副图、预热期对齐、流式更新都由控制器统一处理，不需要每个指标再写一遍 option 装配。
 */
export interface IndicatorDescriptor {
  id: string;
  /** 展示名（工具条 / 选择器）；具体序列名由 compute 的 label 给。 */
  title: string;
  kind: 'overlay' | 'pane';
  params: IndicatorParamSpec[];
  axis?: IndicatorAxisSpec;
  compute(input: IndicatorInput, params: IndicatorParams): IndicatorOutput;
}
