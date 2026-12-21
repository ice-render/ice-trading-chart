# ice-trading-chart · 金融交易图表

![npm](https://img.shields.io/badge/npm-ice--trading--chart-blue)
[![license](https://img.shields.io/npm/l/ice-trading-chart.svg)](./LICENSE)

构建在 [ice-chart](https://github.com/ice-render/ice-chart) 之上的**交易图表库**：K 线、影线命中、
OHLC 提示框、含影线的价格轴量程。

它不是又一个图表库 —— 命中测试、事件派发、缩放平移、跨图联动、序列化全部由
`ice-chart` / `ice-render` 承担；本包只做**交易语义**这一层。

依赖方向是单向的，`ice-chart` 不知道交易这件事存在：

```
ice-trading-chart  →  ice-chart  →  ice-render
```

### 内核版本要求：要求 ≥ 0.30.1，推荐 ≥ 0.30.22；真百分比 / 指数 100 / 倒置轴与刻度密度需 ≥ 0.30.21

**列存（虚拟）系列、惰性原始点、环形缓冲都是 `ice-chart` 的能力**，本包只做交易语义的装配：

| 档 | 版本 | 为什么 |
|---|---|---|
| **要求** | `@damoqiongqiu/ice-chart` **≥ 0.30.1** | 这是**架构完整**的第一版：列存系列 + 惰性原始点（自定义系列也能开列存）+ 环形缓冲。低于它，K 线会退回「每根一个 `DataPoint`」的老路（10 万根多占 5~6MB）。 |
| **推荐** | **≥ 0.30.22** | 在 0.30.1 之上是**性能与外观**改进：更新流水线的增量（**一次更新只跑一遍归一化**、类目域增量、稠密轴标签、视窗裁剪下的类目查表）+ 两处裁剪（高亮环、直角坐标系列）+ **远景密度**（柱子按像素列聚合、类目表逐项相同时复用、类目轴上的虚拟折线）+ **`chart.batch()` 同帧批合并**（本仓的滚动看盘已用：1M + 量柱那档 tick 7.0 → 2.6ms）。0.30.22 起补上**类目轴惰性原始点的可见窗口**（1M 根缩放 300 根：K+量柱+MA 单帧 16–20ms → **~1.4ms**；量柱缩放后按可见根数判定稠密/聚合，渲染语义也修正）+ **`xFrom` 类目前缀别名**（派生系列落后于主系列时不再掉进 90ms/tick 的类目合并）。**不影响正确性**（小数据），只是更快、更干净。滚动看盘（轴只显示窗口里那一段）**一定吃 0.30.5**：每 tick 1.6ms → 0.3ms（10 万点实测）。 |

`peerDependencies` 里钉的是**要求**那一档（`^0.30.1`）——不把性能改进塞进下限，避免逼应用为
"零功能收益"升级；npm 默认的 caret 解析本来就会装到最新的 `0.30.x`。

**实时追加的自动量柱**：对带 `id` 的 K 线源调用 `appendData(id, bars, opts)` 时，`createTradingChart`
会在同一批里自动追加 `<id>__volume`（`maxPoints` 等选项原样带上）——只推 K 即可。旧写法在同一个
tick 里再手动推同 x 的 `<id>__volume` 会被识别为重复并忽略，不会推成两倍；`autoVolume: false`
或 `volume: false` 没有自动量柱，也不会跟随。

## 快速开始

```bash
npm install ice-trading-chart @damoqiongqiu/ice-chart ice-render
```

```ts
import { createTradingChart } from 'ice-trading-chart';

const chart = createTradingChart('canvas-id', {
  title: { text: '近 5 日行情' },
  xAxis: { type: 'category' },
  yAxis: { name: '价格' },
  series: [
    {
      id: 'k',
      type: 'candlestick',
      name: '日 K',
      data: [
        { x: '周一', o: 100, c: 110, l: 95, h: 115 },
        { x: '周二', o: 110, c: 105, l: 100, h: 118 },
        { x: '周三', o: 105, c: 120, l: 102, h: 125 },
      ],
      candle: { upColor: '#EF4444', downColor: '#10B981' },
    },
  ],
});
```

`createTradingChart` 只是「注册 K 线系列 + 补齐 option + 交给 `createChart`」的薄封装，
返回的是标准的 `ICEChart` 实例 —— `chart.on(…)`、`chart.setData(…)`、`chart.toJSON()`
这些用法与直接使用 `ice-chart` 完全一致。

## 成交量副图

数据项里带上成交量，副图**自动**出现（读不出量就什么都不加，不影响 K 线）：

```ts
createTradingChart('canvas-id', {
  xAxis: { type: 'category' },
  yAxis: { position: 'right' },
  volume: { field: 'v', ratio: 5 },   // 不写也自动；写 false 明确不要
  series: [{ id: 'k', type: 'candlestick', data: [{ x: '09:30', o, c, l, h, v }, …] }],
});
```

做法是把成交量放到**第二个 y 轴**、轴域钉成 `[0, ratio × 最大量]` 且 `show:false`：
`v = 最大量` 正好落在绘图区底部 `1/ratio`，柱子在底部、刻度不占横向空间。
`ratio` 默认 5（20%），柱子按 `close ≥ open` 逐项上色。
柱宽默认**铺满类目带宽**（与蜡烛对齐），要更细传 `barWidth`。

> `nice: false` 是必须的：轴域要是走了「取整到好看刻度」，上界会被抬上去，`1/ratio` 的带宽就不准了。

## 数据契约

每个数据项是一个「四个价」，两种写法都认：

```ts
// 对象（推荐：x 与四个价一目了然，字段名可配）
{ x: '2026-09-21', o: 100, c: 110, l: 95, h: 115 }
{ x: '2026-09-21', open: 100, close: 110, low: 95, high: 115 }

// 数组：顺序固定 [开, 收, 低, 高]
[100, 110, 95, 115]
```

字段名用 `openField` / `closeField` / `lowField` / `highField` 覆盖（例如中文表头
`开 / 收 / 低 / 高`）。数字字符串也当数值读。

读不出的数据项（缺字段、非数值）**不画这根蜡烛**，也不会当成 0 —— 假 K 线比空缺更危险。

## 价格轴量程：为什么本包要自己钉

`ice-chart` 的自动量程只看归一化后的 `y`，而本包默认让 `y` 取收盘价。
如果就这么放着，**影线会被裁掉** —— 最高价与最低价落在绘图区之外。

所以 `createTradingChart` 会按「全量数据的最低价的低点 → 最高价的高点」显式给出
`yAxis.min` / `yAxis.max`（含 6% 留白），影线这才完整。

```ts
// 关掉自动量程（改由你自己按可见窗口做价格轴自适应）
createTradingChart('canvas-id', option, { autoPriceRange: false });
```

> 已知边界：本包按**全量数据**的极值钉量程，缩放时价格轴不自适应。要做「随可见区间自适应」，
> 监听 `zoom:change` / `pan:change`（载荷 `ZoomRange.x` 就是可见窗口），重算
> `computePriceRange` 后再 `setOption`。

## 提示框

默认装一个 OHLC formatter（只返回 `rows`，标题仍由 `ice-chart` 按坐标轴格式化给出），
行名是「开盘 / 收盘 / 最低 / 最高」，可用 `priceLabels` 换：

```ts
createTradingChart('canvas-id', option, { priceLabels: { open: 'O', close: 'C', low: 'L', high: 'H' } });
```

自己写了 `tooltip.formatter` 就不会被覆盖。

## 真副图与指标

ice-chart 没有 pane 概念（只有一个绘图区 + 多个 y 轴），所以真副图用**多个图表实例 + 联动**实现：

```ts
const stack = createPaneStack(document.getElementById('panes')!, [
  { id: 'price', primary: true, weight: 5, option: () => priceOption },
  { id: 'volume', weight: 2, option: () => volumeOption },
  { id: 'macd', weight: 2, option: () => macdOption },
], { height: 520, axisLabelChars: 8, gap: 6 });

stack.refresh({ animate: false, preserveView: true });   // 数据变了就调它
```

三块画布各有一个 `ICEChart`，x 轴类目共享、`linkCharts` 联动 hover / zoom / pan。
**横向对齐是这一层的主要工作**：主图刻度是 `42100.5`、成交量是 `2.4K`，右轴预留宽度天然不同，
绘图区就会左右错位。对策是等宽字体 + 定宽刻度标签（`fixedWidthAxisFormatter`），
由 `createPaneStack` 自动注入。

> ⚠️ 更新必须走 `stack.refresh()`。`setOption` 是**整体替换**，应用层直接拿原始 option 调
> 会把栈注入的主题与定宽标签冲掉，对齐随即失效 —— 这也是 `option` 支持传函数的原因。

指标是纯函数 + option 构造器，都在 `src/indicators.ts`：

```ts
createOverlaySeries(candles, { ma: [7, 25], boll: { period: 20 } });  // 主图叠加
createMacdPaneOption(candles, {});                                    // 副图：柱 + DIF + DEA
createRsiPaneOption(candles, { period: 14 });                         // 副图：RSI + 参考线
sma / ema / stdev / bollinger / macd / rsi                            // 纯数列，预热期是 null
```

## 画线工具

画线是 **SVG 覆盖层**，图形按**数据坐标**存，可序列化存盘：

```ts
const layer = createDrawingLayer(chart);
layer.add({ kind: 'hline', points: [{ x: '10:30', y: 42000 }] });
layer.setMode('trend');        // 之后在图上点两下画一条
const saved = JSON.stringify(layer.dump());
layer.load(JSON.parse(saved)); // 换台机器再 load 回来
```

支持 水平线 / 垂直线 / 趋势线 / 区间矩形；选中后拖锚点（或整条平移）改的都是数据坐标，
缩放平移后按当前比例尺重投影。点已有图形 = 选中它，点空白 = 落点。

> 画线依赖**类目轴**（x 以类目标签存储）。数值/时间轴上请另择方案。

## 盘口组件

盘口（买卖十档）是交易专属 UI，也在这个包里 —— 通用图表库不该认识它：

```ts
const book = createOrderBook(document.getElementById('order-book'), {
  levels: 10,                                   // 每侧档数，默认就是 10
  upColor: '#f04438', downColor: '#12d18d',     // 跟随应用的涨跌色
  onPickPrice: (price, side) => { form.price.value = String(price); },
});
book.update({ asks, bids }, { mid: lastPrice, midColor: upColor });   // 推一次行情
book.setPalette({ upColor, downColor });                              // 换配色
```

- 数据契约：`asks` / `bids` 都是**最优价在前**；卖盘展示时自动倒序（最远价在上、最优价贴着中间价）；
- **结构只建一次**（一档一行），`update()` 只改数值与深度条宽度；数据没变时按签名跳过，一次 DOM 都不写；
- 自带样式（注入一次、id 守卫），页面不用为它写 CSS；
- 中间价那一行给中间价与价差；`midColor` 由调用方给（组件不知道该跟谁比）。

## 图表工具条（三层定制 + 占带）

周期 / 图表类型 / 指标 / 画线 / 显示那条工具条也在库里（**它是图表的一部分**，每个接入方
各画一遍会让图标、主题、文案、状态同步四件事各不相同）。**占带**：交给 pane 栈，pane 高度
从容器高度里扣掉它 —— 不悬浮在画布上（悬浮会盖住最上面那几根 K 线）。

```ts
const toolbar = createChartToolbar({
  host: {
    interval: () => currentInterval,                                  // 读状态
    onIntervalChange: (next) => restartFeed(next),                     // 发意图（库不碰数据源）
    indicators: () => [{ id: 'ma', label: 'MA(7,25)', on: true }],
    onToggleIndicator: (id, on) => setIndicator(id, on),
  },
});

const stack = createPaneStack(host, specs, {
  toolbar: { element: toolbar.element, update: () => toolbar.update() },   // 占带
});
stack.refresh();   // 每次 refresh 顺带调一次 update()：图表状态变了，工具条自己跟上
```

三层定制，按侵入度递增（`items` 的数组顺序就是显示顺序）：

| 层 | 写法 | 给谁用 |
|---|---|---|
| 1 · 声明式 | `items: ['intervals', 'type', 'display']` | 只想少放几项 / 换顺序 |
| 2 · 自定义项 | 同一个数组里混 `{ id, label, icon, onClick(ctx), active(ctx), menu(ctx) }`（`label` 可以是 `(ctx) => string`） | 想加自己的按钮 / 面板 |
| 3 · 整条替换 | `render: (ctx) => ({ element, update })`，或 `show: false` | 想整条自己画（位置仍由图表的占带给） |

一条铁律：**工具条不自己存图状态**。周期、类型、指标显隐的真相永远是图表 option ——
内置项只做「发意图 + 读状态」，所以应用外部改了状态，下一次 `update()` 会自己跟上，
而且**不重建结构**（重建会让使用方手里的节点引用失效）。自定义面板的内容归应用，
「点完要不要关」也归应用（`ctx.closeMenu()`）：指标多选要连着勾几个，选周期 / 选语言就该关掉。

## 实时行情（WebSocket）

行情是**一条会断的长连接 + 好几路 topic**。这一层把「重连、订阅记账、按帧合并、快照对账」
一次做完，应用只给**协议**（订阅报文 / 报文解析）和**画法**：

```ts
import { createRealtimeHub, createCandleTopic, createDepthTopic, createPositionTopic } from 'ice-trading-chart';

const hub = createRealtimeHub({
  clientOptions: {
    url: 'wss://example.com/ws',
    heartbeat: { payload: { op: 'ping' }, intervalMs: 15000 },   // 静默超时默认 intervalMs × 2.5
    reconnect: { minDelayMs: 500, maxDelayMs: 15000, factor: 1.8, jitter: 0.2 },
  },
  topics: [
    createCandleTopic({
      subscribe: (p) => ({ op: 'sub', ch: `kline.${p.interval}`, sym: p.symbol }),
      decode: (m) => (m.ch === 'kline' ? { key: `${m.sym}:${m.interval}`, bar: m.bar, closed: m.closed } : null),
    }),
    createDepthTopic({
      subscribe: (p) => ({ op: 'sub', ch: 'depth', sym: p.symbol }),
      decode: (m) => (m.ch === 'depth' ? { key: m.sym, message: m.data } : null),   // 快照 / 增量都走它
    }),
    createPositionTopic({
      subscribe: () => ({ op: 'sub', ch: 'positions' }),
      decode: (m) => (m.ch === 'positions' ? { key: 'account', positions: m.data } : null),
    }),
  ],
  onData: (changes) => {
    for (const change of changes) {
      // 一帧一次，直接拿「这一帧结束时的状态」，不必自己攒增量
      if (change.topic === 'kline') chart.refresh(change.data.bars());
      if (change.topic === 'depth' && change.kind === 'resync') refetchSnapshot();   // 跳号 → 重取快照
      if (change.topic === 'positions') renderPositions(change.data.list());
    }
  },
});

hub.subscribe('kline', { symbol: 'BTCUSDT', interval: '1m' });
hub.subscribe('depth', { symbol: 'BTCUSDT' });
hub.subscribe('positions', { account: 'main' });
hub.client.connect();

hub.data(hub.keyOf('kline', { symbol: 'BTCUSDT', interval: '1m' })!);   // → CandleStream
```

它替应用兜住的四件事：

- **断线重连**：指数退避 + 抖动；`online` 立刻重连、`offline` 期间不空转；`maxAttempts` 到顶就 `closed`
  并给出原因。传输实现可注入（`createSocket`）—— Node 端换成 `ws`、单测里换成假 socket 都行。
- **重连即重放订阅**：订阅关系记在中枢里，每次连上自动重发，应用一行都不用写。
- **按帧合并**：同一条流一秒推几十上百次，中枢**每帧只叫醒应用一次**（`flush: 'frame'`，也可给毫秒数）。
  ⚠️ 代价是一帧内同一条 key 只有**最后一次**变更会送达：K 线的「收盘 + 起新的一根」会合并成一条
  `append`，要从 `change.data.bars()` 里取最后两根来对齐（只按 `payload.bar` 改会丢掉收盘那根的值）。
- **快照对账**：深度增量带 `seq` / `prevSeq`，**跳号就报 `resync`**，应用据此重取快照 ——
  而不是拿一本错账接着画。写盘口时记住：**只 upsert 不删除会穿价**（陈价攒下来，买一最后高于卖一）。

另外两个小方便：`hub.keyOf(topic, params)` 直接给出 store 的 key（应用不必自己拼字符串）；
订阅没注册的 topic 名会报错，而不是静默失败。

> 想接自己的流（成交明细、资金费率、标记价…）：写一个 `{ name, keyOf, subscribe, decode, apply }`
> 塞进 `topics` 即可 —— 订阅记账、重连重放、按帧合并全是白拿的。示例页的「最新成交」就是这么接的。

### REST 降级（可选）：WS 断开后自动走 API

不配 `fallback` 就是纯 WS，行为完全不变。配了之后，WebSocket 离开 `open` 超过宽限期仍未连上，
中枢会自动按各 topic 的快照接口轮询 REST，走**同一条 `apply` + 按帧合并**路径写进 store；
WS 恢复后立即停轮询并做一次快照回补（K 线按 x 去重合并 / 盘口换快照重置 seq / 仓位整体替换）。

```ts
const hub = createRealtimeHub({
  clientOptions: { url: 'wss://example.com/ws' },
  topics: [candleTopic, depthTopic, positionTopic],
  fallback: {
    apiUrl: 'https://api.example.com',   // 基地址；或按订阅返回完整 URL 的函数
    graceMs: 1000,                       // 断开后等多久再切轮询（默认 1000，避免瞬断抖动打 REST）
    intervalMs: 2000,                    // 轮询间隔（默认 2000；topic 可单独覆盖）
    maxIntervalMs: 15000,                // 连续失败退避上限（默认 15000）
    timeoutMs: 8000,                     // 单次请求超时（默认 8000）
    headers: { Authorization: 'Bearer ...' }, // 可选；也可以是函数
    // fetch: 自定义请求实现，默认全局 fetch
    onState: (s) => setFeedMode(s.active ? 'REST 降级' : 'WS'), // { active, keys, failures, lastError?, reason? }
  },
  onData: (changes) => { /* 与 WS 完全同一套消费方式 */ },
});
```

**内置 topic 的默认 REST 约定**（不满足就传 `fallback: { path, parse, intervalMs }` 覆盖，或直接自己写 `fallback`）：

| topic | 默认请求 | 默认响应形状（`parse` 可换） |
|---|---|---|
| `createCandleTopic` | `GET {apiUrl}/kline?symbol=…&interval=…` | `[...]` / `{ bars: [...] }` / `{ data: [...] }`（按 x 去重合并进 store） |
| `createDepthTopic` | `GET {apiUrl}/depth?symbol=…` | `{ bids, asks, seq }` 或 `{ data: { bids, asks, seq } }`；档位 `{price,size}` 或 `[price,size]`；`seq` 可写 `lastUpdateId` |
| `createPositionTopic` | `GET {apiUrl}/positions` | `[...]` / `{ positions: [...] }` / `{ data: [...] }`（快照整体替换） |

自定义 topic 同样只要在描述符上加 `fallback: { path(params, { baseUrl }), parse(body, { params, key }), intervalMs? }`；
`fallback.apiUrl` 传函数时返回完整 URL、忽略 topic 的 `path`。`hub.fallbackState()` 随时取当前降级状态
（未配置时返回 `null`）。行为细节：WS 重连每失败一次/每轮询一次都有退避与超时，连续失败超 `maxFailures`
（默认不限）就停掉该 key 等 WS 恢复；迟到的轮询响应会被丢弃（不会覆盖恢复后的新数据）；
调用方主动 `hub.client.close()` 不触发降级（已激活的也会停），重试耗尽导致的 `closed` 仍走 API。

### 解析层：自定义数据格式（WS 推送 + REST 轮询）

不同行情源的字段名、嵌套结构、是否批量、REST 包装都不一样 —— 解析被抽象成**可组合的三层**，
同一份字段映射同时服务 WS 帧与 REST 响应；内置 topic 工厂与自定义 topic 都能接：

```ts
import {
  createRecordParser, parseNumber, parseTimestamp,
  createCandleParser, createCandleTopic, createRealtimeHub,
} from 'ice-trading-chart';

// ① 声明式字段映射：任意来源对象/元组 → 规范对象（别名路径、转换、required / default）
const parseBar = createRecordParser({
  x: { from: 't', parse: (v) => String(parseTimestamp(v)), required: true },
  at: { from: 't', parse: (v) => parseTimestamp(v), required: true },
  o: { from: 'o', parse: parseNumber, required: true },
  h: { from: ['h', 'high'], parse: parseNumber, required: true },
  l: { from: 'l', parse: parseNumber, required: true },
  c: { from: 'c', parse: parseNumber, required: true },
  v: { from: 'v', parse: (v) => parseNumber(v) ?? 0 },
});

// ② 领域解析器：WS 帧 + REST 响应共用同一个 bar 映射
const candles = createCandleParser({
  match: (m) => m?.type === 'kline',
  message: (m) => ({ key: `${m.symbol}:${m.interval}`, bar: m.bar, closed: m.closed === true }), // 也可数组：一帧多根
  bar: parseBar,                             // 原始 K 线源 → CandleDatum（context.source 区分 ws / rest）
  rows: (body) => body?.data?.list ?? null,  // REST → 原始 K 线源列表（自动复用同一个 bar）
  refine: (bar) => (bar.c > 0 ? bar : null), // 两侧统一后处理：返回 null 丢弃该根
});

// ③ 挂到 topic：旧 decode / fallback.parse 被自动接管
const topic = createCandleTopic({
  subscribe: (p) => ({ op: 'sub', channel: `kline.${p.interval}`, symbol: p.symbol }),
  parser: candles,
  fallback: { path: '/api/klines' },  // REST 快照由 candles.snapshot（rows + bar）提供，不必再写 parse
});
```

| 抽象 | 导出 | 说明 |
|---|---|---|
| 值工具 | `getPath` / `parseNumber` / `parseTimestamp` / `maybeJson` / `asArray` / `parseRows` | 嵌套路径（`'k.c'` / `'[0]'`）、严格数值、时间单位（ms/s/us/auto/ISO）、双重 JSON 字符串、批量映射 |
| 字段映射 | `createRecordParser(schema, options?)` | `from` 路径/函数/备选数组、`parse` 转换、`required`/`default`、`transform` 丢弃、`onInvalid: 'skip'` + `onError`、`.many()` 批量；失败抛 `RealtimeParseError`（带 `field`/`index`） |
| K 线解析器 | `createCandleParser({ match?, message, bar?, rows?, snapshot?, refine? })` | `message` 返回 `{ key, bar, closed? }`（或数组）；`bar` 是 WS/REST 共用字段映射；`snapshot` 直接给规范 K 线（优先于 `rows + bar`） |
| 深度解析器 | `createDepthParser({ match?, message, snapshot?, level?, refine? })` | `message` 返回 `{ key, type?: 'snapshot'\|'diff', seq, prevSeq?, bids?, asks? }`；默认档位认 `[price,size]` 与 `{price,size}`，可用 `level` 换成 `createRecordParser`；`snapshot` 返回 `{ seq, bids?, asks? }` |
| 仓位解析器 | `createPositionParser({ match?, message, snapshot?, item?, refine? })` | WS upsert / REST 全量替换（`{ positions, replace: true }`）共用 `item` 映射；默认校验 `symbol/side/size`（side 认 `long/short`、`buy/sell`、`1/-1`） |
| 自定义 topic | `attachTopicParser(topic, parser)` | 把任意 `{ message, snapshot? }` 解析器挂到自定义 topic（`decode` + `fallback.parse`）；`message` 支持数组批量 |
| 兼容旧写法 | `decode(message)` 仍可用，且现在也支持返回**数组**（一帧多条 / 多 key） | `fallback.parse(body, ctx)` 仍可覆盖 |

解析失败（格式不匹配 / 必填缺失）会抛 `RealtimeParseError`，hub 交给 `onError` 并隔离该条：
WS 推送里坏帧不影响同帧其它 topic；REST 轮询里解析失败计入失败退避。想「坏行静默跳过」用
`createRecordParser(schema, { onInvalid: 'skip', onError })`，或让 `refine` / `transform` 返回 null。
`parser.snapshot` 不存在且未给 `fallback.parse` 时，该 topic 不参与 REST 降级轮询。

**同一套机制兼容两种真实协议**（两个示例页只写各自的解析器，不碰 hub / fallback / store）：

| 差异点 | Binance USDⓈ-M 合约 | OKX v5 永续 | 落在哪个抽象上 |
|---|---|---|---|
| REST 包装与顺序 | 裸 12 元组数组、时间升序 | `{ code:'0', data:[...] }`、**最新在前** | `createCandleParser.rows`（OKX 反转） |
| 蜡烛字段 | WS `k` 对象与 REST 12 元组不同；量在 index 5 | WS / REST 同一种 9 元组；量取 `volCcy` index 6 | `createRecordParser`：Binance 写两份、OKX 一份两侧复用 |
| WS 分组 | `market`（kline/markPrice）/ `public`（depth20）两条连接 | `business`（candle1m）/ `public`（books5/mark-price/funding-rate）两条连接 | 两个 hub，同一套 `RealtimeHub` |
| 帧包装 | combined `{stream,data}` + 订阅回执 `{result,id}` | `{arg,data}` + `event:'subscribe'` 回执 | `match/message` 里的 unwrap |
| 批量帧 | kline 单根 | `candle` 一帧可多根且可能倒序 | `message` 返回数组 + 排序后交 hub 批量 `apply` |
| 盘口 | `depth20@100ms` 20 档全量快照（`seq=u`） | `books5` 5 档全量快照，档位 4 列元组（`seq=seqId`） | 同一个 `createDepthParser`（默认档位取前两列）+ REST `snapshot` |
| 标记价 / 资金费率 | 自定义 topic + `premiumIndex` REST（形状不同） | WS `mark-price`/`funding-rate` 与 REST `data[0]` 同形 | `attachTopicParser` + 两侧共用 record parser |
| 心跳 | 浏览器原生 WS ping/pong | 文本 `ping` / `pong` | `clientOptions.encode/decode` + `heartbeat` |

## 公开 API

| 导出 | 用途 |
| --- | --- |
| `createTradingChart(target, option, extras?, chartOptions?)` | 建图（注册系列 + 补齐 option）；`extras.pricePrecision` 定报价小数位（价格轴刻度与提示框同口径） |
| `toTradingOption(option, extras?)` | 只做 option 补齐，自己调 `createChart` 时用 |
| `registerTradingSeries()` | 只注册 `candlestick` 系列（幂等） |
| `readOhlc(raw, option?)` / `hasOhlc` | 数据项 → `[开, 收, 低, 高]` |
| `computePriceRange(seriesList, { padding? })` | 含影线的价格轴范围 |
| `computeVolumeRange(values, ratio?)` / `buildVolumeSeries(source, option?)` | 成交量轴域与系列（副图） |
| `createOhlcTooltipFormatter({ labels?, seriesOption?, volumeSeriesId? })` | OHLC（+量）提示框 formatter |
| `createOhlcReadout(chart, { seriesId?, volume? })` | 光标 / 数据 → 一根 K 线的读数（抬头用） |
| `plotRect` / `priceToY` / `yToPrice` / `categoryToX` / `xToCategoryIndex` | 画布内坐标投影（HTML 外壳对齐用） |
| `resetAutoScale(chart)` / `zoomValueAxis(chart, { factor, anchorY })` / `beginValueAxisScale(chart, y)` + `applyValueAxisScale(chart, scale, y)` | 数值轴的视图控制：自适应（清掉手动 y 窗口，**x 窗口不动**）/ 以指针为锚点缩放 / 按下-拖动缩放（快照口径，拖回出发点即原样）。右侧标尺「双击 / 滚轮 / 上下拖」三个手势的落点 |
| `panTimeAxis(chart, { bars? })` / `zoomTimeAxis(chart, { factor, anchorX? })` | 时间轴的视图控制：整窗平移（正数向右，贴边滑）/ 按倍数缩放（锚点占绘图区宽度的比例固定）。键盘 ←→ / `+`-` 的落点，上下限由引擎兜（`minBarSpacing`） |
| `formatPrice(value, precision?)` / `formatVolume` / `formatSigned` / `formatPct` | 数字格式化。`formatPrice` 给了 `precision` 就固定小数位、不去尾随 0（报价口径，`DEFAULT_PRICE_PRECISION = 2`） |
| `CandlestickSeries` / `resolveCandleStyle` / `DEFAULT_UP_COLOR` / `DEFAULT_DOWN_COLOR` | 系列组件与配色 |
| `createPaneStack(container, specs, options)` | 真副图：多实例 + 联动 + 横向对齐；`toolbar`（或运行中的 `setToolbar()`）把一条带插进容器顶部 / 底部并**从容器高度里扣掉它**（工具条占带） |
| `createChartToolbar(options)` | 图表工具条（周期 / 类型 / 指标 / 画线 / 显示）。三层定制：`items` 声明式 → 自定义项 `{ id, label, icon, onClick(ctx), active(ctx), menu(ctx) }` → `render(ctx)` 整条替换；`host` 给「读状态 / 写意图」的正规入口 |
| `axisTickCount(min, max, length, { spacing?, nice? })` | 按「轴长 ÷ 一档的最小像素」反推数值轴给几档刻度（pane 栈自动注入 `tickCount`，默认 5 档会明显偏稀） |
| `createOverlaySeries` / `createMacdPaneOption` / `createRsiPaneOption` | 指标 option 构造 |
| `registerIndicator` / `getIndicator` / `listIndicators` / `unregisterIndicator` | 指标注册表：加指标 = 一个描述符（`id / title / kind / params / axis / compute`） |
| `createIndicatorController({ getCandles, getVisibleCandles? })` | 指标控制器：`add / remove / toggle / setParams / setVisible / overlaySeries / paneBuild / paneAxis / resultOf`，参数归一化、副图轴域、可见窗口量程 |
| `createIndicatorSettingsForm(descriptor, values, onChange)` | 按参数表自动生成参数表单（`change` 才回调） |
| `createToolbarIndicatorHost(controller)` | 工具条 `host.indicators / onToggleIndicator` 适配器 |
| `createIndicatorPicker({ controller, container })` | 指标选择器面板（搜索 / 主图副图分组 / 勾选） |
| `createMemoryPresetStore` / `createLocalStoragePresetStore` / `captureIndicatorPreset` / `applyIndicatorPreset` | 指标参数模板 |
| `createChartKeyboard` / `createAxisGestures` / `createPriceLine` / `createCrosshair` / `createExtremaMarkers` / `createSessionLines` / `createSeriesLegend` / `createCountdown` | 图表外壳组件（DOM 覆盖层） |
| `sma / ema / stdev / bollinger / macd / rsi / wma / vwma / smma / atr / psar / superTrend / keltner / donchian / ichimoku / kdj / stochRsi / cci / adx / williamsR / roc / obv / mfi / vwap` | 指标纯函数（与指标帧对齐，预热期 `null`） |
| `pivotLevels(H, L, C, method)` / `pivotPoints(input, opts)` / 指标 `pivot` | 轴心点 P / R1-3 / S1-3（标准 / 斐波那契；按日历日取前一周期 HLC；overlay 7 条水平线，`method` 可切） |
| `volumeProfile(source, { bins, lookback, valueAreaRatio })` | 成交量分布：按价格分桶（按高低重叠分摊）、买卖拆分、POC 与价值区（价格水平统计，不占时间轴） |
| `sma` / `ema` / `stdev` / `bollinger` / `macd` / `rsi` / `macdRange` | 指标纯函数 |
| `createDrawingLayer(chart, options)` | 画线图层（SVG 覆盖层，数据坐标持久化）：16 个内置工具、撤销/重做（`undo/redo/canUndo/canRedo`）、`update(id, patch)`（样式/文本/锁定/隐藏）、`serialize()` v2 + `load()` 兼容 v1 数组；旧 4 工具行为与 API 不变 |
| `registerDrawingTool` / `getDrawingTool` / `listDrawingTools` / `requiredPoints` | 画线工具注册表：工具 = 锚点数 + `geometry(points, ctx, drawing)`；`clipLine` 做射线/直线到绘图区的裁切 |
| `DRAWING_KINDS` | 全部内置工具：hline / vline / trend / ray / extended / hline_ray / crossline / channel / fib / fib_ext / rect / ellipse / arrow / text / measure / position |
| `createOrderBook(container, options)` | 盘口组件（买卖十档，自带样式与深度条）；`theme` / `setTheme()` 吃终端主题 |
| `createRealtimeClient(options)` | 一条 WS 连接的生命周期：退避重连 + 抖动、心跳 + 静默看门狗、断线排队、`online` / `offline` 联动；传输可注入（`createSocket`） |
| `createRealtimeHub(options)` | 多 topic 中枢：订阅记账（**重连自动重放**）、报文分流、**按帧合并**通知（`flush: 'frame'`）；`subscribe` / `unsubscribe` / `keyOf` / `data` / `keys` / `client` / `fallbackState()`。可选 `fallback` 配 REST 降级（`apiUrl` + `graceMs / intervalMs / maxIntervalMs / timeoutMs / headers / fetch / onState`） |
| `resolveApiUrl(baseUrl, path)` | 拼 API 基地址与路径（自定义 topic 的 `fallback.path` 用；路径已是 http(s) 绝对 URL 时原样返回） |
| `createCandleTopic` / `createDepthTopic` / `createPositionTopic` | 内置 topic 工厂：给 `subscribe` + 解析（**推荐** `parser: createXxxParser(...)`；兼容旧 `decode`，现在也支持数组）+ 可选 `unsubscribe` / `limit` / `depth` / `fallback`（`path`/`parse`/`intervalMs` 覆盖） |
| `createCandleParser` / `createDepthParser` / `createPositionParser` | 领域解析器工厂：WS 帧 + REST 响应共用同一套字段映射（`bar`/`level`/`item`）与 `refine` 校验 |
| `createRecordParser` / `parseRows` / `getPath` / `parseNumber` / `parseTimestamp` / `maybeJson` / `asArray` / `RealtimeParseError` | 解析基础件：声明式字段映射（别名路径、转换、required/default、批量、skip）+ 值工具 |
| `attachTopicParser(topic, parser)` | 把任意 `{ message, snapshot? }` 解析器挂到自定义 topic |
| `createCandleStream(options?)` | K 线流：同一根反复推 = 就地改，换 x = 接新的，更旧的丢弃；`load(bars, { replace })` 用于历史 / 重连回补（有序快照走线性归并、乱序才退回 Map+sort）；`bars()` 全量拷贝、`recent(n)` 只取最近 n 根；封顶淘汰用头部偏移（不每根 splice 搬数组） |
| `createDepthStore({ depth? })` | 深度存储：快照 + 增量、`prevSeq` / 连续 seq 对账、**跳号报 `resync`**、每侧按档数封顶 |
| `createPositionStore()` | 仓位存储：按 `symbol + 方向` upsert，`size <= 0` 视为平掉 |
| `registerLocale / resolveLocale / getLocale / listLocales / isRtlLocale / applyLocale / messagesForLocale` | i18n locale 注册表（zh / zh-TW / en / ja / ko / es / ar / he；RTL 标记；`applyLocale` 写 `lang/dir`） |
| `createA11yDataTable({ chart, container, maxRows })` | 无障碍数据表：把上游 `getDataTable()` 渲染成 `<table>`（caption / thead / tbody） |
| `createTouchGestures({ element, onPinch, onPan })` | 双指捏合 / 双指平移手势识别（与图表解耦） |
| `createHistoryPager({ provider, symbol, interval, pageSize, maxBars })` | 历史分页：`loadInitial / loadMore / bars / hasMore / loading / cursor / reset`（去重 / 并发保护 / 上限裁剪 / 游标推进）；`TradingDataProvider` 契约（loadHistory / subscribeBars / subscribeDepth / searchSymbols） |
| `createTradeLayer({ chart, adapter, tickSize, ... })` | 图表交易层：订单线 / 持仓线 / 止损线 / 止盈线（可拖拽改价，吸附 `tickSize`，回调 `adapter.modifyOrder / modifyPosition`）、成交标记；`setData / upsertOrder / removeOrder / upsertPosition / removePosition / setFills / lines / refresh / destroy` |
| `createTradeTape({ container, maxRows, precision })` | 逐笔成交组件：`push / setData / clear / list / destroy`，按方向着色、超出上限裁最旧 |
| `unrealizedPnl / positionMargin / positionRoe / liquidationPrice / estimatedMargin / snapToTick` | 仓位 / 保证金 / ROE / 强平（逐仓简化口径） / tick 吸附纯函数 |
| `createAlertEngine({ maxConditions?, notifiers? })` | 预警引擎：`add / remove / enable / get / list / check(candles) / log / clearLog / onTrigger / clear / destroy`；条件类型 `price-cross / range / change-pct / indicator / custom`，AND/OR 组合上限 5 条，同一根 K 默认只触发一次；条件构造糖 `priceCross / rangeAlert / changePctAlert / indicatorAlert`；通知适配器 `createBrowserNotificationNotifier / createWebhookNotifier` |
| `createReplayBar({ controller, container, speeds })` | 回放条 UI：播放/暂停、单步后退/前进、速度下拉、进度与状态（`▶/⏸ n/N · state`）；订阅 controller 自动刷新 |
| `createReplayController({ source, startIndex, speed, stepMs, scheduler, onBar, onStateChange })` | 回放控制器：`play / pause / toggle / step(delta) / setSpeed(0.5~50) / seek(下标|类目 key|Date) / reset / slice / subscribe / destroy`；`slice()` 给出截断到光标的 `TradingSeriesOption` |
| `captureChartState(chart, opts)` / `applyChartState(chart, state, opts?)` / `isChartState` / `cloneChartState` | 全状态快照（上游 `toJSON` + 交易层信封：symbol / interval / theme / language / drawings）；还原支持 `optionPatch` 补函数字段 |
| `createLayoutStore(storage?, key?)` | 布局存储：`save / load / list / remove / clear`（localStorage 或注入 KeyValueStorage） |
| `createChartLayout({ container, preset, cells, sync })` / `gridDims` | 多图网格（1/2/3/4/6/8 预设，`setGrid / setPreset / resize / syncDomains / chartOf / holderOf / destroy`），默认按时间轴联动 |
| `buildCompareSeries(main, target, spec)` / `indexTo100` | 对比叠加：`absolute / percent / invert`，按类目对齐缺失给 null；主系列归一 100 |
| `exportChartCSV(source, opts?)` / `exportChartPNG(chart, opts?)` / `serializeDrawingSVG(svg, w, h)` | CSV 导出、PNG 导出（可把画线 SVG 覆盖层栅格化合成，失败退回画布）、画线 SVG 序列化 |
| `registerChartType` / `getChartType` / `listChartTypes` / `expandTradingSeries` / `heikinAshiData` | 图表类型注册表：`renderAs` 支持 `candlestick / hollow / ohlc / hlc / columns / heikin / line / step / baseline / area / hlc_area / line_markers`；`transformData` 做数据派生、`extraSeries` 追加辅助系列（带标记折线的散点） |
| `formatMarketTime(value, mode, { timezone, hour12, locale })` / `createTimeFormatter` | 时区感知的时间格式化（date / time / datetime / full；12/24 小时制）；内部按 `locale|timezone|时制|是否带秒` 缓存 `Intl.DateTimeFormat`（轴刻度 / 准星 / 时钟反复调不重建） |
| `createSessionCalendar({ timezone, open, close, weekdays, holidays })` | 会话日历：`stateAt(ts)` 给 open / closed / holiday，`isOpen(ts)` 判断交易时段 |
| 数值轴比例尺 | 内核 `AxisOption`：`type: 'percent'`（相对 `baseValue` 的百分比，真刻度）/ `'indexed'`（基期 100）/ `invert: true`（上下翻转）；交易层 `priceScaleAxis()` 透传，`percentBase()` 取可见首根收盘为基期 |
| `DARK_TERMINAL_THEME` / `LIGHT_TERMINAL_THEME` / `resolveTerminalTheme()` | 终端主题预设与解析（一套 token 驱动图表 / 盘口 / 页面外壳） |
| `terminalThemeToChartTheme(theme)` | 终端主题 → 图表主题（喂给 `createPaneStack({ theme })`，再经 ice-chart 的桥进引擎主题） |
| `ZH_TERMINAL_MESSAGES` / `EN_TERMINAL_MESSAGES` / `resolveTerminalMessages()` | 文案目录（库渲染的文案：提示框四价、盘口表头、指标序列名） |
| `createIntlNumberFormat(locale)` / `DEFAULT_NUMBER_FORMAT` | 数字格式化：按 locale 的千分位与小数分隔符（`createTradingChart(…, { numberFormat })`） |
| `applyTerminalTheme(theme, root?)` | 主题 → CSS 变量（`TERMINAL_THEME_VARS` 是变量名表），页面外壳只写样式表 |

## 指标框架（描述符驱动）

指标不再是一个个写死的 option 构造函数：注册表里的**描述符**声明参数表与计算，
控制器负责叠加/副图装配、预热期对齐、按可见窗口算副图轴域，参数表单和选择器都由 schema 自动生成。

```ts
import { createIndicatorController, createIndicatorSettingsForm, registerIndicator, sma } from 'ice-trading-chart';

registerIndicator({
  id: 'ma-fast',
  title: 'MA Fast',
  kind: 'overlay',
  params: [{ id: 'period', label: '周期', type: 'number', default: 5, min: 1, integer: true }],
  compute(input, params) {
    return { series: [{ key: 'ma', label: `MA(${params.period})`, data: sma(input.close, Number(params.period)), style: 'line' }] };
  },
});

const indicators = createIndicatorController({
  getCandles: () => candleSeries,            // 只喂真实 K（不要未来空位）
  getVisibleCandles: () => visibleSeries,    // 可选：副图轴域按可见窗口算
  upColor: '#0ecb81',
  downColor: '#f6465d',
  onChange: () => stack.refresh(),           // 状态变了刷新图表
});
indicators.add('macd');
const overlays = indicators.overlaySeries(); // 主图叠加系列
const pane = indicators.paneBuild('indicator'); // { series, annotation, axis }
```

内置 24 个指标：`ma / ema / boll / macd / rsi` + `wma / vwma / smma / atr / psar / supertrend / keltner / donchian / ichimoku / kdj / stochrsi / cci / adx / willr / roc / obv / mfi / vwap / pivot`。
每个指标都是纯函数 + 描述符，测试用固定样本对拍；可叠加多个副图指标到同一块 pane（轴域自动合并）。

## 图表外壳组件（DOM 覆盖层）

`src/shell/` 把原本只在示例页里实现的外壳交互做成库组件（覆盖层对齐画布、随容器重新定位）：

```ts
import { createPriceLine, createCrosshair, createExtremaMarkers, createSessionLines } from 'ice-trading-chart';

const line = createPriceLine({ chart: () => priceChart, getLast: () => ({ price: last.c, rising: last.c >= last.o }), precision: 2 });
line.refresh(); // 视图/数据变化后调

const cross = createCrosshair({
  stack,
  formatValue: (paneId, value) => paneId === 'volume' ? formatVolume(value) : formatPrice(value, 2),
  formatTime: (x) => String(x ?? ''),
  magnetValue: (value) => nearestOhlc(value), // 可选磁吸
});
```

组件清单：`createPriceLine`（最新价线 + 右轴价签 + 出视野钉边）、`createCrosshair`（贯穿 pane 栈的竖线 + 当前 pane 横线 + 磁吸）、`createExtremaMarkers`（窗口极值标记）、`createSessionLines`（会话分隔线）、`createSeriesLegend`（叠加系列图例 + 点击显隐）、`createCountdown`（收盘倒计时）、`createChartKeyboard`（←→↑↓ / ± / Home）、`createAxisGestures`（标尺拖拽缩放 / 滚轮 / 双击 / 触摸板横向平移）。

## 图表外壳：数据由库给，排版由页面画

交易图表上的**最新价线、右侧价签、左上角 OHLC 抬头、十字光标的价格/时间标签**通常由应用
用 DOM 画在画布上方（而不是画进 canvas）。本包因此提供两样东西：

- `createOhlcReadout()` —— 「当前光标那一根」的读数（开高低收 / 量 / 涨跌额 / 涨跌幅）；
- `project.ts` 的投影函数 —— 数据坐标 ↔ 画布 CSS 像素，外壳容器只要与画布左上角对齐就能直接定位。

`examples/candlestick.html` 就是这么做的：引擎画 K 线与成交量，页面画抬头、价签、横线与倒计时，
并且**只在几何签名变化时才写 DOM**（每帧无条件重排会掉帧）。

> 为什么不用引擎自带的十字光标标签：它的 y 标签固定画在绘图区**左**边缘，而交易图表的
> 价格轴在右边；另外它的横向准星只走数据点、不跟指针。所以示例里把 `crosshair.showAxisLabel`
> 关掉，横线与两个标签由页面自己画。

## 示例页

- `examples/terminal.html` —— 完整交易终端屏，把库的能力一次串起来。
- `examples/workbench.html` —— 工作台：多图网格（1/2/4/8）、对比叠加、布局保存/恢复、CSV / PNG（含画线层合成）导出、预警触发日志、回放（播放/暂停）。
- `examples/streaming-candles.html` —— 大窗口 K 线流（列存 + 环形缓冲），环形追加 vs 全量 setOption 对比。
- `examples/binance-futures.html` —— **真实公共行情**（Binance USDⓈ-M 合约 · BTCUSDT 永续 · 1m）：REST 历史 + 两条公共 WS（`market` 流：kline / markPrice@1s；`public` 流：depth20@100ms）+ `createOrderBook` 盘口 + 断网自动 REST 降级 / 恢复重连。页面不配 API Key、只读行情；也带种子数据，网络不可达时仍可打开看交互。
  - 真实联网观测（非门禁）：`node scripts/verify-binance-live.mjs [截图路径]` —— 用 Playwright 真连 Binance 公共接口，断言历史 / K 线 / 标记价 / 盘口 / 断网降级 / 恢复重连全链路，并截图。
- `examples/okx-swap.html` —— **真实公共行情**（OKX v5 永续 · BTC-USDT-SWAP · 1m）：`business` WS 的 `candle1m` + `public` WS 的 `books5 / mark-price / funding-rate` + REST 历史（`{code,data}` 最新在前）/ 盘口 / 标记价 / 资金费率 + 文本 `ping/pong` 心跳 + 同样的断网 REST 降级 / 恢复重连；与 Binance 页**共用同一套解析抽象**，对照两种完全不同的数据格式。
  - 真实联网观测（非门禁）：`node scripts/verify-okx-live.mjs [截图路径]`。

```bash
npm run build && npx http-server . -p 8102 -c-1
# 打开 http://localhost:8102/examples/terminal.html
```

工具条的三层定制用**查询参数**切换（不必为此另开示例页）：
`?toolbar=simple`（第 1 层：只减项）/ `custom`（第 2 层：加一个「预警」自定义项）/
`replace`（第 3 层：整条替换，位置仍由图表给）/ `none`（完全不要）。

页面里有什么：

| 区域 | 用到的能力 |
| --- | --- |
| 顶部行情条 | 最新价 / 涨跌幅 / 高低 / 量 / 资金费率结算倒计时 / 周期切换（1m~1D）/ 涨跌配色切换 |
| 中间图表 | `createPaneStack` 三块真副图（价格 / 成交量 / MACD 或 RSI）、`createOverlaySeries` 均线、`createDrawingLayer` 画线、`createOhlcReadout` 抬头、`project.ts` 投影（最新价线 / 右轴价签 / 十字光标两侧标签） |
| 拖动平移 | K 线区域可拖动（**横纵都能拖**，纵向拖即手动量程）；绘图区内光标是「可抓」的小手、拖动中变「抓住」；用户拖过之后**图表不再自动向右延伸**，并亮出「回到最新」；往左是**无限画布**（按需补历史，内存里的历史与交给图表的渲染窗口分开，开销恒定） |
| 标尺手势 | 右侧**数值标尺**：**按住上下拖** = 缩放该 pane 的数值轴（向上拖 = 放大，拖回出发点即原样）、**滚轮** = 微调同一个量程（指针指着的价格停在原地）、**双击** = 量程退回自适应（纵向拖过头之后 K 线被挤出绘图区，双击立刻重新铺满、**x 窗口一根不动**）；底部**时间轴双击** = 重置时间轴（默认根数 + 回到最新）。刻度精度跟着窗口走（窗口越细步长越小、步长掉到 1 以下就多带小数位）。三块 pane 各认自己的标尺；只动数值轴**不算**动过时间窗口，跟盘不受影响 |
| 十字准星 | 两条线都由页面画、**自由跟随指针**（竖线贯穿整摞 pane，是一把时间标尺）；横线只画在**指针所在的那一块**里、读数按那一块的量纲（成交量 pane 上读到的是成交量）；右轴价签 + 底部时间签；抬头实时跟随 |
| 图表外壳的两条边界 | 最新价被推出视野时：虚线不画、价签钉在价格轴的上/下沿（不会压到下面的副图上）；指针停在标尺上时不出准星横线（横线的读数只属于绘图区） |
| 盘面布局 | 顶部：行情跑马灯 + 交易对抬头（标记价 / 指数价 / 资金费率与倒计时 / 24h 高·低·量·额）；三栏：**图表 ·（订单簿 + 最新成交）·（下单 + 账户）**；底部：持仓 / 当前委托 / 画线记录三个**选项卡**，横跨图表与盘口两栏 |
| i18n | 「显示」面板里可切**中文 / English**：库渲染的文案走 `TerminalMessages`（盘口表头、抬头行名、指标序列名），页面自己的文案走 `PAGE_MESSAGES` + `data-i18n` / `t()`；数字格式可换成 `Intl.NumberFormat`（`createIntlNumberFormat('de-DE')`） |
| 主题 | 「显示」面板里可切**深色 / 浅色盘面**：一套 `TerminalTheme` token 同时驱动图表（经 ice-chart 主题桥进 ice-render 引擎主题）、盘口、页面外壳 CSS 变量 |
| 盘面配色 | 深色盘面一套变量（底 `#0b0e11`、面板 `#181a20`、边框 `#2b3139`、强调 `#f0b90b`、涨 `#0ecb81`、跌 `#f6465d`），默认**涨绿跌红**；报价千分位 + 两位小数 |
| 盘口 | 表头（价格 / 数量 / 合计）+ 合计列 + 深度条；**卖盘用跌色、买盘用涨色**；中间价一行放大显示最新价与价差；下面接「最新成交」列表（价格 / 数量 / 时间） |
| 下单面板 | 分段式保证金模式（全仓/逐仓）+ 强调色杠杆胶囊 + 限价/市价页签；委托价格（预填最新价、USDT、「最优价」）与数量（SYN）+ **0/25/50/75/100% 圆点档位滑轨**；带框杠杆滑杆；深色自绘复选框（止盈止损 / 只减仓）；38px 买卖按钮；下单 / 撤单 / 改单走库侧 `BrokerAdapter` + `createTradeLayer`（订单线、持仓线可拖改价，模拟撮合仍由页面承担） |
| 账户面板 | 保证金比率 / 维持保证金 / 保证金余额（跟着持仓与杠杆走）+ 划转 / 买币 / 兑换 |
| 图表类型 | 蜡烛 / 空心蜡烛 / 美国线 / 收盘线 / 柱状 / 平均 K 线 / 折线 / 阶梯线 / 基线图 / 面积 / HLC 面积 / 带标记折线（`renderAs`：只换渲染，影线量程、成交量、抬头与提示框照旧按 K 线算） |
| 价格轴右键菜单 | 在右侧标尺上右键：自动量程 / 线性坐标 / 对数坐标 / **百分比**（真刻度：相对可见窗口第一根收盘的基期，刻度落在整齐百分比上，`type:'percent'`）/ **指数 100**（`type:'indexed'`）/ **倒置坐标**（`invert`）；需内核 `ice-chart` 的 `TransformScale`（本仓本地已 npm link 到 `../ice-chart`，上游发布后写进依赖下限） |
| 指标参数 | 「指标」面板里可直接改 MACD 12/26/9、RSI 14、MA(7,25)、EMA(12,26)、BOLL(20)；改完副图、图例、抬头立刻跟着走。面板已接入指标控制器：内置 23 个指标（原有 5 个 + 18 个新增）全部可开关，多个副图指标可并存于同一块 pane |
| 左边缘图标条 | 画线工具（趋势线 / 水平线 / 垂直线 / 区间矩形 + 删除选中 / 清空）竖排在图表左边缘，选中态高亮，Esc 退出；工具条「画线」面板另含库侧 16 个工具（射线 / 延长线 / 水平射线 / 十字线 / 平行通道 / 斐波那契回撤与扩展 / 椭圆 / 箭头 / 文字 / 测量 / 多空仓位） |
| 十字光标 / 成交量 / 时间轴 | 显示面板里三个开关：磁吸最近的开高低收、均量线 MA5/MA10、跨天的会话分隔线 |
| 时区 / 会话日历 | 脚注时区下拉（本地 / UTC / 上海 / 纽约）：切换后 K 线类目 key 按绝对时刻重拼，轴标签 / 准星时间 / 时区时钟（`createTimeFormatter`）一起换；旁边一格走 `createSessionCalendar` 显示开市 / 休市 / 节假日（演示时段周一至周五 09:30–15:00，随所选时区） |
| 图表顶部工具条 | **库组件**（`createChartToolbar`，占带在图表顶部）：常显的收藏周期（一键切换）+ **图标按钮**（时钟 = 周期、蜡烛 = 图表类型、柱状 = 指标、铅笔 = 画线、滑杆 = 显示；带悬停提示与「有内容」状态点）打开五组下拉：**周期**（分组列表 / 星标收藏 / 自定义周期）、**指标**（主图叠加多选 + 副图单选 + 参数）、**画线**（工具 + 删除 / 清空）、**显示**（语言 / 盘面 / 涨跌配色 / 三个开关）。三层定制：`items` / 自定义项 / `render` 整条替换 |
| 图表右侧盘口 | `createOrderBook` 组件（每侧 10 档、深度条、点价填单） |
| 数值轴刻度密度 | 价格轴默认就有 8~13 档（一档 17~47px），不再是引擎默认的 5 档 / 57~71px；密度按「轴长 ÷ 一档的最小像素」反推，缩放 / 平移 / 手动量程都会跟着重算，三块 pane 各自按自己的轴长给档数 |
| 报价精度 | 刻度、最新价签、准星价签、抬头 OHLC 四处统一两位小数（`extras.pricePrecision = 2`）：`41800.00` 而不是 `41800`；刻度标签补位预算（`axisLabelChars`）跟着加宽到 9 字符，三块 pane 仍然等宽 |
| 背景方格 | 三块 pane 都开 `grid: { x: true }`：竖线跟**时间标签同一批位置**（引擎的 x 轴抽稀表），三块 pane 的竖线与横向刻度交叉成方格；上面两块藏掉 x 轴也不影响网格 |
| 每块 pane 一行图例 | 主图左上角「SYN/USDT · 周期 + 开高低收量 + 涨跌」、成交量「Vol + 当前量」、副图「MACD 12 26 9 + DIF/DEA/柱值」（值随涨跌上色）；没有悬停时读**最后一根真实 K**。主图中央还有一枚淡水印 |
| 键盘 | `←` / `→` 平移时间轴、`↑` / `↓` 缩放价格轴、`+` / `-` 缩放时间轴、`Home` 回到最新；与鼠标手势共用同一套夹取与「跟盘 → 手动」状态机（引擎自带的键盘导航在示例里关掉） |
| 右上工具栏 | 暂停 / 继续（停行情推流）、重置（重新采样） |
| 右侧下单面板 | 限价 / 市价、全仓 / 逐仓、杠杆滑块、止盈止损、只减仓 |
| 底部三块 | 持仓表（未实现盈亏 / 保证金 / 强平价随现价动）、委托表（可撤单）、画线记录（数据坐标 JSON） |
| 实时行情链路 | 页面自己扮一个 **WebSocket 形状的网关**（`createMarketSocket()`），走的是库里的 `createRealtimeClient` + `createRealtimeHub`：**四条 topic**（K 线 / 深度 / 仓位 / 成交，最后一条是页面自己写的自定义 topic）。订阅 / 按帧合并 / 断线退避重连 / 重连重放订阅 / 深度序列号对账全是真跑的 —— 脚注最右那一格是链路状态（`● 行情 已连接`），**点一下它就模拟断线**，可以看客户端自己重连；盘口偶尔故意丢一个序列号，对账计数（`⟳n`）会 +1 |

布局（左到右）：**图表 · 盘口 · 下单**，下方是持仓 / 委托 / 画线记录。

真交互：点盘口价格填单、限价挂单、市价立即成交、现价穿过限价单自动撮合、拖杠杆重算保证金与强平价、
滚轮缩放任一 pane 其余跟着走。

## 开发

```bash
node scripts/bench-1m.mjs 1000000   # 1M 根浏览器冒烟基准（Playwright Chromium）
npm run build && npm run verify   # types:check → build → jest
npm run test:e2e                 # playwright（端口 8102）
npm run verify:full              # verify + e2e
```

示例页在 `examples/`，e2e 会目录驱动地逐页冒烟。**示例加载的是 `dist/`，所以改了 `src`
必须先 `npm run build` 再用浏览器验证**（jest 走 `src`，会掩盖这一点）。
上游联调：把 `devDependencies` 里的 `@damoqiongqiu/ice-chart` 换成 `file:../ice-chart`。

## 许可

MIT
