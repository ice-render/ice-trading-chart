/**
 * 画线工具的类型与公共契约。
 *
 * 画线按**数据坐标**持久化（x 是类目标签、y 是价格），投影到画布再做 SVG 绘制；
 * 每个工具是一个 `DrawingDefinition`（锚点数 + 几何生成），新增工具 = 注册一个定义。
 */

export type DrawingKind =
  | 'hline'
  | 'vline'
  | 'trend'
  | 'ray'
  | 'extended'
  | 'hline_ray'
  | 'crossline'
  | 'channel'
  | 'fib'
  | 'fib_ext'
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'text'
  | 'measure'
  | 'position';

export const DRAWING_KINDS: DrawingKind[] = [
  'hline',
  'vline',
  'trend',
  'ray',
  'extended',
  'hline_ray',
  'crossline',
  'channel',
  'fib',
  'fib_ext',
  'rect',
  'ellipse',
  'arrow',
  'text',
  'measure',
  'position',
];

export interface DrawingPoint {
  /** 类目标签。带日期的标签由调用方保证唯一。 */
  x: unknown;
  /** 价格。 */
  y: number;
}

export interface DrawingStyle {
  color?: string;
  lineWidth?: number;
  lineDash?: number[];
  fill?: string;
  fontSize?: number;
  opacity?: number;
}

export interface Drawing {
  id: string;
  kind: DrawingKind;
  points: DrawingPoint[];
  /** 旧字段（与 style.color 等价；style.color 优先）。 */
  color?: string;
  /** 旧字段（文字工具的文本也读它）。 */
  label?: string;
  /** 文字工具的内容。 */
  text?: string;
  style?: DrawingStyle;
  locked?: boolean;
  hidden?: boolean;
}

/** 序列化 v2（`load()` 同时接受 v2 与旧的数组形式）。 */
export interface DrawingDocument {
  version: 2;
  items: Drawing[];
}

export interface DrawingPrimitiveBase {
  /** 额外命中宽度（细线用透明粗线放大命中区，可选）。 */
  hitWidth?: number;
}

export type DrawingPrimitive =
  | (DrawingPrimitiveBase & { type: 'line'; x1: number; y1: number; x2: number; y2: number; dash?: boolean })
  | (DrawingPrimitiveBase & { type: 'rect'; x: number; y: number; width: number; height: number; fill?: string })
  | (DrawingPrimitiveBase & { type: 'ellipse'; cx: number; cy: number; rx: number; ry: number; fill?: string })
  | (DrawingPrimitiveBase & { type: 'path'; d: string; fill?: string; stroke?: boolean })
  | (DrawingPrimitiveBase & {
      type: 'text';
      x: number;
      y: number;
      text: string;
      align?: 'start' | 'middle' | 'end';
      baseline?: 'auto' | 'middle' | 'hanging';
      color?: string;
      fontSize?: number;
    });

export interface DrawingGeometryContext {
  plot: { x: number; y: number; width: number; height: number };
  /** 数据坐标在类目域里的下标（测量工具算相差几根）。 */
  dataIndexOf?: (x: unknown) => number;
}

export type DrawingGeometryBuilder = (
  points: Array<[number, number]>,
  ctx: DrawingGeometryContext,
  drawing: Drawing
) => DrawingPrimitive[];

export interface DrawingDefinition {
  kind: DrawingKind;
  title: string;
  /** 需要几个锚点（固定）。 */
  points: number;
  geometry: DrawingGeometryBuilder;
  defaultStyle?: DrawingStyle;
  defaultText?: string;
}

export interface DrawingLayerOptions {
  /** 覆盖层挂在哪个容器上；默认用画布的父元素（要求它是 `position: relative`）。 */
  container?: HTMLElement;
  /** 默认线色。 */
  color?: string;
  /** 选中态线色。 */
  activeColor?: string;
  /** 锚点半径（px），默认 4。 */
  handleRadius?: number;
  /** 图形集合变化（增 / 删 / 拖完 / 撤销重做 / 改样式）时回调。 */
  onChange?: (drawings: Drawing[]) => void;
  /** 撤销栈上限，默认 100。 */
  historyLimit?: number;
}

export interface DrawingLayer {
  list(): Drawing[];
  add(drawing: Omit<Drawing, 'id'> & { id?: string }): Drawing | null;
  remove(id: string): boolean;
  clear(): void;
  select(id: string | null): void;
  selected(): Drawing | null;
  /** 覆盖整套图形（反序列化）；接受旧数组或 `DrawingDocument` v2。 */
  load(drawings: Drawing[] | DrawingDocument): void;
  /** 序列化（旧兼容：数组形式）。 */
  dump(): Drawing[];
  /** 序列化 v2（带版本号）。 */
  serialize(): DrawingDocument;
  /** 局部更新（样式 / 文本 / 锁定 / 隐藏 / 锚点；锁定后不能改锚点）。 */
  update(id: string, patch: Partial<Pick<Drawing, 'color' | 'label' | 'text' | 'style' | 'locked' | 'hidden' | 'points'>>): boolean;
  /** 进入「按锚点数逐个点击」的交互模式；`null` 退出。 */
  setMode(kind: DrawingKind | null): void;
  mode(): DrawingKind | null;
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  /** 按当前比例尺重画。 */
  refresh(force?: boolean): void;
  destroy(): void;
}
