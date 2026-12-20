/**
 * 画线工具（对外出口）。
 *
 * - `./types`   类型与契约（Drawing / DrawingDefinition / DrawingPrimitive / DrawingDocument v2）
 * - `./tools`   工具定义、几何计算、注册表（16 个内置工具）
 * - `./layer`   SVG 覆盖层（渲染 / 命中 / 拖拽 / 撤销重做 / 序列化）
 */

export { createDrawingLayer } from './layer';
export { clipLine, clipSegmentToBox, getDrawingTool, listDrawingTools, registerDrawingTool, requiredPoints } from './tools';
export { DRAWING_KINDS } from './types';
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
} from './types';
