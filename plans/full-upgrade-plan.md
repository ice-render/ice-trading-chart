# 全面补全计划（分析工作台级升级）

> **执行进度（2026-12-20）**：批次 1~8 已在 `feat/v0.6-foundation` 落地并逐批提交（`edb1f50` → `c5c157e` → `8976cea` → `38a35c2` → `829a7dd` → `4e03bff` → `d846d6a` → 本批）。
> 已完成：指标框架 + 23 指标 + 选择器/模板、外壳组件模块（键盘已接示例页）、画线 N 点框架 + 16 工具 + 撤销重做 + v2 序列化、图表类型注册表（9 类型）+ 时区/会话日历工具、状态快照/布局存储/多图网格/对比/导出、预警引擎 + 回放控制器、交易执行层（订单/持仓/止盈止损线 + 适配器契约 + 逐笔成交）、i18n/a11y/触屏/数据分页。
> 尚未接线到示例页 UI 的库能力：外壳组件（准星/价线/图例/极值/会话线/标尺）、画线新工具与对象列表、布局/保存/导出/对比、预警面板/回放条、时间/日历选择器；真百分比/指数/倒置轴待上游 `ScaleType` 扩展或数据归一化方案；阶梯/基线/HLC 面积与 Volume Profile/Pivot 待补；上游 `ice-chart` / `ice-render` 未改动。

> 状态：**待执行** · 基线：`0.5.0` @ `d65496f` · 上游实测：`@damoqiongqiu/ice-chart` **0.30.19**
>
> 约束：不改 `ice-render`；动 `ice-chart` 必须先确认；仓库内源码/文档/示例/测试/提交信息不写第三方产品名；每个版本在开发分支完成 → 合并 `main` → 双推（`origin` + `github-origin`）；破坏性变更只记 CHANGELOG 的「### 变更（破坏性：…）」。

## 1. 目标与验收

把 0.5.0 的「实时合约盘面内核」升级为 **开箱即用的交易图表库 + 分析工作台**：装上库就能看图分析，而不是装库后照抄 `examples/terminal.html`。

| 能力 | 0.5.0 | 目标（1.0） |
|---|---|---|
| 图表类型 | 4（蜡烛/空心/折线/面积） | 11~15（+ OHLC bars / HLC bars / 柱状 / 阶梯 / 基线 / 带标记折线 / HLC 面积 / Heikin Ashi；Renko / Line break / Kagi / P&F 为可选档） |
| 技术指标 | 6 个纯函数，UI 只挂 5 个 | 25~30（注册表 + 参数 schema + 自动面板/图例/副图；常用第一档 20 个） |
| 画线工具 | 4 | 18~22（N 点框架 + 样式面板 + 撤销重做 + 对象列表 + 模板） |
| 坐标轴 | 线性/对数/百分比（仅标签） | + 真百分比 / 指数 100 / 倒置 / 多值轴 / 手动锁定（部分需上游） |
| 时间 | 1s~1w，应用喂类目标签 | + 时区 / 12-24h / 会话日历 / 日期范围 / 跳到日期 / 倒计时 |
| 预警 | 0 | 客户端条件引擎（6 类条件）+ 画线/指标条件 + 日志 / 回调 / 通知适配器 |
| 回放 | 0 | 单图回放（播放/暂停/单步/0.5~50x/跳到日期），指标与画线可用 |
| 多图/布局 | 单图多 pane | 1/2/3/4/6/8 网格 + 十字线/时间/品种/周期/画线同步 + 全状态快照/模板 |
| 对比叠加 | 0 | 绝对/百分比/倒置对比，多价格系列独立量程 |
| 交易执行 | 盘口/深度/仓位 store | + 订单线/持仓线（可拖改单）/止盈止损线/成交标记 + 适配器接口 + 逐笔成交组件 |
| 导出 | 无（SVG 画线不随图导出） | PNG（含画线叠加）+ CSV |
| 开箱外壳 | 示例页自己画 | 十字准星 / 最新价线 / 图例 / 倒计时 / 右键菜单 / 键盘 / 参数弹窗 全部库组件 |
| i18n / 无障碍 / 触屏 | zh/en；部分 aria | 可扩展多语言 + RTL 基础 + 键盘导航/数据表 + 触屏手势 |

## 2. 设计原则

1. **注册表驱动**：指标、图表类型、画线工具都走 `register*(descriptor)`；新增能力只加定义文件，不改工具条/示例页。工具条不存真相，只从 controller 读状态（沿用 0.4/0.5 纪律）。
2. **库优先**：凡是在 `examples/terminal.html` 里对用户可见的通用交互，都先落成库组件；示例页只留业务（订单模拟、网关、演示数据）。
3. **语义与渲染分离**：沿用 `candlestick` 交易语义 + `renderAs` 渲染分离；任何图表类型都不丢 OHLC 读数、影线量程、成交量、提示框。
4. **类目轴纪律**：等宽类目轴是性能与命中准确性的根；变周期类型（Renko 等）必须产出唯一类目 key，并明确「只在已加载窗口上重算」的语义。
5. **上游边界**：只吃 `ice-chart` 公开导出面；`ice-render` 一行不改；需要上游新增能力先写提案、经确认再动。
6. **兼容性**：0.x 内新增一律可选字段 + 新导出；改公共行为或序列化格式（画线 JSON v2、peer 下限）必须写破坏性小节 + 迁移函数。
7. **性能护栏**：每版本跑 `verify:full` + 1M 场景基准不回退（当前：1M 根+量柱+均线 ≈66.7ms/帧；30 万根实时 60fps）。

## 3. 阶段与节奏

| 版本 | 工作流 | 内容 | 依赖 | 估算（人周） |
|---|---|---|---|---|
| 0.6.0 | A 地基 | 指标框架 + 外壳组件库化 | — | 3~4 |
| 0.7.0 | B 指标生态 | 20 个指标 + 选择器/模板 + 多 pane 管理 | A | 3~4 |
| 0.8.0 | C 画线 | N 点画线框架 + 18~22 工具 + 属性/撤销/对象列表 | A | 4~6 |
| 0.9.0 | D 图表类型/坐标/时间 | 7 个便宜类型 + Heikin Ashi + 坐标轴/时间增强 | A | 4~6 |
| 0.10.0 | E 多图/布局/对比 | 状态快照 + 网格布局 + 同步 + 对比叠加 + 导出 | A | 3~4 |
| 0.11.0 | F 预警/回放 | 预警引擎 + 回放控制器 | A, C | 4~5 |
| 0.12.0 | G 交易执行 | 订单/持仓线 + 逐笔成交 + 适配器 | A, C, E | 3~4 |
| 1.0.0 | H 工程化 | i18n/无障碍/触屏/数据接口/文档/稳定化 | A~G | 3~5 |

- 单开发约 **27~38 人周（6~9 个月）**；2 人并行约 **3.5~4.5 个月**。
- A/B/C/E/F/G 可独立发版，不必等齐；D 的变周期类型与 scale 上游扩展可后置或砍。
- 每个阶段内部：小任务提交 → 阶段门禁 `verify:full` → 合并 `main` → CHANGELOG → 双推；`npm publish` 需单独确认。

## 4. 分阶段计划

### A｜0.6.0 地基（3~4 周）

**目标**：把「指标」与「图表外壳」从示例页里抽成可复用基础设施，后续所有工作流都在这上面长。

#### A1 指标框架
- 新增 `src/indicators/registry.ts`、`src/indicators/controller.ts`、`src/indicators/types.ts`、`src/indicators/builtin.ts`；现有 `src/indicators.ts` 保留公开导出名（`sma/ema/bollinger/macd/rsi/stdev/createOverlaySeries/createMacdPaneOption/createRsiPaneOption`），内部委托注册表。
- Descriptor 草案：

```ts
export interface IndicatorParamSpec {
  id: string;
  label: string;
  type: 'number' | 'select' | 'boolean';
  default: number | string | boolean;
  min?: number; max?: number; step?: number; integer?: boolean;
  options?: Array<{ value: string; label: string }>;
}
export interface IndicatorOutput {
  series: Array<{
    key: string;
    data: Series;
    style: 'line' | 'histogram' | 'area' | 'band';
    colorKey?: 'up' | 'down' | 'neutral' | 'accent' | 'warm' | 'cool';
  }>;
  axis?: { includeZero?: boolean; padding?: number };
  guides?: number[];
}
export interface IndicatorDescriptor {
  id: string; title: string; kind: 'overlay' | 'pane';
  params: IndicatorParamSpec[];
  defaultPaneWeight?: number;
  warmup?(params: Record<string, number>): number;
  compute(candles: Candle[], params: Record<string, number>): IndicatorOutput;
}
```

- `createIndicatorController({ chartOf, stack, getCandles, messages, theme, onPaneChange })`：`add/remove/toggle/list/setParams/update/getState/subscribe/destroy`；自动决定叠加系列 vs 建副图；预热期 null 保留且与 K 线同 x（沿用 `xFrom`）；流式更新走 `chart.batch()` 节流；参数变化只重建该指标。
- `buildIndicatorOption(descriptor, candles, params, extra)`：把 `IndicatorOutput` 变成 `createOverlaySeries` / 通用副图 option（替代 MACD/RSI 专用构造器的硬编码）。
- `createToolbarIndicatorHost(controller)`：给 `createChartToolbar` 的 `host.indicators()/onToggleIndicator`，应用不再手写适配。
- `createIndicatorSettingsForm(descriptor, values, onChange, { messages })`：按 schema 自动生成参数表单（后续 B 的面板复用）。
- 迁移现有 5 个指标为内置 descriptor；`tests/indicators.test.ts`、`tests/toolbar.test.ts` 全绿；新增 `tests/indicators-registry.test.ts`、`tests/indicators-controller.test.ts`（增删/切参/流式更新/预热期/同 x 对齐）。

#### A2 外壳组件库化（`src/shell/`，每文件一职责 + 一测）
| 模块 | 职责（从 terminal.html 抽取） | 关键约束 |
|---|---|---|
| `crosshair.ts` | 自由跟指针十字准星：竖线贯穿 pane 栈、横线限当前 pane、磁吸 OHLC、读数按 pane 量纲 | 标尺上不出横线；不跟数据点；几何签名不变不写 DOM |
| `priceLine.ts` | 最新价虚线 + 右轴价签 + 出视野钉上/下沿、不压副图 | 价签精度跟 `pricePrecision` |
| `paneTitle.ts` | 每 pane 一行图例：OHLC/量/指标读数、涨跌着色、无悬停读最后一根真实 K、主图水印 | 只在签名变化时写 DOM |
| `countdown.ts` | K 线倒计时（按周期时长） | 时间源可注入 |
| `axisMenu.ts` | 价格轴右键：自动/线性/对数/百分比（D 阶段加倒置/指数） | 只在标尺上响应 |
| `keyboard.ts` | ←→ 平移、↑↓ 缩放、+/- 缩放、Home 回最新 | 与手势共用夹取与「跟盘→手动」状态机 |
| `extrema.ts` | 可见窗口最高/最低价短横线 + 价格 | 与量程同源 |
| `sessionLines.ts` | 每日首根会话分隔线 | 关闭时清干净 DOM |
| `chrome.ts` | `createChartChrome({ stack, ... })` 组合件 + 开关状态 | 全部组件可单装 |

- 测试：每组件单测（投影/边界/开关）+ e2e 沿用现有十字准星、价签、图例、倒计时、右键菜单用例。
- 现有 e2e 44 条必须原样全绿（等价迁移，不改交互结果）。

#### A3 示例页回归
- `examples/terminal.html` 改为消费 `src/shell/*` 与指标 controller（目标删掉 1500+ 行自绘外壳）；`?toolbar=simple|custom|replace|none` 仍可用。
- 新增 e2e：指标框架默认路径（工具条加一个指标 → 面板/图例/副图出现）。

#### A4 文档
- README 增「开箱组件」「指标注册表」两节；CHANGELOG 0.6.0；AGENTS 补「注册表模式」「外壳库化」两条。

**验收**：`npm run verify:full` 全绿；新指标只加一个 descriptor 文件就能出现在工具条/面板；示例页行数显著下降；性能基准不回退。

---

### B｜0.7.0 指标生态（3~4 周）

**B1 指标第一档（20 个，纯函数 + descriptor + 单测样本对拍）**
- 波动：ATR、Parabolic SAR、SuperTrend、Keltner、Donchian
- 动量：KDJ/Stochastic、Stochastic RSI、CCI、ADX/DMI、Williams %R、ROC/Momentum
- 量价：OBV、MFI、VWAP（会话 + 锚定）、Volume Profile（可见区间/会话，专用渲染；列存友好）
- 均线族：WMA、VWMA、SMMA(RMA)、Ichimoku、Pivot Points（标准 + 斐波）
- 每个指标：`src/indicators/<id>.ts`（compute + descriptor）、`tests/indicators-<id>.test.ts`（固定样本 + 边界：不足周期/全相同值/单边市/缺口/停牌）；比较口径手算或独立实现对拍。
- 第二档（可选，后续版本）：TRIX、DPO、Aroon、Chaikin、Elder Ray、ZigZag、Fractals、Squeeze、Linear Regression Channel、Anchored VWAP。

**B2 指标选择器与模板**：`src/indicatorPicker.ts`（搜索、收藏、主图/副图分组、参数预览、添加/删除）；参数模板（每指标保存/加载，存储适配器注入）；参数弹窗由 schema 自动生成。

**B3 多 pane 管理**：`panes.ts` 增加拖拽分隔线调高、单 pane 最大化/还原、折叠、顺序调整、副图上限与默认权重；图例点击隐藏/删除指标。

**B4 指标读数**：副图图例显示 `名称(参数)`、值随涨跌着色、无悬停读最后一根；十字光标在副图按副图量纲读数。

**验收**：示例页指标面板 20+ 个，全部可开关/调参/多副图；1M 场景叠 3 个指标不回退超过 1.5x（记录进 CHANGELOG）。

---

### C｜0.8.0 画线与标注（4~6 周）

**C1 框架**：`src/drawing/` 重构为目录（保留 `createDrawingLayer` 公开 API 兼容）
- `types.ts`：`DrawingDefinition`（三点以上/动态点由定义声明）、`DrawingInstance`（`points` 锚点 + style + locked/hidden + extra）、`DrawingPrimitive`（line/ray/segment/rect/ellipse/path/text/fill）。
- `registry.ts`：`registerDrawingTool(descriptor)` / `listDrawingTools()`；`geometry.ts`（点线距离、命中、包围盒）；`layer.ts`（SVG 覆盖层，`list/add/remove/clear/select/load/dump/setMode/mode/refresh/destroy` 保持）。
- 序列化 v2：`{ version: 2, items: [...] }`；`load()` 自动迁移 v1 的 4 种旧图形；`dump()` 默认 v2。
- 磁吸：OHLC 四价 / 高低点 / 网格，按 Ctrl 临时关闭。

**C2 工具集（先 15 个 P0，再 4~7 个 P1）**
- P0：趋势线、射线、延长线、水平线、水平射线、竖直线、十字线、平行通道、斐波那契回撤、斐波那契扩展、矩形、椭圆、箭头、文字/标注、测量（价差/柱数/时间/百分比）、多空仓位工具（17）
- P1：回归通道、安德鲁分叉、斐波那契时间区、画刷（freehand）、形态 XABCD（可选）、Gann 扇形（可选）

**C3 交互与编辑**
- 多选（Shift 点选 + 框选）、整体平移、锚点拖拽、Alt 拖拽克隆、Del 删除、Esc 取消；
- 撤销/重做（命令栈 + Ctrl/Cmd+Z / Shift+Z）、复制/粘贴（Ctrl/Cmd+C/V）；
- 样式：颜色/线宽/线型/透明度/填充/字号；`createDrawingStylePanel`；默认样式模板（templates）；
- 锁定/隐藏 + `createDrawingObjectList`（显隐、锁定、定位、删除）；
- `createDrawingToolbar` 统一左侧图标条（不再由示例页拼）；工具条 `drawings` 项打开同一状态。

**C4 导出与联动**：画线随 PNG 导出（SVG 序列化 → Image → canvas 合并）；`onChange`/`onSelect` 事件完整（为 F 预留条件钩子）；`src/annotations.ts` 事件标记（基于上游 annotation/marks，另行，不进画线 JSON）。

**验收**：原 4 工具 e2e 全绿；新增 e2e：绘制/拖动/改样式/撤销重做/对象列表/导出含画线；v1 JSON 可 load 并存成 v2。

---

### D｜0.9.0 图表类型、坐标轴与时间（4~6 周）

**D1 类型注册表**：`src/chartTypes/`：`registerChartType({ id, title, toSeries(data, opts) })`；工具条类型菜单由注册表驱动。

**D2 便宜类型（约 1 周）**：OHLC bars、HLC bars、柱状、阶梯、基线、带标记折线、HLC 面积；Heikin Ashi（派生数据，读数/提示框显示 HA 价并在图例标注；指标口径默认 HA 价，选项可切原始收盘，写文档）。

**D3 变周期类型（可选档，2~3 周，不阻塞 0.9.0）**：Line break、Renko、Kagi、P&F —— 纯函数变换 + 唯一类目 key；**只基于已加载窗口重算**，补载历史后重建，实时只追加最新砖；每类至少 1 单测 + 1 e2e。

**D4 坐标轴**
- 真百分比 / 指数 100 / 倒置：需上游 `ScaleType` 或 `AxisOption` 扩展（当前仅 `linear/category/time/log`）；**先提案确认，未确认前保留标签口径并标注限制**；
- 多值轴：每个叠加系列可选 `left/right/own`（上游 `yAxis` 数组已支持，0.30.19）；
- 手动量程锁定（沿现有 `axisView`）。

**D5 时间** `src/time/`
- 时区（`Intl.DateTimeFormat`）、12/24 小时制、会话日历（休市/半日市/节假日）、扩展时段标记、窗口自适应时间格式；
- `createDateRangeControl`（跳到日期、日期范围缩放）；`countdown` 按会话状态（交易/休市/集合竞价）。

**验收**：图表类型 11+；轴菜单按上游许可落地；新类型不丢成交量/提示框/抬头；时区/12-24h/会话 e2e。

---

### E｜0.10.0 多图、布局、对比与导出（3~4 周）

**E1 状态快照** `src/state/`：`captureChartState(chart, { stack })` / `applyChartState(chart, state, { stack })` —— 覆盖 symbol/interval/图表类型/指标（参数与显隐）/画线 v2/视图窗口（x 与各 y 轴）/主题/语言；底层用上游 `chart.toJSON()` / `fromJSONObject()`（0.30.19）+ 函数字段补丁（formatter 等）+ trading 层状态；schema 版本化 + 迁移；`createLocalStorageLayoutStore(namespace)`。

**E2 多图网格**：`createChartLayout(container, { rows, cols, cells })`，支持 1/2/3/4/6/8；`sync` 组：十字线 / 时间域 / 缩放 / 品种 / 周期 / 画线（可选）；同步用事件 + 去抖，避免互相回写环。

**E3 对比叠加**：`addCompare({ data, mode: 'absolute' | 'percent' | 'invert', axis })` → 派生系列 + 图例/读数/移除；百分比按可见窗口首根归一；多价格系列独立量程。

**E4 导出**：`exportChartPNG({ includeDrawings, background })`（canvas + SVG 覆盖层合成，导出前 `finishAnimations()`）；`exportChartCSV(source)`。

**验收**：双图/四图同步与刷新恢复 e2e；对比两条标的 e2e；PNG 含画线（像素抽样验证）。

---

### F｜0.11.0 预警与回放（4~5 周）

**F1 预警引擎** `src/alerts/`
- 条件：价格上穿/下穿、进入/离开区间、涨跌幅阈值、指标条件（金叉死叉/上穿下穿/阈值）、画线触碰（水平线/趋势线）、自定义 predicate；AND/OR 组合上限 5 条；
- 触发：每根收盘 / 盘中 tick；同 bar 去重（可设重复提醒）；动作：回调 / 事件 / 浏览器 Notification 适配器 / Webhook（交给应用）；
- 可视化：价格预警水平线 + 标签、画线预警图标；`createAlertsPanel` + 工具条自定义项示例；日志（内存 + 可注入存储）。

**F2 回放** `src/replay/`
- `createReplayController({ candles, startIndex, speed })`：`play/pause/step(±1)/setSpeed(0.5~50x)/seek(date|index)`；按原始 bar 时间间隔或固定速率推进；
- 接图表：喂「截断到光标」的数据（复用 `createCandleStream.load(..., { replace: true })` 或 `setData`）；指标自动重算（依赖 A 的 controller）；画线保留；退出恢复全量；
- `createReplayBar`（播放/暂停/单步/速度/进度）+ 工具条入口。

**验收**：预警单测（每类条件 + 去重 + 组合）+ 流式触发 e2e；回放 e2e（开始/步进/加速/退出恢复）。

---

### G｜0.12.0 交易执行层（3~4 周）

**G1** `src/trading/` `createTradeLayer({ chart, adapter, orders, positions, fills })`
- 订单线（买/卖色、价格数量、拖价改单 → `adapter.modifyOrder`、右键改单/撤单）、持仓线（开仓价/盈亏/强平价）、止盈止损线、成交标记（B/S 箭头）；
- 拖价吸附（tick size）、多线冲突处理；覆盖层方案（HTML/SVG vs 上游 marks）先做 1 天原型比较，优先复用现有投影/命中；
- Broker 适配器接口：`placeOrder / modifyOrder / cancelOrder / closePosition` + `orders/positions/fills` 事件；示例页模拟网关实现它（不改撮合逻辑）。

**G2** `src/tradeTape.ts`（逐笔成交：时间/价格/数量/方向，按数量着色，最多保留 500 条）；盘口 `onPriceClick` 标准化事件；可选 `createMarketPanel`（盘口 + 逐笔组合）。

**G3** 仓位/账户辅助纯函数（未实现盈亏、保证金、强平价；把示例页公式上收，不改业务）。

**验收**：订单线拖拽 → adapter 调用记录（mock）；持仓线随现价更新；逐笔成交 e2e。

---

### H｜1.0.0 工程质量与平台化（3~5 周）

- **H1 i18n**：messages 分模块，新增 4 语言（ja/ko/zh-TW/es 起步）+ 缺省回退；日期/时间/百分比格式；RTL 基础。
- **H2 无障碍**：工具条/菜单/画线面板/对话框全键盘可达、aria、焦点圈；接入上游 `getDataTable()` 做 `createA11yDataTable`；主题对比度校验。
- **H3 触屏/移动端**：单指拖动平移、双指捏合缩放、长按右键菜单、命中区放大、`touch-action`；移动端视口 e2e。
- **H4 数据接口**：`TradingDataProvider` 契约（订阅 / 历史分页 / 回补）+ `createHistoryPager`（去重、并发上限、缺口检测）；事件标记/新闻钩子（数据 → markers）。
- **H5 稳定性与交付**：修偶发「标尺上下拖」e2e；1M 根 + 多指标 + 画线基准进 CI 记录；README/API 文档全量更新；AGENTS 增补；示例页拆分（`terminal.html` + `playground.html`，可选）。

**验收**：`verify:full` 连续 3 次无 flake；bench 记录；公开 API 文档全覆盖；发布 1.0.0。

## 5. 上游边界与待确认事项

1. **不改 `ice-render`**（铁律）。
2. **需要 `ice-chart` 新增（先写提案，确认后再动）**：真百分比 / 指数 100 / 倒置的 `ScaleType` 或 `AxisOption` 扩展（当前只有 `linear/category/time/log`）。
3. **0.30.19 已公开、计划直接吃**（无需上游改动）：`ChartSnapshot`（`toJSON / fromJSONString / fromJSONObject / ICEChart.restore`）、`addMark / removeMark`、`AnnotationOption`、`getDataTable()`、`toDataURL / toBlob`、`legend / crosshair` option、多 `yAxis` 数组。
4. **peer 下限策略**：A~D 保持 `^0.30.1`；E/H 若依赖 0.30.19 的 API，把 peer 下限抬到 `^0.30.19`（改动写 CHANGELOG 并在发版前确认），或做特性探测降级。
5. `devDependencies` 声明当前是 `^0.30.11`（实测装到 0.30.19），是否顺手对齐到 `^0.30.19`。

## 6. 风险登记

| 风险 | 影响 | 应对 |
|---|---|---|
| 变周期类型与类目轴/无限历史冲突 | 高 | 只做已加载窗口重算 + 唯一类目 key；可选档、后置、可砍 |
| 外壳抽离导致既有交互回归 | 中 | 等价迁移 + 现有 44 条 e2e 守住；签名驱动 DOM 不变 |
| SVG 画线不进 PNG / 不进 canvas 导出 | 中 | C4 做合成导出并用像素抽样验收；后续再评估迁移上游 marks |
| 指标重算拖慢 1M 场景 | 中 | `xFrom` + `chart.batch()` + 只重建变更指标；bench 护栏 |
| peer 下限上抬影响既有接入方 | 中 | 与发版节奏绑定、写迁移说明、优先特性探测 |
| 示例页大重构失稳 | 中 | 小提交、每步 e2e、保留全部查询参数模式 |
| 范围蔓延（100+ 指标、平台外延、脚本语言） | 高 | 按本计划的明确不做清单执行；新需求走独立立项 |

## 7. 明确不做 / 另立项目

- 自选表、新闻/RSS、详情页、选股器、经济日历、观点社区等**平台外延**（另立项；本期最多提供数据钩子）。
- 指标脚本语言/运行时（先 descriptor 扩展；若确需，另评估上游表达式/沙箱）。
- 交易所撮合、账户、风控后端与真实 broker 对接（只定适配器契约与模拟实现）。
- K 线形态自动识别（头肩/三角等）、季节性、基本面数据。
- 100+ 指标长尾：按第一档 20 个先落地，其余按需增补。
- 引擎渲染策略（滚动 blit、光栅缓存等属于 `ice-render`，禁止改）。

## 8. 立即启动（0.6.0 任务清单）

分支：`feat/v0.6-foundation`（从 `main` 切），TDD，每任务小提交。

- [ ] **A-1** `src/indicators/types.ts` + `registry.ts`：descriptor 类型、`registerIndicator / getIndicator / listIndicators` + 单测
- [ ] **A-2** `buildIndicatorOption` + `controller.ts`：增删/切参/流式更新/副图创建 + 单测
- [ ] **A-3** 迁移 MA/EMA/BOLL/MACD/RSI 为内置 descriptor，公开导出名不变，既有单测全绿
- [ ] **A-4** `createToolbarIndicatorHost` + `createIndicatorSettingsForm` + 测试
- [ ] **A-5** `shell/crosshair.ts`、`shell/priceLine.ts`、`shell/paneTitle.ts` + 单测
- [ ] **A-6** `shell/countdown.ts`、`shell/axisMenu.ts`、`shell/keyboard.ts`、`shell/extrema.ts`、`shell/sessionLines.ts`、`shell/chrome.ts` + 单测
- [ ] **A-7** `examples/terminal.html` 改用库组件 + 新 e2e + 45 条旧 e2e 全绿
- [ ] **A-8** README / CHANGELOG / AGENTS → `npm run verify:full` → 合并 `main`
