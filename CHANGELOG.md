# Changelog

## [0.6.10] - 2026-12-21

### 剩余小项：K 线流热路径、图例 DOM 复用、时区 / 会话日历接入终端示例

- **`CandleStream`（`src/realtime/topics.ts`）**：
  - 新增 `recent(n)`：只要最后几根时不用 `bars().slice(-2)`（`bars()` 是整条流拷贝，2 万根就是每帧
    2 万次引用搬运）；terminal 示例改成 `change.data.recent(2)`。
  - 封顶淘汰由「每根 `splice(0, n)` 搬整个数组」改为**头部偏移 `head`**（O(1)），攒够一批（≥4096
    或过半）再压实；`bars()` / `recent()` 只拷有效段。
  - `load()` 非 `replace` 合并：快照已按 x 升序时走**线性归并 O(n+m)**（同 x 以后到的为准），
    乱序快照退回原来的 Map + sort；`replace` / `load()` 返回值改为拷贝（不再把内部数组交出去）。
- **`createSeriesLegend`（`src/shell/legend.ts`）DOM 复用**：条目节点按 series id 缓存，`refresh()`
  不再 `innerHTML = ''` 重建（每条 4 个节点 + 内联样式）；只改真正变了的文本 / 类 / 颜色，
  顺序变了才 `insertBefore`，series 删除时摘掉对应节点。
- **时间工具（`src/time.ts`）`Intl.DateTimeFormat` 缓存**：按 `locale|timezone|时制|是否带秒` 缓存
  formatter（非法时区的回退结果也按该键缓存），轴标签 / 准星 / 会话时钟反复调用不再每次构造。
- **终端示例接入时区 / 会话日历**：脚注新增时区时钟（`createTimeFormatter`）、会话状态
  （`createSessionCalendar`，演示时段 09:30–15:00）与时区下拉（本地 / UTC / 上海 / 纽约）；
  `keyOf()` 改走格式化器，切时区按 `at` 重拼全部类目 key（历史 + 未来空位）并同步链路 / 视窗；
  `atOfKey()` 增加按时区反算墙上时间的 `wallTime()`。
- 测试：新增 `recent` / 长窗口偏移淘汰 / 有序归并 / 乱序回退、图例节点复用 / 隐显 / 增删、
  格式化器缓存、时区切换 e2e（类目 key / 时钟 / 会话 / 切回本地）。

## [0.6.9] - 2026-12-21

### 性能：指标控制器缓存 / 单次刷新去重 + 打包 exports + 覆盖率门禁

- **指标控制器（`src/indicators/controller.ts`）按数据快照缓存 + 单次刷新不重复计算**：
  - 新增 `prepareSource()`：用「行对象引用数组 + 轻量字段校验（累加和 + 8 行 x 采样）」识别同一份数据快照
    （不依赖 `getCandles()` 返回同一数组引用——terminal 的 `indicatorSource` 每次都是 `poolSlice` 新切片）；
    `buildIndicatorInput` 的 10k×6 列数组物化只做一次；
  - `builtCache`：`uid|快照 key → 指标输出`；同一帧里 `paneBuild` 的 series / annotation / paneAxis 与
    `resultOf` 共用一次计算。此前 `paneBuild` 内部会把每个指标算 3 遍（series + annotation + paneAxis）、
    `resultOf` 每次全量重算；
  - `seriesFor` 直接用 `input.x`（已物化），不再每条线各跑一遍 `seriesData → xSeries → data.map`
    （BOLL 三条线就是 3 遍 10k 行映射）；
  - 缓存失效：`notify()`（add / remove / toggle / setVisible / setParams）与 `destroy()` 清空；
    数据变化由「行引用失配 / 长度变化 / 行内字段原地改动（校验和变化）」识别。
  - 实测（Chromium，10k 根 + MA / EMA / BOLL / MACD / RSI）：一次完整刷新（`overlaySeries` + `paneBuild`
    + 5×`resultOf`）**≈10.1ms → 5.9ms**（每次 tick 替换最后一根）；数据未变重复调用 **2.3ms**；
    热缓存单项：`overlaySeries 3.09→0.75ms`、`paneBuild 2.91→0.87ms`、`resultOfAll 4.06→0.51ms`。
- **`buildTradingOption` 不再重复展开系列**：有自动量柱时旧实现调了两次 `renderSeriesList(seriesList)`
  （Heikin Ashi / 带标记折线会把全量数据转换两遍）。10k 根 Heikin `toTradingOption` 3.02 → **2.06ms**。
- **`package.json` 补 `exports` map**（`import → dist/index.mjs` / `require → dist/index.cjs`，`./package.json` 透出）：
  与 `ice-web-components` 1.22.5 同一问题——此前消费方 webpack 默认 `mainFields` 命中 `browser` → 单文件 UMD，
  摇不了树。实测只引入 `formatPrice` 31KB raw / 9.7KB gz、只引入 `createTradingChart` 55KB / 17KB gz
  （整包 207KB / 64KB gz）。ESM / CJS 自引用导入均已验证。
- **覆盖率门禁**：`jest.config.js` 新增 `coverageThreshold`（语句 87 / 分支 72 / 函数 93 / 行 92，只许上调；
  基线 87.39 / 72.6 / 93.17 / 92.18），`npm run verify` 改为带 `--coverage`（新增 `npm run test:coverage`）。
- 测试：新增 `tests/indicator-controller.test.ts` 的「计算缓存」2 条（同一数据指纹只算一次 /
  数据替换·原地改·追加·参数变化重算 / 数组行与自定义字段指纹）；全量 **41 套 451 单测** + 覆盖率门禁通过，
  e2e **63 条**全过。
- 文档：`AGENTS.md` 记指标缓存口径与覆盖率门禁。

## [0.6.8] - 2026-12-20

### 新增：OKX 永续公共行情真实数据示例（验证同一套解析机制兼容不同格式）

- `examples/okx-swap.html`：OKX v5 公共行情（BTC-USDT-SWAP · 1m，免 API Key）：REST 历史 300 根（`{code,data}` 最新在前 → `rows` 反转升序）+ 两条公共 WS（`business` 端点 `candle1m`；`public` 端点 `books5` / `mark-price` / `funding-rate`）+ 文本 `ping/pong` 心跳（client `encode/decode` + `heartbeat`）+ `createOrderBook` 5 档盘口 + 标记价/资金费率 + `fallback.apiUrl` 演示断网 REST 降级 / 恢复重连；与 Binance 示例共用同一套解析抽象（未改动 hub / fallback / store）；
- `scripts/verify-okx-live.mjs`（非门禁）：Playwright 真连 OKX 公共接口，断言 300 根升序历史、K 线 / 盘口 / 标记价 / 资金费率、断网降级回写与恢复重连并截图；
- `e2e/okx-example.spec.ts`（门禁，确定性）：`page.route` + `page.routeWebSocket` 喂 OKX v5 真实报文形状（9 元组蜡烛 / `{arg,data}` 包装 / 倒序批量帧 / books5 四列档位 / 同形 mark-price & funding-rate / REST 包装），覆盖历史反转、当前根更新、多根倒序接新根、盘口同帧合并、断网三路降级、恢复重连；
- 文档：README 示例页列表与「同一套机制兼容两种真实协议」对照表（Binance vs OKX 差异 → 各自落在哪个解析钩子）；AGENTS 记录 OKX 接口口径（443 端口、business/public 端点拆分、`confirm`、`volCcy`、`fundingTime`、文本 ping/pong、REST 倒序等）。

## [0.6.7] - 2026-12-20

### 新增：实时解析抽象层（WS 推送 + REST 轮询共用，自定义格式可组合）

- 新增 `src/realtime/parse.ts`：`getPath` / `asArray` / `parseNumber` / `parseTimestamp` / `maybeJson` / `parseRows` / `RealtimeParseError`；`createRecordParser(schema, options?)` 声明式字段映射（别名路径/函数/备选数组、`parse` 转换、`required`/`default`、`transform` 丢弃、`onInvalid:'skip'` + `onError`、`.many()` 批量）；`TopicParser` / `ParsedPayload` 通用解析器契约与 `attachTopicParser(topic, parser)`；
- 新增 `src/realtime/parsers.ts`：`createCandleParser` / `createDepthParser` / `createPositionParser` 领域解析器工厂（`message` WS 帧 → 规范载荷，可一帧多条；`snapshot` REST 响应 → 快照载荷；WS 与 REST 共用字段映射 `bar` / `rows` / `level` / `item` 与 `refine` 校验）；`parseDepthLevel` / `parseDepthLevels`；
- `RealtimeTopic.decode` 现在支持返回**数组**（一帧多事件 / 多 key 批量帧，hub 按序逐条 apply）；`createCandleTopic` / `createDepthTopic` / `createPositionTopic` 新增 `parser` 选项（与旧 `decode` 二选一，旧写法完全兼容且也支持数组返回；用 parser 时 `fallback.parse` 自动取 `parser.snapshot`，无 snapshot 则不参与 REST 降级轮询）；
- `examples/binance-futures.html` 改用新解析抽象：`parseWsBar` / `parseRestBar` / `parseWsMark` / `parseRestMark` 用 `createRecordParser` 声明式映射，kline/depth 走 `createCandleParser` / `createDepthParser`，自定义 mark 价格 topic 走 `attachTopicParser`；
- 文档：README 新增「解析层：自定义数据格式（WS 推送 + REST 轮询）」章节与导出表；AGENTS 记录解析层契约（字段缺失口径、参数可见性、错误隔离、批量顺序、fallback 接线）。
- 测试：新增 `tests/realtime-parsers.test.ts`（17 条）；`verify` 41 套 **449 单测**通过；e2e 61 条通过（含 Binance 示例页 e2e）。

## [0.6.6] - 2026-12-20

### 新增：Binance 合约公共行情真实数据示例 + 确定性 e2e + 联网验证脚本

- `examples/binance-futures.html`：接 Binance USDⓈ-M 合约**公共**行情（BTCUSDT 永续 · 1m，免 API Key）：REST 历史 300 根 + 两条公共 WS（`market` 流 `kline_1m` / `markPrice@1s`，`public` 流 `depth20@100ms`）+ `createOrderBook` 盘口 + 标记价/指数价/资金费率 + 两个 hub 配 `fallback.apiUrl` 演示断网 REST 降级 / 恢复 WS 重连；首屏有种子 K 线（网络慢/离线也能看）；
- `scripts/verify-binance-live.mjs`（非门禁）：Playwright 真连 Binance 公共接口，断言 REST 历史 / K 线 / 标记价 / 盘口 / 断网降级 / 恢复重连全链路并截图；
- `e2e/binance-example.spec.ts`（门禁，确定性）：`page.route` + `page.routeWebSocket` 拦截并喂真实报文形状（kline / markPriceUpdate / depthUpdate 快照、REST 12 元组 K 线 / 盘口 / premiumIndex），覆盖历史加载 → 当前根就地更新 → 追加新根 → 标记价 → 盘口（同帧合并）→ 断网 REST 降级回写 → 恢复重连；
- 文档：README 示例页列表新增本页与联网验证命令；AGENTS 记录合约 WS 前缀拆分（market / public / private、旧 `/ws` 路径不推 kline）、`depth20@100ms` 全量快照语义、REST 12 元组与盘口/premiumIndex 形状、x 用毫秒串等约定。

## [0.6.5] - 2026-12-20

### 新增：实时层 REST 降级（WS 断开后自动走 API，可选）

- `createRealtimeHub` 新增可选 `fallback` 配置：`{ apiUrl, graceMs?, intervalMs?, maxIntervalMs?, maxFailures?, timeoutMs?, headers?, fetch?, onState? }`；不配则行为与以前完全一致；
  - WS 离开 `open`（connecting / reconnecting / closed，不含初始 idle）超过 `graceMs`（默认 1000ms）仍未连上 → 自动对每条支持 fallback 的订阅轮询 REST，激活即拉一次、之后按 `intervalMs`（默认 2000）轮询；连续失败按 `intervalMs × 2^(n-1)` 退避到 `maxIntervalMs`（默认 15000），达 `maxFailures` 停掉该 key；单次请求 `timeoutMs`（默认 8000）超时、非 2xx、`parse` 抛错都计失败并报 `onError`；
  - 轮询结果走与 WS 相同的 `apply` + 按帧合并路径（`onData` / `hub.data(key)` 完全一致）；WS 恢复立即停轮询，并（仅本轮降级激活过时）做一次快照回补；`epoch` 守卫丢弃迟到的旧响应；主动 `client.close()` 不降级（已激活的也停），重试耗尽导致的 `closed` 仍走 API；
  - `hub.fallbackState()` 返回 `{ active, keys, failures, lastError?, reason? } | null`；`fallback.onState` 状态变更回调；
  - `RealtimeTopic` 新增 `fallback?: { path?, parse?, intervalMs? }`；内置 `createCandleTopic` / `createDepthTopic` / `createPositionTopic` 带默认 REST 约定（`/kline?symbol=&interval=`、`/depth?symbol=`、`/positions`）并支持 `fallback` 覆盖；K 线 `apply` 新增 `{ bars }` 载荷（`CandleStream.load` 合并，`kind: 'load'`），仓位快照支持 `{ positions, replace: true }` 整体替换；
  - 新导出：`resolveApiUrl`、类型 `RealtimeFallbackOptions / RealtimeFallbackState / RealtimeTopicFallback`；`createRealtimeClient` 的 `onState` detail 新增 `manual`（仅主动 `close()` 为 true）；hub 统一经 `client.on('state' / 'message')` 处理状态与报文（外部注入 client 也能正常收消息与状态）；
- 测试：新增 `tests/realtime-fallback.test.ts`（13 条）；`verify` 全量 40 套 **432 单测**通过。

## [0.6.4] - 2026-12-20

### 性能：1M 根实时 + 缩放渲染提速（内核 0.30.22） + 自动量柱跟随 K 线 `appendData`

- 性能剖面结论落地（`plans/perf-profile-1m.md`，配套 `@damoqiongqiu/ice-chart` 0.30.22）：
  - 缩放到最后 300 根的静态帧（K + 自动量柱 + MA7/25）：15.8–17.5ms → **1.3–1.6ms**；
  - 实时只对 K 调 `appendData`（nocap）：append 90ms → **~1.2ms**，tick 合计 ~100ms → **~3.8ms**；
  - K + 量柱 + MA7/25 全对齐同批追加：tick ~116ms → **~4.3ms**；环形稳态 ~12.7ms（首转环 ~390ms 一次性）；
- **自动量柱跟随 K 线的 `appendData`**：`createTradingChart` 在返回实例上包一层 `appendData`——对带 `id` 的 K 线源追加时，同一批里自动追加 `<id>__volume`（新导出 `buildVolumeItem` / `readCandleX`，与 `buildVolumeSeries` 逐项同规则；`maxPoints` 等选项原样带上）。旧写法在同一个 tick 里再手动推同 x 的 `<id>__volume` 会被识别为重复并忽略；`autoVolume: false` / `volume: false` 不生成量柱、也不跟随；
- `scripts/profile-1m.mjs` 更新实时场景（只推 K / 同批推 MA / 环形）并输出 CDP 函数级热点；`plans/perf-profile-1m.md` 补「优化后复测」；
- 门禁：新增 `tests/volume-follow.test.ts`（6 条）；全量 39 套 **419 单测** + **59 e2e** 通过（内核 `verify`：77 套 690 单测通过；内核 e2e 42 条中 `annotation` 存盘逐像素用例为改动前已存在的失败，已在 main 基线复测确认与本次无关）。

### 性能剖面（1M 根）：测量工具 + 结论

- 新增 `scripts/profile-1m.mjs`：1M 根 K 线分段剖面（数据/指标纯函数/对象分配/建图与首帧/缩放 300 根同步渲染（正常 vs Canvas 落墨打桩）/四种实时追加写法 + CDP CPU 采样按函数归因）；`plans/perf-profile-1m.md` 记录数据与结论；
- 结论：瓶颈是类目轴上 raw 虚拟派生系列可见窗口退化为全量 1M（`xMonotonic=false` → 每帧全量扫描；量柱 `drawDense` 按全量聚合）；实时只追加 K 会使 `xFrom` 点数失配 → 类目域退回 `String()+Map` 合并（~90ms/tick）；环形态稳态 append ~2.2ms + 渲染 ~10ms（首帧转环 ~380ms 一次性）。

### 下单面板视觉重做 + workbench PNG 预览修复

- `examples/terminal.html` 下单面板对齐主流合约/交易票样式（参考 TradingView Order Ticket 与主流交易所合约下单区）：
  - 保证金模式改**分段控件**（全仓/逐仓在深色槽内，选中实底）；杠杆胶囊用强调色描边 + ▾；更多改图标按钮；
  - 价格输入**预填最新价**并加 `0.00` 占位，高度 36px、聚焦强调色描边 + 光环；「最优价」改透明底强调色描边按钮（不再像第二个输入框）；
  - 百分比档位从无标签菱形改为 `0% / 25% / 50% / 75% / 100%` 圆点滑轨（保留点击 + 拖拽吸附）；
  - 杠杆滑杆收进独立浅底描边行；止盈止损 / 只减仓改**深色自绘复选框**（去掉原生白框）；
  - 买入/卖出按钮统一 38px 高、13px 字重 600、按下反馈；提示行更紧凑；
- `examples/workbench.html`：`#png-preview` 初始隐藏（不再显示破图图标），导出成功后显示。

## [0.6.3] - 2026-12-20

> 外壳组件全部迁移完成（会话分隔线 / 极值标记 / 最新价线 / 叠加图例 / 十字准星 / 标尺手势），终端示例页只剩业务自绘；新增 1M 根浏览器冒烟基准脚本。
> 门禁：38 套 **413 单测** + **59 e2e** 全绿；内核要求不变（真百分比 / 刻度密度需 `@damoqiongqiu/ice-chart` ≥ 0.30.21）。

### 外壳组件迁移：十字准星 + 标尺手势（终端示例页） + 1M bench 脚本

- **`createCrosshair`** 增 `enabled`（切深度图视图时隐藏并忽略指针）与 `vlineClassName / hlineClassName / priceTagClassName / timeTagClassName` 覆盖选项，句柄暴露 `vlineElement / hlineElement / priceTagElement / timeTagElement`；
- **`createAxisGestures`** 增 `onDragStart / onDragEnd / onResetValue` 回调；
- `examples/terminal.html`：删除自绘的 `paintPointer`（含磁吸 / 读数标签 / 时间签 / 十字线）与 `onAxisDragStart / onAxisDragMove / onAxisDragEnd / onAxisDblclick / onTrackpadWheel / onAxisWheel`；十字准星改用 `createCrosshair`（class 传 `vline / hline / tag price / tag time`；磁吸取 `readout` 最近 OHLC，读数走 `paneValueLabel`，时间签走 `displayLabel`；`enabled` 绑定 `chartView==='basic'`）；标尺手势改用 `createAxisGestures`（`isBlocked` 绑画线模式，`onDragStart/End` 管光标 `ns-resize`，`onResetValue` 重算刻度密度 + hint，`onChange` 同步 chrome / 时间平移后重排）；准星价签与最新价签避让改由 `syncPriceTagCollision()` 用组件 `pointer()` 计算；
- **`scripts/bench-1m.mjs`**：Playwright Chromium 本地静态服务 + 1M 根合成 K 线冒烟基准（首次建图渲染、20 次 appendData 均值、画布落墨）；实测 1M 根 `buildMs≈913ms`、`tickAvg≈107ms`（非滚动窗口，仅作观察）、`ink≈286k`。

### 外壳组件迁移：叠加图例（终端示例页）

- `createSeriesLegend` 增 `itemClassName / swatchClassName / nameClassName / valueClassName` 覆盖选项（终端传 `item / swatch / name / val` 复用 `.pane-title.legend` 原样式），点击切换显隐后自动刷新 `off` 态；
- `examples/terminal.html` 删自绘的 `renderPriceLegend` 与容器点击监听，改由 `createSeriesLegend` 驱动（读数下标 / xValue 来自 `readout.read()`，值格式化仍走 `TerminalPage.price`）；`renderPaneTitles` 只调 `priceLegendView.refresh()`；
- 仍自绘：十字准星（`.hline/.vline/.tag.price/.tag.time` + 磁吸/读数/时间签/碰撞）与标尺手势（`onAxisDrag*` + cursor/hint 状态机）。

### 外壳组件迁移：最新价线 + 右轴价签（终端示例页）

- `createPriceLine` 增 `lineClassName` / `tagClassName` 选项与 `lineElement / tagElement` 句柄（旧外壳传 `lastline` / `tag last` 复用原样式；宿主拿 tag 节点做准星避让）；
- `examples/terminal.html` 删掉自绘的 `paintLastPrice`（坐标计算）与 `.lastline / .tag.last` 节点，改用 `createPriceLine` 挂 chrome 覆盖层：涨跌配色、出视野钉边、两位小数价签由组件负责；准星价签碰撞隐藏仍由页面 `paintPointer` 操作 `chrome.ltag`（即组件的 tagElement）；
- 仍自绘：十字准星（深度耦合磁吸/读数/时间签）、叠加图例（`.pane-title.legend .item` 样式耦合）、标尺手势（光标/hint 状态机）。

### 外壳组件迁移：会话分隔线 / 窗口极值标记（终端示例页）

- `src/shell/sessionLines.ts` 增 `className` 选项（旧外壳传 `session-layer` 复用原样式），分隔线改用 `border-left` 1px；覆盖层 `overflow: visible` 以贯穿整摞 pane；
- `src/shell/extrema.ts` 增 `className` / `markerClass`（旧外壳传 `extreme` 生成 `.extreme.high/.low`）选项；
- `examples/terminal.html`：删除自绘的 `syncSessionLines()` / `syncExtremes()` 与 chrome 里的 `.session-layer` / `.extreme` 节点，改由 `createSessionLines` / `createExtremaMarkers` 挂进 chrome 覆盖层；开关与视图切换调用组件的 `refresh()`；
- 百分比 / 指数刻度密度：依赖内核 `ice-chart` **0.30.21**（`TransformScale.ticks` 改 1/2/2.5/5 细梯子，修复涨跌幅跨度窄时只剩两三个刻度导致 e2e 偶发失败）；本仓 57→59 e2e / 413 单测全绿；
- 仍留在页面自绘的外壳：十字准星（与磁吸 / 收头 / 读数状态机深度耦合）、最新价线（与准星价签避让耦合）、叠加图例、标尺手势。

## [0.6.2] - 2026-12-20

> 第 13~16 批 + 标尺拖拽偶发修复：阶梯线 / 基线图 / HLC 面积、Pivot Points、Volume Profile、终端交易层接线（BrokerAdapter + createTradeLayer）、标尺拖拽自动量程还原修复。
> 门禁：38 套 **413 单测** + **59 e2e** 全绿。

### 标尺拖拽偶发失败的根因与修复

- **根因**：`applyValueAxisScale` 拖回出发点时用 `setDomain('y', snapshot, 'zoom')` 还原，而引擎的 `clampAxisDomain` 会把 y 窗口夹到**完整数据域**；自动量程的域可能因 nice 取整 / 留白比完整域更宽 → 边缘少一档（实测 `[41700,42400] → [41750,42400]`，约 15% 概率）。
- **修复**：`beginValueAxisScale` 用 `toJSON().view.y === null` 记录按下时是否自动量程；还原时若为自动量程 → 清 y 视图状态（`setOption(..., preserveView:false)` + 还原 x，与 `resetAutoScale` 同路），手动量程仍走快照 `setDomain`。
- 终端 `onAxisDragEnd` 收到 `pointerup` 坐标补最后一笔（快速拖动时最后一个 pointermove 可能被合并/丢弃），并取消拖拽期间排队的 rAF 刷新（避免旧 tickCount 重取整）。
- `tests` 的「标尺按住上下拖」e2e：基准窗口改为等自动量程稳定后再读；还原断言按「同一视野」容差（跨度差 ≤ max(120, 20%)、中心差 ≤ 60，自动量程重取整允许一档 50）；连跑 20 次全过。
- 库侧 `src/shell/axisGestures.ts` 的 pointerup 同步补了最后一笔坐标。

### 终端示例页交易层接线（第十六批）

- `examples/terminal.html` 新增 `createBrokerAdapter()` / `executeBrokerOrder` / `modifyBrokerOrder` / `cancelBrokerOrder` / `syncTradeLayer`：
  下单（市价 / 限价）、撤单、拖线改单统一走库侧 `BrokerAdapter` 契约；`createTradeLayer` 挂到主图，订单线 / 持仓线实时反映 `this.orders` 与 `this.position`（`paintAll` 与 `matchOrders` 后同步，每帧 `refresh` 跟随价格轴变化）；页面仍自带模拟撮合。
- 新增 `e2e/trade-layer.spec.ts`（2 条）：限价下单 → 订单线出现 → 适配器改单 → 委托表撤单移除；市价下单 → 持仓线 → 反向平仓后消失。
- e2e 57 → **59** 条；单测 413 不变。

### Pivot Points 与 Volume Profile（第十五批）

- **Pivot Points**（`src/indicators/pivot.ts`）：`pivotLevels(H, L, C, method)` / `pivotPoints(input, { method, days })`（按类目 key 的日历日分组，用前一周期的 HLC 算 P / R1-3 / S1-3；标准与斐波那契两套算法）；注册指标 `pivot`（overlay，7 条水平线，`method` 可选 standard/fib）；内置指标 23 → **24**。
- **Volume Profile**（`src/indicators/profile.ts`）：`volumeProfile(source, { bins, lookback, valueAreaRatio })` —— 按价格区间分桶、按高低重叠分摊成交量、买卖拆分、POC（并列取低价桶）、价值区（从 POC 向两侧扩展到 ≥ ratio×总量）；**价格水平统计**，不注册进时间对齐注册表。
- 新增 `tests/indicators-extra.test.ts`（6 条）；单测 407 → **413**。

### 基线图 / HLC 面积（第十四批）

- 新增 `src/series/AreaVariants.ts`：
  - `BaselineSeries`（`baseline`）：继承 `LineSeries`，只换 `doRender` —— 以基线（`option.baselineValue`，缺省可见首点）为轴，上方涨色 / 下方跌色，分区裁剪填充（半透明面积 + 折线）；
  - `HlcAreaSeries`（`hlc_area`）：继承 `CandlestickSeries`，复用列存 / 窗口 —— 最高~最低带状填充 + 收盘折线。
- 注册 `baseline` / `hlc_area` 系列类型；图表类型注册表新增 `baseline`（基线图）与 `hlc_area`（HLC 面积）；终端示例页类型菜单加入两项；
- 测试：`tests/chart-types.test.ts` 增两项映射与真实建图用例（12 条，单测 405 → **407**）；`e2e/chart-types.spec.ts` 增切换断言。

### 阶梯线图表类型（第十三批）

- 新增 `src/series/StepLineSeries.ts`（继承 `LineSeries`，只换 `doRender`：相邻两点先水平后垂直，`null` 抬笔），注册系列类型 `step_line`；
- 图表类型注册表新增 `step`（`renderAs: 'step'` → `step_line`，走自定义系列默认 `virtual: true`）；终端示例页类型菜单新增「阶梯线」；
- 测试：`tests/chart-types.test.ts` 增 step 用例（10 条）；`e2e/chart-types.spec.ts` 增阶梯线切换断言；404 → 405 单测，57 e2e 全绿。

## [0.6.1] - 2026-12-20

> 示例页接线与内核轴能力：画线面板 16 工具、回放条 UI、真百分比 / 指数 100 / 倒置坐标（内核 `@damoqiongqiu/ice-chart` **0.30.20**）。
> 门禁：37 套 **404 单测** + **57 e2e** 全绿。`peerDependencies` 仍为 `^0.30.1`（新轴能力需 ≥ 0.30.20，旧版退化线性）。

### 内核轴扩展接线：真百分比 / 指数 100 / 倒置（第十二批）

- **内核 `ice-chart`（本地 link 的 `../ice-chart`，分支 `feat/axis-transform-scale`，提交 `1cf359f`）**：
  - `ScaleType` 新增 `'percent'` / `'indexed'`；`AxisOption` 新增 `baseValue` / `invert`；
  - 新增 `TransformScale`（域保持原始值，映射 / 反投影 / 分位换算按基期；刻度在百分比空间取整 → 真刻度）；`createScale` 支持 invert 与两种新比例尺；`layout.ts` / `ICEChart.ts` 透传 `axis.option.invert / baseValue`；`formatTick` 走 `scale.format`；
  - 上游新增 `tests/scale/transform-scale.test.ts`（3 条），全量 **76 套 681 单测** 全绿。
- **`examples/terminal.html`**：`priceScaleAxis()` 改用 `type:'percent' + baseValue`（保留 `±0.00%` formatter）、新增 `indexed`（`xx.xx`）与 `invert`；右键菜单加「指数 100」「倒置坐标」；`priceLabel` 支持指数口径；左侧图标条 / 既有交互不变。
- 新增 `e2e/axis-scales.spec.ts`（2 条）；既有「百分比坐标」e2e 的标签正则放宽为允许 `0.00%`（真刻度会正好落在基期 0）。
- ⚠️ 上游 `ice-chart` 改动尚未发 npm（本仓 dev 通过既有 `node_modules/@damoqiongqiu/ice-chart -> ../../../ice-chart` 符号链接生效）；发布新 `ice-chart` 后再把本包 peer 下限 / 依赖说明对齐。

### 回放条 UI 组件（第十一批）

- 新增 `src/replayBar.ts`：`createReplayBar({ controller, container, speeds })` —— 播放/暂停、单步后退/前进、速度下拉、进度与状态，状态全部从 `ReplayController` 读并订阅自动刷新；新增 `tests/replay-bar.test.ts`（3 条）。

### 示例页画线面板接线（第十批）

- `examples/terminal.html` 的「画线」面板新增「更多工具」分组：库侧 16 个工具全部可选（ray / extended / hline_ray / crossline / channel / fib / fib_ext / ellipse / arrow / text / measure / position）；左侧图标条保持原 4 个快捷入口不变。
- 画线提示按锚点数给引导（1 点 / 2 下 / 3 下），`setDrawingTool` 用 `requiredPoints()` 计算。
- 新增 `e2e/drawing-panel.spec.ts`（2 条）。

## [0.6.0] - 2026-12-20

> 大版本增量（9 个批次）：指标框架与 23 个指标、画线 N 点框架与 16 个工具、图表类型注册表（9 种类型）、
> 状态快照 / 布局存储 / 多图网格 / 对比叠加 / CSV+PNG 导出、预警引擎 / 回放控制器、交易执行层
> （订单/持仓/止盈止损线 + Broker 适配器契约 + 逐笔成交）、i18n / 无障碍数据表 / 触屏手势 / 历史分页、
> 工作台示例页 `examples/workbench.html`。
> 门禁：`npm run verify` 全绿（**36 套 401 条单测**）+ **53 条 e2e** 全绿。

### 新增

- **指标框架**（`src/indicators/` 目录化；原 `src/indicators.ts` 降为出口，旧导出名与行为不变）：
  - 类型：`IndicatorDescriptor / IndicatorInput / IndicatorOutput / IndicatorParamSpec`；
  - 注册表：`registerIndicator / unregisterIndicator / getIndicator / listIndicators`（内置 5 个原指标已迁为描述符）；
  - 控制器：`createIndicatorController`（`add / remove / toggle / setParams / setVisible / overlaySeries / paneSeries / paneAnnotation / paneAxis / paneBuild / resultOf / subscribe`），参数归一化（越界拒绝回退、整数取整、多周期列表），副图轴域支持固定 / includeZero / symmetricZero / 按可见窗口重算，多个副图指标同 pane 合并；
  - 参数表单：`createIndicatorSettingsForm`（按 schema 自动生成，`change` 才回调）；
  - 工具条适配：`createToolbarIndicatorHost`；
  - 选择器：`createIndicatorPicker`（搜索 / 主图副图分组 / 勾选）；
  - 参数模板：`createMemoryPresetStore / createLocalStoragePresetStore / captureIndicatorPreset / applyIndicatorPreset`。
- **18 个新指标（纯函数 + 描述符）**：WMA、VWMA、SMMA、ATR、Parabolic SAR（scatter）、SuperTrend、Keltner、Donchian、Ichimoku、KDJ、Stochastic RSI、CCI、ADX/DMI、Williams %R、ROC、OBV、MFI、VWAP；内置指标合计 23 个。计算件：`rollingHighest / rollingLowest / wma / vwma / smma / trueRange / atr`。
- **外壳组件**（`src/shell/` + `src/shell.ts` 出口）：`createChartSurface`（覆盖层对齐画布）、`createPriceLine`、`createCrosshair`、`createExtremaMarkers`、`createSessionLines`、`createSeriesLegend`、`createCountdown`、`createChartKeyboard`、`createAxisGestures`（标尺命中 / 双击自适应 / 滚轮缩放 / 拖拽缩放 / 右键 / 触摸板横向平移）。
- **`PaneStack`**：新增 `ids`（全部 pane id）、`setPaneWeight(id, weight)`（运行中调整高度权重并重排）。
- 示例页的键盘手势改用库组件 `createChartKeyboard`（行为不变，e2e 覆盖）。
- **示例页「指标」面板接入控制器**：主图叠加 3 个原有项 + MACD/RSI 保持单选语义不变，新增「更多主图叠加 / 更多副图指标」两节（全部 23 个指标可开 / 关；可多个副图指标并存同一 pane）；旧字段（`macdParams / rsiPeriod / maPeriods / indicators / paneKind`）保留为控制器镜像，既有 e2e 与 `__page` 契约不变。新增 `e2e/indicators-panel.spec.ts`（3 条）。

### 测试

- 新增 `tests/indicator-controller.test.ts`、`tests/indicators-pack.test.ts`、`tests/shell.test.ts`、`tests/indicator-ui.test.ts`；
- 单测 287 → **401**（36 套）；e2e 44 → **53** 条全绿。

### 画线 N 点框架（第三批）

- `src/drawing.ts` 拆为 `src/drawing/{types,tools,layer,index}.ts`（出口 `src/drawing` 不变，旧导入路径继续可用）：
  - **工具注册表**：`registerDrawingTool / getDrawingTool / listDrawingTools / requiredPoints`；每个工具声明锚点数 + `geometry`（像素坐标 → 图元）；
  - **16 个内置工具**：原有 `hline / vline / trend / rect` + `ray / extended / hline_ray / crossline / channel（平行通道）/ fib（回撤）/ fib_ext（扩展，3 点）/ ellipse / arrow / text / measure（涨跌幅 + 根数）/ position（多空仓位，3 点）`；
  - **图层能力**：`undo / redo / canUndo / canRedo`（快照栈，默认上限 100；拖拽结束才入历史）、`update(id, patch)`（颜色 / 样式 / 文本 / 锁定 / 隐藏 / 锚点；锁定后锚点不可改）、`serialize()` v2（`{ version: 2, items }`）、`load()` 同时接受 v2 与 v1 数组并丢弃非法项；
  - 原有 4 个工具与旧 API / 旧测试行为保持不变；新增 `tests/drawing-tools.test.ts`（9 条）。
- 本批未完成：画线对象列表 / 样式面板 / 左侧工具条组件（库组件层）与画线随 PNG 合成导出（放 E 阶段导出一起做）；示例页左侧图标条仍是旧的 4 个工具。

### 图表类型注册表 + 时间工具（第四批）

- **`src/chartTypes.ts`**：图表类型注册表（`registerChartType / getChartType / listChartTypes / expandTradingSeries / heikinAshiData`），`renderAs` 扩展为：
  `candlestick / candle / hollow / ohlc / hlc / columns / heikin / line / area / line_markers`。
  - 新增 `src/series/CandleVariantSeries.ts`（`OhlcBarSeries / HlcBarSeries / ColumnsSeries`，复用 CandlestickSeries 的列存 / 窗口 / 命中，只换落墨）并在 `registerTradingSeries` 注册；
  - Heikin Ashi 走 `transformData`（不改调用方数据）；带标记折线走 `extraSeries`（主折线 + 散点）；
  - `expandTradingSeries` 保留交易语义：影线量程、成交量、OHLC 提示框仍按原始 K 线算。
- **`src/time.ts`**：`formatMarketTime / createTimeFormatter`（时区、12/24 小时制、date/time/datetime/full 四种模式）+ `createSessionCalendar`（时段边界、周末、节假日）。
- 示例页图表类型菜单新增：美国线 / 收盘线 / 柱状 / 平均 K 线 / 带标记折线；新增 `e2e/chart-types.spec.ts`（2 条）。
- 新增 `tests/chart-types.test.ts`（9 条）与 `tests/time.test.ts`（6 条）。
- 本批未完成：阶梯 / 基线 / HLC 面积（需新渲染器）；**真百分比 / 指数 100 / 倒置轴**（上游 `ScaleType` 仅 linear/category/time/log，待上游扩展或数据归一化方案）；时区 / 会话日历尚未接进示例页 UI。

### 状态快照 / 布局 / 多图网格 / 对比 / 导出（第五批）

- **`src/state.ts`**：`captureChartState / applyChartState / isChartState / cloneChartState`（上游 `toJSON / fromJSONObject` + 交易层信封；`optionPatch` 补回 formatter 等函数字段）；`createLayoutStore`（save/load/list/remove/clear，走 localStorage 或注入存储）。
- **`src/layout.ts`**：`createChartLayout({ container, preset, cells, sync })` — 1/2/3/4/6/8 网格预设、`setGrid / setPreset / resize / syncDomains / chartOf / holderOf / destroy`；默认 `linkCharts(axis:'x')` 联动时间轴、悬停与缩放；空格子占位。
- **`src/compare.ts`**：`buildCompareSeries(main, target, { mode: 'absolute'|'percent'|'invert', baseIndex, axisIndex, color })`（按类目对齐、缺失给 null）+ `indexTo100`。
- **`src/export.ts`**：`exportChartCSV`（RFC 4180 转义 / 字段裁剪 / 分隔符）、`exportChartPNG`（画布 `toDataURL` + 画线 SVG 补 xmlns/viewBox 后栅格化合成，失败退回画布）、`serializeDrawingSVG`。
- 新增 `tests/state-layout.test.ts`（12 条）。

### 预警引擎 + 回放控制器（第六批）

- **`src/alerts.ts`**：`createAlertEngine` — 条件 `price-cross / range(enter|exit) / change-pct(window,direction) / indicator(above|below|cross-up|cross-down, 走指标注册表) / custom(谓词)`；AND/OR 组合上限默认 5；同一根 K 默认去重（`repeatPerBar` 可开）；`check(candles)` 返回本次触发并写日志、抛 `onTrigger`、调用 `notifiers`；适配器 `createBrowserNotificationNotifier` / `createWebhookNotifier`；构造糖 `priceCross / rangeAlert / changePctAlert / indicatorAlert`。
- **`src/replay.ts`**：`createReplayController` — 在不可变历史数据上移动光标，`slice()` 产出截断到光标的 `TradingSeriesOption`；`play / pause / toggle / step / setSpeed(0.5~50) / seek(下标|类目 key|Date) / reset`；状态 `idle|playing|paused|finished`；计时器可注入（`scheduler`）；`onBar / onStateChange / subscribe`。
- 预警线 / 回放条等 UI 面板尚未做（库核心已就绪）；示例页未接预警面板与回放。
- 新增 `tests/alerts-replay.test.ts`（8 条）。

### 交易执行层（第七批）

- **`src/trading.ts`**：
  - 纯函数：`unrealizedPnl / positionMargin / positionRoe / liquidationPrice / estimatedMargin / snapToTick`；
  - `BrokerAdapter` 契约（`placeOrder / modifyOrder / cancelOrder / closePosition / modifyPosition` 全可选）；
  - `createTradeLayer`：订单线 / 持仓线 / 止损 / 止盈线（HTML 覆盖层，对齐画布，可拖拽改价、tick 吸附、回调 `modifyOrder / modifyPosition` + `onAction`）、成交标记（右缘小三角）、`setData / upsertOrder / removeOrder / upsertPosition / removePosition / setFills / lines / refresh / destroy`；
  - `createTradeTape`：逐笔成交列表（`push / setData / clear / list / destroy`，新数据在前、按方向着色、上限裁剪、`formatMarketTime` 时间列）。
- 新增 `tests/trading.test.ts`（9 条）。
- 本批未做：示例页的下单面板 / 撮合模拟尚未改走适配器与新交易层（页面仍自带模拟）。

### 工程化：i18n / 无障碍 / 触屏 / 数据契约（第八批）

- **`src/i18n.ts`**：locale 注册表（zh / zh-TW / en / ja / ko / es / ar / he），`registerLocale / resolveLocale / getLocale / listLocales / isRtlLocale / applyLocale / messagesForLocale`；前缀 / 繁体解析、RTL 标记、`applyLocale` 写 `lang / dir`。
- **`src/a11y.ts`**：`createA11yDataTable` — 把上游 `getDataTable()` 渲染为真实 `<table>`（caption / thead / tbody，最多 `maxRows` 行）。
- **`src/touch.ts`**：`createTouchGestures` — 双指捏合 `onPinch(factor, info)` + 双指平移 `onPan(dx, dy, info)`；第二指落下即建立基线、只统计 touch 指针、抬起重置。
- **`src/datafeed.ts`**：`TradingDataProvider` 契约（`loadHistory / subscribeBars / subscribeDepth / searchSymbols`）+ `createHistoryPager`（首页 / 翻页去重 / 并发保护 / `maxBars` 裁剪 / 游标推进 / reset）。
- 新增 `tests/engineering.test.ts`（7 条）。

### 示例页接线：workbench.html（第九批）

- 新增 `examples/workbench.html`（单类 `WorkbenchPage`，符合示例页写法棘轮）：4 图网格（`createChartLayout` + `setPreset('1'|'2'|'4'|'8')`）、
  `buildCompareSeries` 对比叠加、`captureChartState / applyChartState` + `createLayoutStore` 保存/恢复、`exportChartCSV` / `exportChartPNG`（真实浏览器下含画线 SVG 合成）、
  `createAlertEngine` 价格穿越触发 + 日志、`createReplayController` 回放（按帧刷新 c1 + 暂停）。
- 新增 `e2e/workbench.spec.ts`（3 条）；示例冒烟目录驱动自动覆盖新页面（+1 条）。
- 内核 `ice-chart` 真百分比 / 指数 100 / 倒置轴评估：`ScaleType` 仅 `linear/category/time/log`，新增需在上游 `scale` 工厂 + 轴刻度 + 类型联合三处扩展并跟版 dist；本批未动上游，留待专门的内核批次（或数据归一化方案）。

### 本批未完成（下一批）

- `examples/terminal.html` 的十字准星 / 价签 / 图例 / 极值 / 会话线 / 标尺手势整体迁移到 `src/shell/*`（目前只在库模块层，示例页仍用自绘实现；键盘已迁）；
- 新指标的参数编辑表单 / 模板 UI 尚未挂进示例页（库侧 `createIndicatorSettingsForm` / `createIndicatorPicker` / preset store 已就绪）；
- Volume Profile、Pivot Points（依赖会话边界，放到时间/日历阶段）；
- 动态增删副图（`PaneStack` 目前只支持建栈时声明 + 调权重）。

## [0.5.0] - 2026-09-29

> 全面对齐合约盘面（盘口 / 抬头 / 图例 / 周期条 / 底部页签 / 行情条），并新增两块库能力：
> **隐藏某块 pane**（`setPaneVisible`）与**深度图**（`src/depth.ts`）。

### 变更（破坏性：盘口的深度条与中间行）

- **深度条改成「本行合计 ÷ 两侧合计最大值」**：与盘口的「合计」列**同源**、从中间价往外
  单调变长，薄的那一侧整体变短。之前是「单档量 ÷ 两侧最大单档量」，会画出「最优价那一档
  比最远档还长」—— 任何交易所都看不到那种画面，且与它背后那一列「合计」自相矛盾。
  口径是对着真实盘口**同一瞬间逐行对账**出来的（`3.100 ÷ 15.139 = 20.48%` 逐项吻合）。
  ⚠️ 这一条会改变所有接入方的盘口观感。
- **中间行换成「最新价 + 方向箭头 + 参照价」**（原来给的是「中间价 + 价差」）：方向与颜色 =
  最新价 vs 参照价，相等时不画箭头；参照价取**上一个显示值不同**的中间价（真实行情的重复推送
  不能把它抹成自己）。`book.spread()` 仍是公开 API（只是不再占中间行）；`midColor` 优先级最高，
  调用方显式给就盖掉方向判定。
- **盘口买卖对称**：每侧各占一半高度，装不下的档**从远离中间价的一端**裁，高度锁成整数行
  （此前是十档卖盘先排满、买盘只剩 3 档）。

### 新增

- **`src/panes.ts`：`setPaneVisible(id, visible)` / `isPaneVisible(id)`** —— 隐藏的块不参与高度
  分配、也不参与 x 域联动（联动会重建），于是「切换视图」不必重建整摞 pane（重建会丢缩放窗口
  与画线）。`stack.link` 随之改成取值器。
- **`src/depth.ts`**：`cumulativeDepth()` / `createDepthSeries()` / `depthPriceRange()` ——
  深度图（盘口累计深度，横轴是**价格**，不是时间）。
- **`src/metrics.ts`：`amplitudePct()`**；**`src/format.ts`：`formatPctFixed()`**（定宽两位小数）。
- 文案目录：`indicators.depthBid / depthAsk`；均线序列名统一成 `MA(7)` 口径（`EMA(12)` 同理）。

### 示例页（terminal.html）

- 图表右上角**视图切换**（基本版 ↔ 深度图），落在**工具条那一行的右端**（盘面的位置）。
- **窗口极值标记**：可见窗口的最高 / 最低价上一条短横线 + 价格。
- 抬头：补 `合约持仓量 (USDT)` 与「更多」折叠（`24h 振幅` / `合约持仓量 (SYN)`）。
- 抬头图例：字段与顺序对齐（**时间在前** → 开 / 高 / 低 / 收 → 涨跌幅 → 振幅）、整行同色、
  成交量归量图；量图那一行 = `Vol(SYN) … Vol(USDT) …` + 两条均量线的值。
- 周期条：`1秒 · 15分钟 · 1小时 · 4小时 · 1天 · 1周`（**新增 1秒 周期**，类目 key 带秒）。
- 底部页签：`仓位(0) · 当前委托(0) · 历史委托 · 历史成交 · 资金流水 · 仓位历史 · 交易机器人 ·
  资产 · 画线记录(0)`（后六块是表头 + 空态，演示页没有对应数据源）。
- 顶部行情条只留 3 个交易对与涨跌幅；盘口三态视图改**图标**；档位下拉去掉边框。

### 修复

- **视图切换写错了目标 pane**：`fitDepthDomain()` 一度写 `chartOf('price')`，把基本版的**类目域**
  改成一串数字 —— 切回基本版蜡烛画不出来。
- **绘图区左侧留白被两个东西压着**：画线工具条（`z-index: 3`）与工具条那一行的左端叠在同一块
  像素上，导致工具条的**第一个按钮点不动**（把「1秒」放到收藏第一位才暴露）。
- 指标参数面板改快 / 慢线会**丢掉第三条均线**（`[period, periods[1]]` 把 99 覆盖掉了）。
- 空态文案写死中文（切英文不翻）；`renderReadout` 的签名漏了 high / low（正在走的那一根不刷新）。

### 测试

- `npm run verify` 全绿（lint / types / build / **287 单测** / bench / 包体检）；`e2e` **44 条全绿**。
- 新增 `tests/depth.test.ts`、`tests/metrics.test.ts`、`tests/format.test.ts`、`tests/panes.test.ts`
  的 `setPaneVisible` 一条；e2e 新增「图表视图切换」「盘口买卖对称」「工具条第一个按钮可点」等回归。

### 还剩什么

- 那条「标尺上按住上下拖」的 e2e 仍是**偶发**（单跑 3/3 绿，纯净 HEAD 上也会偶发），值得单独收拾。
- 盘面周期条第一项是「分时」（当日分时线 + 百分比轴）：我们的折线类型 + 百分比价格轴已经覆盖
  这个能力，只差一个「一个按钮切过去」的快捷入口。

## [0.4.5] - 2026-09-24

> 跟版内核 0.30.10（类目淘汰不再扫整张表）。1M + 量柱 + 均线：66.7ms → **50.1ms/帧**。

### 变更

- `devDependencies` 跟到 `^0.30.10`；README / AGENTS 的推荐档同步（peer 下限仍是 `^0.30.1`）。

### 测量结论（写进 AGENTS，免得下一轮重走）

1M + 量柱 + 均线那一档剩下的时间：**脚本 1.55s / 3 秒 + canvas 光栅 1.45s / 3 秒**
（样式 0.000s、布局 0.001s；暂停推流整页只剩 0.05s/3 秒）。也就是说
**成本全在「数据更新触发的重绘」**，其中一半是光栅 —— 再往下要动引擎的重绘策略
（整幅重绘 vs 滚动 blit），不属于本包这一层。**远景密度这条线到此收口**。

## [0.4.4] - 2026-09-24

> 接 0.4.3：1M 根 + 量柱 + 均线 **233ms → 66.7ms/帧**（本版 + 内核 0.30.9 的 `xFrom` 合起来；
> 今晚这条线整体：≈3.5s → 2.2s → 750 → 400 → 233 → **66.7ms**）。

### 新增 / 变更

- **派生系列声明 `xFrom`**：`createOverlaySeries` / `createMacdPaneOption` /
  `createRsiPaneOption` / `buildVolumeSeries` 现在都给产物带
  `xFrom: <主系列 id>`（点数与主系列相同时才带）。引擎据此把这些表
  **从类目合并里摘出去** —— 百万点规模下合并是每帧最大的一笔（1M × N 次 `String()` + 哈希）。
  实测 `appendData` 287ms → **7.7ms**。
- 内核跟版 `^0.30.9`。

### 测试

- 本仓 +1（派生系列都带 xFrom）；内核 +3（声明生效 / 点数不符时忽略 / 被引用系列不存在时忽略）。
- `verify:full` = **273 单测 + 38 e2e** 全绿。

### 还剩什么

`#stat-frame` 66.7ms 里最大的一项是**未归名的 `(program)`**（canvas 落墨 / GC 之类），
流水线那侧（归一化 + 布局 + 组件同步 × 每帧 4 次）已经摊平。要再往下压，
先得把 `(program)` 拆开（下一步建议：给 1M 场景做一次带 `--track-allocations` 的采样，
看是落墨还是分配）。

## [0.4.3] - 2026-09-24

> 接 0.4.2：1M 根 + 量柱 + 均线 **750ms → 233ms/帧**（本版 + 内核 0.30.8 的类目域缓存合起来；
> 今晚这条线是 ≈3.5s → 2.2s → 750ms → 233ms）。

### 修复（性能 + 一条过期规避）

- **`seriesData()` 默认不再裁掉首尾 `null`**（要裁显式传 `{ trim: true }`）。
  那条规避来自「上游把 `y === null` 当成 0、折线拉出竖直假线」的旧行为 —— **上游早已修好**
  （`computeEffective` 把断点像素写 NaN、绘制按 NaN 抬笔；实测 `[null,5,6,null,8]` 的 pts
  正好两个断点、`pixelAt` 也是 null）。不裁带来两条实打实的好处：
  ① 「**中间的空洞**没法在应用侧规避」这条老限制不再成立；
  ② **类目表与 K 线逐项对齐** —— 裁掉预热期会让派生系列的类目表跟 K 线错开，
  类目轴只能走「多来源合并」那条慢路（1M × 5 张表 ≈175ms/次；1M 根窗口每帧两趟 ≈180ms）。
  不裁之后它与 K 线逐项相同，直接命中单表快路径。
- 内核跟版 `^0.30.8`：类目（合并）域的**指纹缓存**（同一批存储的两次归一化复用一次合并结果）。

### 测试

- `seriesData` 三条用例按新口径改（默认不裁 / 显式 trim / 整列 null + trim）；
  `createOverlay系列` 那条改成断言「预热期保留成 null 且与 K 线同 x」。
- `verify:full` = **272 单测 + 38 e2e** 全绿。

### 还剩什么

类目域的**增量并集**（内核 `plans/incremental-pipeline.md`）：滚动窗口只动两头，
按 delta 更新并集即可把「每帧两趟 1M 合并」降到 O(1) —— 那是 1M + 派生系列回到
60fps 档的最后一块。

## [0.4.2] - 2026-09-24

> 接着 0.4.1 把「远景密度」的另一半补齐，并**更正 0.4.1 与内核 0.30.6 的帧时间口径**（见那两处的 ⚠️）。
> 1M 根 + 量柱 + 均线：**≈2.2s/帧 → 0.75s/帧**（K 线单系列仍是 16.7ms/帧、CPU 1.4s/3 秒有余量）。

### 新增

- **派生系列在大系列 + 类目 x 时自动开 `virtual`**（`createOverlaySeries` / MACD / RSI）：
  走内核 0.30.7 的**惰性原始点** —— 不建「每点一个 `DataPoint`」、不建逐点像素缓存、
  绘制按像素列抽样。判定写死在一条窄路上：**点数 > 4096 且源数据的 x 是字符串（类目轴）**；
  小图与数值 x 的图**逐字节保持原样**（数值列的虚拟系列会把 `data` 从 option 里摘掉，
  那是「用户显式要求」的语义，不替应用决定）。

### 修复（性能）

- 内核跟版 `^0.30.7`：类目轴上的虚拟折线/面积/散点、虚拟折线不再物化像素缓存、
  类目表合并的「分组 + 顺手建查表口」、数值列支持 `{x, y}` 对象行。

### 测试

- 本仓 +1（压缩模式落墨量按像素列封顶、列内极值不丢）、内核 +6（类目轴虚拟折线 /
  对象行解析 / 虚拟折线不建像素 / 稠密柱子三条 / 合并查表口）。
- `verify:full` = **271 单测 + 38 e2e** 全绿。

### 还剩什么（实测过的下一步）

内核 `plans/incremental-pipeline.md` 的 **P4 同帧批合并** 与**类目域的增量并集** ——
1M 规模下每帧 4 次归一化 + 每帧重扫两张 1M 类目表是现在最大的两块。

## [0.4.1] - 2026-09-24

### 修复（性能：远景密度 —— 不再逐根画/算）

- **K 线压缩模式改成「每像素列抽样 8 根 + 预分配聚合缓冲」**。原来逐根扫可见窗口、
  每帧建一个 `Map<列号, {low,high,up}>`：一屏 40 万根时 **4.7ms/帧**（100 万根窗口实测
  占整帧 27%）。现在列内超过 8 根才抽样（≤8 根时 `stride = 1`，与逐根聚合逐像素一致），
  缓冲是复用的 typed array。

  口径不变：**价格轴量程仍走全量真极值**（`computePriceRange` / `ensureCandleRange`），
  抽样只影响「那一列高低线的端点」；颜色仍取该列**最后一根**的涨跌。

- **内核跟版 `^0.30.6`**（推荐档同步 ≥0.30.6）：上游这一版补齐了**柱子的密度策略**
  （每像素列一根聚合矩形、柱高 < 3px 不建渐变、稠密模式不物化每根像素），
  并给「多来源类目表逐项相同」加了精确快路径。两处合起来：

  ⚠️ **更正（2026-09-24 晚间）**：这里原来写「3516ms → 16.7ms/帧」是**测错了** ——
  那次 rAF 探针撞上了停摆的推流循环。绘制那半确实归零（`fill` 1688ms → 0、每根一个渐变 → 0），
  但 1M 规模下的**帧**由流水线主导（每帧 4 次归一化 + 每次合并两张不同的类目表 ≈38ms）。
  同口径（探针先确认推流仍在推进）的真实数字见 0.4.2 那一版。

### 变更（示例页的观测台）

- `examples/streaming-candles.html` 加两个查询参数开关：`?volume=1`（量柱）、`?ma=1`（均线）——
  远景下真正吃资源的往往是**派生系列**，不打开它们量不出密度策略省了多少；
- 页面 `push()` 现在**两条系列都推**（主 K 线 + 量柱）：真实应用本来就是这么做的，
  也只在这时上游那条「类目表逐项相同」的快路径才认得出来（实测只推主系列时两张表第一项就差 109 根）。

### 测试

- `tests/candlestick.test.ts` 覆盖压缩模式的抽样口径（尖峰仍在、颜色取该列最后一根）；
- 上游 `tests/components/series.test.ts` 新增三条覆盖柱子稠密模式（触发条件 / 每列一根聚合矩形
  且尖峰不丢 / 不物化像素缓存且命中仍准）。

`verify:full` = **271 单测 + 38 e2e** 全绿。

## [0.4.0] - 2026-09-24

> 这一版把上一轮的工具条改动与两处实时流性能修复一起发出去。
> 两处性能修复合起来：**10 万根窗口的整帧 JS 从 ~7ms 降到 ~1.5ms**，
> 30 万根 20fps → 60fps、60 万根 10fps → 60fps、100 万根仍是 60fps（实测见下）。

### 依赖

- **`devDependencies` 跟版 `@damoqiongqiu/ice-chart@^0.30.5`**，README 的「推荐内核」同步到
  **≥ 0.30.5**（`peerDependencies` 的下限仍是 `^0.30.1`：这只是性能改进，不抬门槛）。
  0.30.5 修的是**上游那一趟**：类目查表口一被视窗裁剪就退回自建索引表 ——
  滚动看盘（轴只显示窗口里那一段）每帧要为整张类目表重建一张 Map。
  上游尺子 `measure-pipeline.mjs` 新加的「环形 + 视窗」档位：10 万点每 tick **1.6ms → 0.3ms**。
  对本包的直接效果：`appendData` 每根 **2.8ms → 0.8ms**（10 万根窗口）。

### 修复（性能：大窗口实时流）

- **列存不再「每根重建整个窗口」**。`candleColumnsFor` 的复用判定带着
  `cached.series === series`，而 `series` 是归一化产物、**每次 `applyOption` 都是新对象** ——
  缓存永远判不中，于是每推一根就重扫整个窗口：10 万根 **13ms/次**，占满一帧的大半
  （30 万根时页面掉到 20fps、60 万根 10fps）。两处改法：

  - 复用判定只认**存储**（`series.raw` / 数据数组）自己的状态（容量 / 起点 / 长度）；
  - 「环没滑动、长度也没变」时用 O(1) 的 `refreshTailRow` 复查**最后一根** ——
    实时流里正在形成的那一根会原地改值，这一条保证不用为了正确性牺牲增量。

  实测（同一台机器、`examples/streaming-candles.html`，帧间隔中位数）：

  | | 修之前 | 修之后 |
  |---|---|---|
  | 本包列存维护（3 秒 / 10 万根窗口） | **2350ms**（180 次全量重建 × 10 万行） | **24.7ms**（180 次环滑动，0.13ms/次） |
  | 30 万根 | **20fps**（50ms/帧） | **60fps**（16.7ms/帧） |
  | 60 万根 | **10fps**（100ms/帧） | **60fps**（16.7ms/帧） |

  用例：`candle-streaming` 新增三条 —— 「增量维护 = 全量重建（滑动 + 追加 + 尾根改值之后
  逐根逐列一致）」「series 身份换了照样复用」「同一根原地改值只复查尾部」。

  ⚠️ 这条**推翻了 2026-09-23 的旧结论**（「增量路径比全量重建还贵，别再修缓存判中」）：
  那次 A/B 拿 `appendData` 的单次调用时间去比**整帧**时间，方向被带偏。新账与更正后的
  结论写进了 `AGENTS.md`「大窗口实时流：列存复用」。

- `examples/streaming-candles.html` 多一个 **`#stat-frame`（帧间隔中位数）**：大窗口下
  它是唯一能一眼看出「列存维护在不在这一帧里」的数（`?window=300000` 最直观）。

### 测试（刻度密度的带子改成 17~47px，实测口径）

- 「刻度密度」那条 e2e 原来卡「一档 > 18px」，但**目标 27.5px 的 1/2/5 梯子最坏就有
  √2 的差**（19.4px），再叠上引擎对数据域的取整，实际能落到 **17.70px**（实测命中过两次，
  与今天的两处性能改动无关：改动前那次也是同一个值）。门禁与文档的口径一起改成
  **17~47px**，并把「为什么下沿比理想的 19.4 还低」写进注释与 AGENTS。
  真正坏掉的密度（退回固定 5 档 = 57~71px，或挤到 10px 以下）照样逃不掉这条断言。

### 变更

- **工具条从示例页搬进库里，并补上「占带」**：`createChartToolbar` 现在就是终端页那条工具条
  的本体（周期 / 类型 / 指标 / 画线 / 显示），页面只剩业务回调 —— 切周期**重订阅 K 线流**、
  参数改动重算指标、画线动作动 `drawing`。配套三件：

  | 能力 | 入口 | 为什么 |
  |---|---|---|
  | 占带 | `createPaneStack({ toolbar })` / `stack.setToolbar(slot)` | 工具条是图表的一条带：pane 高度从容器高度里扣掉它。悬浮会盖住最上面那几根 K 线 |
  | 动态文字 | 自定义项的 `label` 可以是 `(ctx) => string` | 周期按钮上的 `5m` 这类「跟着状态走」的字；按钮 `title` 按签名更新（换语言跟着换） |
  | 面板自收 | `ctx.closeMenu()` | 面板内容归应用，「点完要不要关」应用说了算（指标多选要连着勾几个） |

  主题色走 `--ice-toolbar-*` 变量（与盘口同一套姿势）；换肤 / 换语言**不重建 DOM**，
  `update()` 按签名去重（每帧刷新也只在真变了时才写 DOM）。

- **示例页删掉自绘那条工具条**：`.chart-bar` 只留页签与右侧读数，工具条本体由库渲染并
  **占带**在 `#panes` 顶部；五张下拉改成库的**自定义面板**（面板里的行与内置项共用一条命令
  路径：`setIntervalKey` / `setChartType` / `setIndicator` / `setDrawingTool` / `setDisplay`）。
  左侧画线图标条与工具条菜单现在是同一个 `setDrawingTool()`（Esc 退出也走它）。

  三种定制**不另开示例页**（本仓只有一个示例页），改用查询参数：
  `?toolbar=simple`（第 1 层只减项）/ `custom`（第 2 层加一个「预警」自定义项）/
  `replace`（第 3 层整条替换，位置仍由占带给）/ `none`（完全不要）。

### 修复

- **工具条面板里勾一个指标，下拉就关了**（面板内的点击冒泡到 document 的「点空白处收起」）——
  设计稿要求多选时保持展开，现在面板根上的点击被拦住，并有用例钉住。
- **换语言后按钮的悬停提示还是旧语言**（`title` 只在建按钮时写过一次）—— 改成按签名更新。

### 测试

- 工具条单测 9 → 16：动态 `label` + `title`、`ctx.closeMenu`、面板内点击不冒泡、Esc 收起、
  `setOptions({ items })` 时开着的那张面板按同一个 id 重新挂上、主题变量换肤不重建 DOM。
- 占带：`panes` 单测 +2（带占容器顶部、pane 高度扣掉它、`setToolbar` 运行中换 / 拆带）。
- e2e：`toolbar.spec.ts` 重写成「库组件在终端页上的行为」（切周期 / 指标 / 画线 / 占带 /
  三层定制 / 换语言换肤不重建 DOM，6 条），`terminal-pan.spec.ts` 里 15 处旧选择器换到新 DOM。

  全绿：`verify:full` = **267 单测 + 38 e2e**。

### 文档

- `AGENTS.md`：顶部工具条一节重写成「库组件（三层定制）+ 占带」，记下四条踩过的坑
  （占带后要重算刻度密度、每帧只 `update()` 不重填面板、`label` 可以是函数、面板自收）。
- `plans/chart-toolbar.md`：状态改为**已落地**；§6.5 的「仍然没做」改成做完清单与落地时的
  修正，§7 三个待定项定案。

### 新增

- **工具条第 2 层补上「自定义面板」**（`{ id, label, menu: (ctx) => HTMLElement }`）：容器、定位、
  主题、点外部关闭都由库负责，**面板内容归应用**，且**每次打开时重建** —— 参数输入框、
  语言/主题这类"要放控件、不是简单开关"的项因此也能用库的触发器。

  这条是**删掉终端页自绘工具条的前置**：盘点下来库当时表达不了页面已有的四件事
  （周期收藏 + 五个菜单 ✅；**指标参数输入框 / 语言·主题·配色方案 / 画线的删除·清空** ❌），
  直接删会丢功能 —— 这正是设计稿里"并存对照一轮再删"要挡住的东西。补了 `menu` 之后
  三类都能表达；剩下的迁移（把页面判断搬进宿主回调、再删自绘）见 `plans/chart-toolbar.md` §6.5。

  验证：工具条用例 8 → 9 条（新增"自定义面板：每次打开重建、再点收起"）；
  `verify:full` 257 单测 + 35 e2e 全绿。

### 测试

- **工具条的行为回归进 e2e**（新开 `e2e/toolbar.spec.ts`，3 条；e2e 总数 32 → 35）。

  三条量的都是**页面状态真的变了**（`window.__page` 上的字段），不是"按钮亮没亮" ——
  工具条如果只是自己变了样、没把命令送到图上，这三条必须红：

  | 用例 | 断言 |
  |---|---|
  | 切周期 | `intervalKey` 变 1H；x 轴类目**真的换了**（不是只改文字）；库那条与自绘那条的文字都对上 |
  | 指标开关 | `indicators.ma` 变 false；图上**叠加数减少**；主图图例行条数也跟着减少 |
  | 画线工具 | `drawing.mode()` 变 `trend`；页面那套工具条上同一个工具进入激活态 |

  顺带记两条写测试时踩的：① 页面那套工具条的激活类名是 `active` 而不是 `on`（断言要按对方的
  口径写，别按自己的习惯）；② 新 spec 独立成文件，不往 `terminal-pan.spec.ts` 里堆 ——
  那份文件已经 1400 行，主题也不同（它管平移与光标）。

### 新增

- **工具条并存对照**（`?toolbar=lib`）：把库里的 `createChartToolbar` 挂到自绘那条下面，
  默认页面**一行不动**（不带参数时行为与之前完全一致）。

  这一步的目的不是"上线新工具条"，而是**验证库的 API 够不够表达页面已有的命令**。
  所以宿主回调**不复制任何业务逻辑**：读状态从页面读（`intervalKey` / `indicators` /
  `drawing.mode()` / `magnet`…），写意图就点一下页面已有的控件（`[data-interval]` /
  `[data-ind]` / `[data-tool]` / `[data-display]` / `[data-type]`），让它们照旧走那条
  委托处理器 —— **等价性因此是结构性成立的（同一条代码路径），不是"看着一样"**。

  实测（`?toolbar=lib`）：库那条渲染出 5 项、周期文字 `5m`（从页面状态读来）；
  点它的「周期 → 1H」后**页面自绘那条的标签也变成 1H** —— 意图确实走的是页面的命令路径。
  无 pageerror；`verify:full` 257 单测 + 32 e2e 全绿（默认页面未受影响）。

  ⚠️ 接线时踩到一个本仓踩过好几次的坑：我最初把「显示」项的 id 写成 `log` / `percent`，
  而页面真实的是 `magnet` / `volumeMa` / `sessionLines` —— **点了会静默无效**。
  已改成与 `data-display` 取值一一对应，并在注释里写明这条纪律。

  仍未做：删掉自绘那条（设计稿要求对照一轮之后再删）、三种定制的示例页、
  3 条 e2e（周期 / 指标 / 画线）、以及由图表给出槽位的「占带」集成。

### 新增

- **图表工具条**（`createChartToolbar`）：周期 / 图表类型 / 指标 / 画线 / 显示。

  用户 2026-09-23 定了两件事：**工具条是图表的一部分**（不是宿主页的），**但要允许使用方定制**。
  设计稿见 `plans/chart-toolbar.md`，这一版落地的是**三层定制**的骨架：

  | 层 | 入口 | 给谁用 |
  |---|---|---|
  | 1 · 声明式 | `items: ['intervals', 'display']` —— 数组顺序即显示顺序，不写就不显示 | 只想少放几项 |
  | 2 · 自定义项 | 同一个数组里混 `{ id, label, icon, onClick(ctx), active(ctx) }` | 想加自己的按钮 |
  | 3 · 整条替换 | `render(ctx) => { element, update }`，或 `show:false` 自绘 | 想整条自己画 |

  `ctx` 是承诺给使用方的正规入口（`chart` / `stack` / `messages` / `theme` / `refresh`），
  自定义项因此**自动跟着主题与语言走**，不必自己写色值和文案。

  **铁律**：工具条不自己存图状态 —— 周期、类型、指标显隐的真相永远是图表 option，
  内置项只做「发意图（`onIntervalChange` / `onToggleIndicator` / …）+ 读状态」。
  所以外部改了 option，下一次 `update()` 会自己跟上，而且**不重建结构**（重建会让使用方手里
  的节点引用失效）—— 这两条都有用例钉住。

  一致性照抄本仓已跑通的四套：`orderBook` 的「样式注入一次 + CSS 变量」、`messages` 目录
  （新扩 `toolbar` 段，zh/en 各一套）、「结构一次 + 签名去重」、「组件只管呈现、交互回调给应用」。
  `messages.ts` 文件头原来写着「工具栏是应用的事」—— 那条理由已随这次的定位决定改掉。

  验证：8 条用例（默认顺序 / 只减项 / 自定义项拿 ctx / 外部状态跟上且不重建 / 周期面板
  / 指标面板取反 / 整条替换 / `show:false`）；`verify:full` 257 单测 + 32 e2e 全绿。

### 新增

- **逐笔成交的大单强调**（币安那栏 `Trades` 的观感）。方向着色本来就有（价格列按买卖方向）；
  这次补的是**量的大单强调**：窗口内量 ≥ 中位数的两倍时，该行加粗 + 量列淡底（价格仍保持方向色）。

  用**相对口径**而不是写死绝对值 —— 不同品种的量级差几个数量级（SYN 与 BTC），
  写死阈值必然在另一头失效。

  顺带修了演示数据：原来成交量是**均匀分布**（0.002~0.6），于是"中位数 × 2"几乎永远够不到，
  大单强调**一次都不会触发**（实测 14 行 0 条）。改成**重尾**（多数小单 + 约每 8 笔一笔大单）——
  既更接近真实成交流，也让这个功能真的看得见（改完实测 14 行 2 条）。两个成交产生点共用
  `TerminalPage.tradeSize()`，不重复写分布。

### 新增

- **盘口：三态视图 + 聚合精度**（对齐币安合约页盘口那三件里的后两件；「合计」列本来就有）。

  都按本组件的既有约定做：**结构只建一次**（切视图只切 display）、**变更按签名去重**、
  **纯逻辑抽成可单测的函数**、**交互外壳归应用**（组件只给 API，面板上的按钮由页面画）。

  - `setView('both' | 'bids' | 'asks')` + `view()`：仅买 / 仅卖只切两侧容器的显隐，不重建 DOM；
  - `setPriceStep(step)` + `priceStep()`：聚合在组件内做，应用**照样推原始档位** ——
    切精度不需要行情源配合，也不存在「聚合后的数据被当成原始数据再聚合一次」的问题；
  - `aggregateLevels(levels, step, side)`：纯函数（导出可单测）——买单向下取整、卖单向上取整
    （都不穿过自己的价格），同格量相加，输出顺序仍是「最优价在前」；
  - 没给 `priceFormat` 时，默认格式**跟着步长走**（步长 1 不再显示 `742.00` 这种冗余小数）。

  终端示例页接了面板头的小工具（双向 / 仅买 / 仅卖 + 精度下拉），并让页面的价格格式
  在粗步长下退到 0 位小数。验证：19 条盘口用例（15 旧 + 4 新）+ `verify:full`
  245 单测 ×（本次新增 4 条）+ 32 e2e 全绿。

### 新增

- **主图叠加的图例行**（对齐币安合约页的 `MA(7) 731.98  MA(25) …` 那一行）：终端示例页在主图
  OHLC 抬头下面多了一行「色块 + 名称 + 当前值」，点一下切换该条线的显隐（走 `chart.toggleSeries`）。

  两个实现要点：① 值**不重算** —— 直接读图表 option 里那几条线（与画出来的是同一份 `data`），
  取 `reading.index` 那一项，下标对不上时退到最后一个有效值（所以光标停在哪根就报哪根的值）；
  ② 显隐状态读 `chart.norm.series[].hidden`（归一化后的真相），页面不另存一份。
  验证：页面上 2 条 MA 正常渲染、点击第一条后 `k__ma7` 变暗且另一条不受影响、无 pageerror；
  `verify:full` 245 单测 + 32 e2e 全绿。

## 0.3.1 - 2026-09-22

### 修复

- **环形（列存）形态下蜡烛静默不画**：本包自己的列存原来照 `option.data` 建，
  而环形形态下原始数据归存储所有、`data` 已被摘掉 —— 于是列是空的（实测 `validCount === 0`），
  蜡烛一根都不画；画布上还有坐标轴，示例页冒烟**照样绿**（只看"有没有墨"）。
  现在取数一律走公开访问器（`series.pointAt(i).raw`），见下一条。
- 抬头读数里「最后一根有效 K」的判定同样不再看 `option.data`（同一个坑）。

### 变更

- **列存按系列增量维护**（`candleColumnsFor`）：缓存按存储对象做键，
  环滑动按 `raw.start` 平移几格（`copyWithin` + 只解析新进来的），尾部追加只解析新增的。
  类目索引表存**相对偏移**，滑动不必重写整张 Map。于是「追加一根」是 O(1)，
  而不是每 tick 重扫整个窗口；1 万根窗口的数据路径 **4.3ms → 1.3ms**（其中图表流水线 ~1.1ms，
  两条路都要付；存储部分是 0.13ms）。
  注意：增量之后极值可能陈旧（滑动会淘汰极值那根），要精确极值先调 `ensureCandleRange()`。
- **派生的成交量系列也开列存**（惰性原始点）：不建「每根一个 `DataPoint`」，
  1 万根省 ~0.6MB、100 万根省 ~60MB；量柱渲染与量程不变（实测终端页量柱像素正常）。

## 0.3.0 - 2026-09-22

> 兑现上一版留下的那半句：**大窗口 K 线的实时追加也走环形缓冲**。
> 同时把 K 线默认切到上游列存（不建每根一个 `DataPoint`），并补了一个 A/B 示例页。

### 新增

- **大窗口 K 线流：环形缓冲 + A/B 实测页**（`examples/streaming-candles.html`）。
  窗口 1 万根，页内可以直接切换「环形追加（`appendData` + `maxPoints`）」与
  「全量 setOption」两条路，并显示数据路径 / 视窗推进两个数。
- `TradingChartExtras.priceRange`：**显式价格轴量程**。窗口式数据源（环形 / 分块）下
  `series.data` 会被摘掉，库没法再扫原始数组算影线极值 —— 量程由应用给；
  运行中调整走公开的 `setDomain('y', [min, max])`。

### 变更

- **K 线默认开上游列存**（`toTradingOption` 补 `virtual: true`，用户显式 `false` 时不覆盖）：
  走「惰性原始点」—— 不建每根一个 `DataPoint`，原始数据仍按引用保留
  （提示框 `params.data`、本包字段解析照旧），像素缓存照旧。
  实测 10 万根：**堆 24.8MB → 18.9MB**。
- 抬头读数（`readout.ts`）改走 `pointCount` / `pointAt(i)` / 列存 `valid`，
  不再直读 `series.points`（列存下它是空的）。

### 实测（10 万根窗口，真机 Chromium；配套 ice-chart 0.30.1 的三处通用修复）

| 口径 | 环形追加 | 全量 setOption |
|---|---|---|
| 数据路径（追加 + 域） | **0.13ms/tick** | ~1.4ms/tick（含物化 1 万个点） |
| 端到端每 tick（含流水线） | **1.7ms** | 同量级 |
| 堆 | **5.9MB** | 9.1MB |

地板是「数据一变就重跑归一化 + 布局」这条流水线（~1.6ms/次），与数据怎么存无关 ——
要再往下压得让上游支持增量归一化 / 布局（另立一项，不算这次的欠账）。

### 变更

- **K 线默认开上游的列存（ice-chart 0.30 的 `virtual`）**：`toTradingOption` 现在会给
  candle 系列补 `virtual: true`（用户显式写 `virtual: false` 时不覆盖）。它走的是上游新增的
  **惰性原始点**存储：**不再建「每根一个 `DataPoint`」的数组**，原始数据仍按引用保留
  （提示框 `params.data`、本包自己的字段解析都照旧），像素缓存照旧。
  实测 10 万根：**堆 24.8MB → 18.9MB**（省下的就是 DataPoint 那一份，约 60B/根），
  命中与重绘不变（p50 16.5ms / 0.00ms）。
  两条纪律：读点一律走 `pointCount` / `pointAt(i)` / `xValueAt(i)`（列存下 `points` 是空的，
  抬头读数已经改过来）；`renderAs: 'line'/'area'` 不套用这个默认（那会变成内置数值列系列，
  类目轴不吃）。

## 0.2.0 - 2026-09-22

> 两件事：**K 线列存**（10 万根 K 线命中 223ms → 0.00ms、视窗变化 254ms → 16.7ms）
> 与**跟版 ice-chart 0.29**（peer 下限从 ^0.28 提到 ^0.29，因为下游依赖 0.29.1 的
> 类目轴修复：10 万类目时坐标轴一次渲染 3716ms → 0ms）。
> 契约与纪律见 AGENTS 的「K 线列存」一节。

### 新增

- **K 线列存：四个价解析一次，渲染 / 命中 / 量程共用（10 万根 K 线的账）**。
  新增 `src/series/candleColumns.ts`：`open/close/low/high` 四条 `Float64Array` + `valid`
  （读不出的根不画，不补值）+ 类目索引表 + 影线极值；缓存键是「数据数组 + 字段名签名 + 长度」，
  所以换数组 / 追加会自动重建（等长原地改值要调 `invalidateCandleColumns`）。
  改动点：
  - 渲染与命中都**只在可见窗口内**工作（`visibleRange()`：类目轴 domain 的首末类目 → 下标，O(1)）；
  - 命中不再「扫全量 + 每根建一个 Rect」，也不再每帧每根重新 `readOhlc(raw)`；
  - 价格轴量程与渲染**共用同一份列**（同一趟扫描，不再各解析一遍）；
  - 一屏超过「每根 0.25 像素」时进**压缩模式**：每像素列一根高低线（真实极值，颜色取该列最后一根）；
  - 公开 `candleRectAt(i)`（单根几何，给外壳读数 / 对齐断言用）。
  实测 10 万根（同一台机器、同一把尺子、同一份数据）：

  | 口径 | 改前 | 改后 |
  |---|---|---|
  | 命中 p50 / p95 | **223.4ms / 446.8ms** | **0.00ms / 0.10ms** |
  | 视窗变化 + 重绘 p50 | **253.7ms** | **16.7ms** |
  | 首帧（K 线组件部分） | 3722ms | **15ms** |
  | 堆 | 24MB | 25MB（多的 4MB 就是那几条列） |

  ✅ **上游瓶颈已修（ice-chart 0.29.1，本仓 peer 下限因此是 `^0.29.0`）**：首帧剩下的 ~3.7s
  在 `ice-chart` 的 x 轴上 —— `Axis.tickEntries()` 对**每个类目**都调 `scale.map()` +
  `formatTick()`，而类目轴的 `map` 内部是线性查类目。0.29.1 改成「抽稀掉的刻度不进表 +
  `BandScale` 类目查表缓存」：**axisX 3716ms → 0ms、首帧 3737ms → 17ms**（10 万根实测）。
- **实时行情接入层（WebSocket）**：行情是「一条会断的长连接 + 好几路 topic」，这一层把重连、
  订阅记账、按帧合并、快照对账一次做完，应用只给协议与画法。三个文件各管一件事：
  - **`createRealtimeClient(options)`**（`src/realtime/client.ts`）：一条连接的生命周期 ——
    指数退避 + 抖动重连（`minDelayMs` / `maxDelayMs` / `factor` / `jitter` / `maxAttempts`）、
    心跳 + **静默看门狗**（`heartbeat.timeoutMs` 默认 `intervalMs × 2.5`，TCP 半开靠它救）、
    断线期间**排队**（`queueLimit`，满了丢最旧）、`online` 立刻重连 / `offline` 不空转、
    状态与事件（`state` / `open` / `message` / `error` / `close`）、传输可注入（`createSocket`）。
  - **topic store**（`src/realtime/topics.ts`）：`createCandleStream`（同一根反复推 = 就地改、
    换 x = 接新的、更旧的丢弃、`load()` 按 x 去重合并）、`createDepthStore`（快照 + 增量、
    `prevSeq` / 连续 seq 对账、**跳号报 `resync`**、每侧按档数封顶）、`createPositionStore`
    （`symbol + 方向` upsert、`size <= 0` 摘掉）。
  - **`createRealtimeHub(options)`**（`src/realtime/hub.ts`）：**订阅记账**（连上就自动重放全部订阅）、
    多 topic 报文分流（不是订阅过的 key 直接丢）、**按帧合并**通知（`flush: 'frame'` 或毫秒数；
    同一条 key 一帧内只报最后一次 —— 通知的是「状态」不是「增量」）、
    内置 `createCandleTopic` / `createDepthTopic` / `createPositionTopic` 三个工厂，
    也支持应用自己写 `{ name, keyOf, subscribe, decode, apply }`；
    新增 `keyOf(topic, params)` 让应用不必自己拼 store 的 key，订阅未注册的 topic 名会报错。
  - **示例页**：页面自己扮一个 WebSocket 形状的**网关**（`createMarketSocket()`），四种 topic 全接
    （K 线 / 深度 / 仓位 / 成交，最后一条是页面自己写的自定义 topic），盘口改走「快照 + 增量 + 删除」，
    持仓表与账户面板改读 store；脚注最右一格是链路状态（`● 行情 已连接`），**点一下模拟断线**
    可以看客户端自己退避重连并重放订阅。
  回归网：`tests/realtime-client.test.ts`（8 条）、`tests/realtime-topics.test.ts`（8 条）、
  `tests/realtime-hub.test.ts`（6 条）+ e2e 四条（重连重放 / 按帧合并 60 推只叫醒一次 /
  深度跳号重取快照 / 四条流各回各家）。

- **i18n 接入点**（外部使用方确认「能不能方便地接进去」暴露出的缺口）：
  - **文案目录** `TerminalMessages`（`src/messages.ts`）：库自己渲染的每一句话都在这里 ——
    提示框四价、盘口表头三列、指标序列名（MA/EMA/BOLL/MACD/DIF/DEA/RSI）。预设
    `ZH_TERMINAL_MESSAGES` / `EN_TERMINAL_MESSAGES`，`resolveTerminalMessages('en' | 片段)`
    **按分组深合并**；入口是 `createTradingChart(…, { messages })`、
    `createOrderBook({ messages })`、`createOverlaySeries / createMacdPaneOption / createRsiPaneOption(…, { messages })`。
  - **数字格式化**：`TerminalNumberFormat`（`createTradingChart(…, { numberFormat })` 同时管价格轴刻度与
    提示框），成交量另有 `volumeFormat`；新增 `createIntlNumberFormat(locale)`
    （`42 300.5` → `de-DE` 的 `42.300,50`），环境没有 `Intl` 时退回默认格式。默认仍是千分位 + 固定小数位。
  - **盘口**：`createOrderBook({ messages })` 与新增 **`setMessages(messages, labels?)`**（换语言只改表头文字、
    不重建结构；显式 `labels` 仍优先，用于「目录 + 单位」这种组合）。
  - **示例页**：新增「显示 → 语言：中文 / English」。页面自己的文案走 `PAGE_MESSAGES` 目录 +
    `data-i18n` / `data-i18n-title` 属性，JS 里动态拼的走 `t(key, params)`（`applyI18n()` 一次刷）；
    同时把库的 `messages` 喂给图表 / 盘口 / 指标构造，于是**库渲染的字与页面渲染的字一起换**。
    演示页没做 i18n 的是下拉选项文字与 `setHint()` 的动态提示（应用自己的业务文案，接法相同）。
  回归网：`tests/messages.test.ts`（目录 / 深合并 / locale 数字格式 / 提示框 / 价格轴 / 盘口表头）、
  e2e「i18n」（库文案 + 页面文案一起换、可换回）。


- **终端主题（一套 token 驱动三处外观）**：新增 `TerminalTheme` 与
  `DARK_TERMINAL_THEME` / `LIGHT_TERMINAL_THEME` / `resolveTerminalTheme()` /
  `terminalThemeToChartTheme()` / `applyTerminalTheme()`（`src/theme.ts`）。
  - **图表**：`terminalThemeToChartTheme()` → `createPaneStack({ theme })` → ice-chart 的
    `ChartTheme` → **ice-chart 的主题桥**推到 **ice-render 的引擎主题**（应用不需要自己调
    引擎的 `setTheme`，画布底色 / 交互外壳 / 字体一起走）；
  - **盘口**：`createOrderBook({ theme })` / `book.setTheme(theme)` —— 面板、文字、悬停底
    写成组件根节点上的 `--ice-book-*` 变量，涨跌色取自 token；
  - **页面外壳**：`applyTerminalTheme(theme)` 把 token 写成一组 CSS 变量
    （`TERMINAL_THEME_VARS` 是变量名表），页面样式表只写 `var(--xxx)`。
  - `createPaneStack` 新增 **`setTheme()`**：主题是在建栈那一刻解析的，换肤必须显式重设
    （改 `option.theme` 不生效；重建整摞 pane 会丢缩放窗口与画线）。
  - 示例页「显示」面板里加了**深色 / 浅色盘面**切换，演示这三处一起换。
  回归网：`tests/theme.test.ts`、`tests/panes.test.ts` 的 `setTheme`、`tests/orderBook.test.ts`
  的主题那条、e2e「盘面主题」。


- **盘面观感与布局对齐主流合约交易所的盘面**（用户要求「在外观和布局方面做一次深入同步」）：
  - **布局**：顶部「行情跑马灯 + 交易对抬头（标记价 / 指数价 / 资金费率与倒计时 / 24h 高·低·量·额）」；
    三栏「图表 ·（订单簿 + 最新成交）·（下单 + 账户）」；底部「持仓 / 当前委托 / 画线记录」
    改成**选项卡**（选中项一条品牌黄），并且**横跨图表 + 盘口两栏**，右侧下单栏同高。
  - **配色**：一套深色盘面变量（底 `#0b0e11`、面板 `#181a20`、边框 `#2b3139`、弱化 `#848e9c`、
    强调 `#f0b90b`、涨 `#0ecb81`、跌 `#f6465d`），图表主题吃同一套；**默认涨绿跌红**；
    报价千分位 + 两位小数；均线用黄 / 紫 / 灰。
  - **盘口**（`src/orderBook.ts`）：新增表头（价格 / 数量 / 合计）与**合计列**（从最优价往外累加）；
    新增 `labels` 选项；「最新成交」列表（价格 / 数量 / 时间，最近 14 笔）。
  - **下单面板**：全仓 / 逐仓 / 杠杆胶囊、限价 / 市价选项卡、委托价格带「最优价」、
    **按可用保证金百分比的菱形滑杆**（0/25/50/75/100，可拖可点）、杠杆滑杆、止盈止损 / 只减仓、
    买入做多 / 卖出做空；**账户面板**（保证金比率 / 维持保证金 / 保证金余额 + 划转 / 买币 / 兑换）。
  - 回归网：`tests/orderBook.test.ts` 的两条（两侧颜色、列名与合计列）+ e2e 全量。
- `createOverlaySeries` 新增 `palette`（均线配色可由调用方给，示例页用合约盘面的黄/紫/灰）。

### 变更

- **报价格式化加了千分位**：`formatPrice(value, precision)` 现在返回 `82,532.40` 这种写法
  （固定小数位 + 千分位）。刻度标签的补位预算要按最长标签给（示例页 `axisLabelChars` 9 → 10）。
  不传 `precision` 时仍是老口径（最多 6 位、去尾随 0、无千分位）。
- **盘口两侧的颜色口径改为「卖盘 = 跌色、买盘 = 涨色」**（原来反着取）：合约盘面上卖盘偏红、
  买盘偏绿；换涨跌配色时两边跟着翻。默认色也更新为 `#0ecb81` / `#f6465d`。


- **一把梭哈的五件套**（继续往主流看盘软件对齐）：
  1. **图表类型**（蜡烛 / 空心蜡烛 / 折线 / 面积）：新增 `TradingSeriesOption.renderAs` ——
     渲染类型与交易语义分开，切类型不丢影线量程 / 成交量 / 抬头（`isCandle()` 认 `renderAs`，
     只有输出系列换成 `line` / `area`）。
  2. **价格轴右键菜单**（右侧标尺上右键）：自动量程 / 线性 / 对数 / 百分比。百分比以
     **可见窗口第一根**的收盘为基准、只改标签口径（刻度位置仍是价格口径，这是引擎能力的边界）。
  3. **指标参数可改**：「指标」面板里直接改 MACD 快/慢/信号、RSI 周期、MA / EMA 两条、BOLL 周期，
     副图、图例、抬头立刻跟着走（`change` 事件，不是每敲一个字符就重建）。
  4. **左侧画线图标条**：画线工具竖排在图表左边缘（趋势线 / 水平线 / 垂直线 / 区间矩形 +
     删除选中 / 清空），选中态高亮、`title` / `aria-label` 齐全、Esc 退出；顶部「画线」下拉保留。
  5. **十字光标磁吸 + 均量线 + 会话分隔线**：磁吸把横线与价签吸到这一根最近的开高低收
     （横线的 y 也按吸附价反算）；量图上加 MA5 / MA10（首尾读不出量的点裁掉，避免折线把
     null 当 0 画假线）；每天第一根上一条极淡的会话分隔线（画在外壳覆盖层里，关掉时清干净 DOM）。
  回归网：`tests/option.test.ts` 的 `renderAs` 两条 + e2e 五条（图表类型 / 右键菜单 /
  指标参数 / 图标条 / 三个开关）。

- **顶部工具条改成图标按钮**（用户反馈「小工具条都是用的图标」）：周期 / 指标 / 画线 / 显示
  四个触发按钮换成内联 SVG 图标（时钟 / 柱状 / 铅笔 / 滑杆，`stroke` 走 `currentColor`），
  保留悬停提示（`title` + `aria-label`）；**图标说不出「开着没」**，所以指标开着、画线工具武装着
  （或已经画过东西）、显示改了默认值时按钮右上角点一个 accent 小圆点；**周期那一个保留文字**
  （图标 + 当前周期 `5m`）——周期本身是文字信息。收藏周期那一排、四组面板的行为（多选保持展开、
  点空白 / Esc 收起、事件委托）都没动。回归网：e2e「顶部工具条是图标按钮」。

- **键盘视图控制**（主流看盘软件的口径）：`←` / `→` 平移时间轴（一屏的 10%）、
  `↑` / `↓` 缩放价格轴、`+` / `-`（`=` / `_` 同义）缩放时间轴、`Home` 回到最新；
  表单里与带修饰键时不抢键。落地是两个新的公开导出
  `panTimeAxis(chart, { bars? })` / `zoomTimeAxis(chart, { factor, anchorX? })`
  （`src/axisView.ts`）：都和鼠标手势共用同一套引擎夹取（`minBarSpacing` / `minSpan`），
  照常抛 `pan:change` / `zoom:change`，页面的「跟盘 → 手动」状态机、量程重算、渲染窗口收放
  一行都不用重写；平移走 `source: 'pan'`（只要求与数据交叠 1/4 个窗口，不会把平移夹成缩放）。
  引擎自带的那套键盘（←/→ 挪活动点、↑/↓ 换系列）在示例里关掉（`interaction.keyboard: false`）——
  它会把准星挪到数据点上，和「准星跟指针」冲突。回归网：`tests/axisView.test.ts` 四条 +
  e2e「键盘」那条。
- **每块 pane 左上角一行图例 + 主图水印**：主图是「交易对 · 周期 + 开高低收量 + 涨跌」，
  成交量是「Vol + 当前量」，副图是「MACD 12 26 9 + DIF/DEA/柱值」（副图两条线用它们自己的颜色，
  柱值与涨跌同步上色）；主图正中一枚大号淡水印。文字在 `renderReadout()` 里按签名增量写、
  位置在 `syncChromeBox()` 末尾按各 pane 几何贴。副图的指标值按「数据长度 + 周期 + 副图类型」
  缓存，指针移动不会每次重算 O(n) 的 EMA。
- **修复：抬头 / 图例在没有悬停时是空的**。`createOhlcReadout()` 的兜底取的是
  `points.length - 1`，而视窗停在最新一根时渲染窗口尾巴上挂着几百个「未来空位」
  （只有类目、没有 OHLC）—— 兜底正好落在空位上，`read()` 返回 null。现在兜底会往前找到
  **最后一根读得出 OHLC 的**（按点数缓存，数据刷新不重扫）。回归网：
  `tests/readout.test.ts` 的「尾巴上挂着未来空位时，兜底读最后一根真实 K」。
- **背景改成方格（纵向网格线）**（用户反馈「背景似乎是一些方格，而我们用的平行线」）：
  引擎默认只画横向网格线（`grid.x: false`），而直接打开 `grid.x` 会得到**每个类目一条竖线**
  —— 类目轴的 `scale.ticks()` 无视参数、返回整个 domain，视窗里 120 根就是 120 条线
  （实测截图：一片栅栏）。所以先在上游补了通用能力（见 `ice-chart` CHANGELOG 的同名条目）：
  ① 垂直网格线跟 **x 轴标签抽稀同一批位置**；② `xAxis.show: false` 的图**也出这张抽稀表**
  （只是不占排版空间、Axis 不画）—— 多 pane 里上面几块常藏掉 x 轴，网格却要和下面那块对齐。
  本仓示例页三块 pane 开 `grid: { x: true }`，于是竖线数量 = 时间标签数量、三块 pane 的竖线
  落在同一批 x 上，和横向刻度交叉成方格。回归网：上游 `tests/chart/grid-x.test.ts`；
  本仓 e2e「背景是方格：垂直网格线跟时间标签同一批位置，三块 pane 对齐」（在未来空位里
  扫像素数竖线，并逐个比三块 pane 的竖线 x）。
- **报价精度（两位小数）**（用户反馈「我希望你带上小数，两位小数」）：新增
  `TradingChartExtras.pricePrecision` —— 给了就按固定位数格式化**价格轴刻度**与**提示框里的四个价**
  （`41800.00`，不再去尾随 0：价格轴要的是一列对齐的报价）；不给则保持引擎原来的自适应写法。
  `formatPrice(value, precision?)` 与 `DEFAULT_PRICE_PRECISION = 2` 一并导出。示例页传 2，
  页面自己画的价签 / 准星价签 / 抬头 OHLC 全部同口径（e2e 逐处断言两位小数）。
  两个连带项：
  - pane 栈里 **`toTradingOption` 必须排在 `alignAxes` 之前** —— 定宽 formatter 是包在外层的，
    顺序反了会让 `pricePrecision` 看到「已经有 formatter」而让路，小数永远加不上；
  - 刻度标签变长，**补位预算 `axisLabelChars` 要跟着加**（`41800.00` 是 8 字符、六位数价格 9），
    示例页 8 → 9，三块 pane 的绘图区仍然等宽（e2e 盯着）。
- **数值轴刻度密度按像素给**（用户反馈「K 线右边标尺上的数字那么稀疏」）：引擎的默认档数是
  固定 5 档，287px 高的价格轴上一档 57~71px。现在 pane 栈给**没写 `tickCount`** 的 y 轴注入
  按密度反推的档数（口径照主流看盘软件：一档留出 `字号 × 2.5` 的高度），示例页实测
  价格轴 8~13 档、一档 19~47px，成交量 / 副图各自按自己的轴长给 3~4 档。三件事决定了实现：
  - **不能直接传「想要几档」**：引擎把 `跨度 / 档数` 严格向上取到 1/2/5×10^k，而且**取两次**
    （先取整数据域、再取整刻度），跨 10^k 时一档会直接稀一半（实测跨度 957 / 轴 287：
    档数 11 → 域取整到 1100 → 再取整成 200）。所以 `axisTickCount()` 把整条链路模拟一遍，
    再反查「落点离目标最近」的档数。
  - **按「显示中」的窗口算**：手动量程之后，视图窗口和 option 里的 `min`/`max` 不是一个东西 ——
    拿后者算会得到「窗口已缩到 275 宽、档数还按 501 宽给的 12 档」，一档当场 52px。
    所以密度取 `chart.getAxisDomain(i)`；页面在「只动数值轴」时也会排一次量程重算。
  - **尺寸排完要重算一遍**：密度依赖绘图区高度，而高度只有排完版才知道。
    `createPaneStack` 的 `resize()` 排完尺寸后再应用一遍 option（否则首帧会按画布的默认尺寸
    算档数，容器尺寸变化后也不会更新）。
  新的公开导出：`axisTickCount()` / `DEFAULT_AXIS_TICK_SPACING`。回归网：`tests/panes.test.ts`
  的四条单测 + 建栈后数真实标签，`e2e/terminal-pan.spec.ts` 的「刻度密度」那条。
- **标尺上的三个手势**（主流看盘软件的口径；引擎的交互一律要求指针在绘图区内，标尺那条带子
  只能应用层自己接）：右侧数值标尺**按住上下拖** = 缩放该 pane 的数值轴（向上拖 = 放大）、
  **双击** = 该 pane 的数值轴自适应、**滚轮** = 微调同一个量程（指针指着的价格纹丝不动）；
  底部**时间轴双击** = 重置时间轴（回到默认根数 + 跟盘）。滚轮在绘图区里照旧是时间轴缩放，
  几条路径互不干扰。
- **标尺拖拽缩放**：新的公开导出 `beginValueAxisScale(chart, y)` + `applyValueAxisScale(chart, scale, y)`。
  走**快照**口径：缩放系数 =「按下点到绘图区下缘的距离 / 当前点到绘图区下缘的距离」，两边各加
  `0.2 × 绘图区高度` 做阻尼（指针贴到下缘时系数不会发散），下限 0.1；锚点是按下那一刻窗口的
  中心；每一帧都拿**按下时的窗口**重算，所以拖回出发点就是原样（不累积误差）。上下限仍与滚轮
  同一条口径（`interaction.zoom` 的 `minSpan` / `maxSpan`），夹取走 `setDomain('y', …, 'zoom')`。
  按下时 `setPointerCapture` —— 拖动全程指针会跑出标尺，不抓指针会中途丢事件。
- **标尺光标**：悬停右侧数值标尺是 `ns-resize`（那里按下就是上下拖拽缩放），按下拖动全程保持；
  标尺上的按下**不给平移小手**（`bindPanCursor` 让路）。绘图区仍然守「按住主键才变小手」。
- **刻度精度跟着窗口走**（引擎既有能力的显式回归网）：窗口越细，`niceStep` 给出的步长越小，
  步长掉到 1 以下时标签自动多带小数位（`formatNumberTick`）。示例页实测：拖到很细时价格轴
  步长 100 → 50；同时 e2e 盯着「标签变长也没把三块 pane 的绘图区挤歪」（补位预算 `axisLabelChars`
  顶破就会错位）。
- **数值轴自适应：在右侧数值标尺上双击**。纵向拖过之后量程被
  「手动窗口」钉住 —— 引擎把拖出来的 y 窗口记进视图状态，写在 option 里的 `yAxis.min/max`
  再也进不去，K 线被挤出绘图区也回不来（此前只有一个「重置」，会连数据一起重采样）。
  现在双击该 pane 右侧的标尺（绘图区右缘 → 画布右缘、纵向在绘图区内）就把 y 交还给
  自动量程，**x 窗口一根不动**；三块 pane 各认自己的标尺。
  落地是新的公开导出 `resetAutoScale(chart)`：只走公开 API —— `setOption(…, { preserveView: false })`
  是引擎里唯一能清掉视图状态的入口（`resetZoom()` 同效但带动画、同样会清 x），随后把 x 窗口
  按原样写回去；全程包在 `silent()` 里，所以**不会**把「用户动过视窗 → 退出跟盘」误触发。
  回归网：`tests/axisView.test.ts`（含「清掉之后量程真的跟着 option 走」——防止把它实现成
  「把当前自适应值写成手动窗口」）+ `e2e/terminal-pan.spec.ts` 的标尺用例。
- **数值轴缩放**：新的公开导出 `zoomValueAxis(chart, { factor, anchorY, minSpan?, maxSpan? })` ——
  口径与引擎自己的连续轴缩放一致（新跨度 = 当前跨度 / factor，夹在「完整数据域 × `minSpan` /
  `maxSpan`」之间，上下限优先读 option 里的 `interaction.zoom`），锚点处的价格不动；走
  `setDomain('y', …, 'zoom')` 才和引擎的手势缩放同一条夹取路径。
- **「只动数值轴」不再算「动过视窗」**：引擎只要窗口动了就抛 `pan:change` / `zoom:change`，
  页面此前照单全收 —— 于是纵向拖一下、或在标尺上把价格轴放大一点，跟盘就被踢掉、时间窗口
  停在原处，新 K 掉在视窗外。现在按**视窗指纹**（根数 + 两端 key）判断：指纹没变就不退出跟盘
  （顺带把「一次联动三个 pane 各抛一次事件」去重成一次重算）。页面自己摆窗口的地方
  （`pinToLatest` / `invalidate`）负责刷新指纹。
- **图表外壳的两条边界**（标尺缩放的连带问题）：最新价被推出视野时，那条最新价虚线**不画**
  （它挂在整个 pane 栈的覆盖层上，画出去会落到下面那两块图上），价签**钉在价格轴的上/下沿**；
  指针停在右侧标尺上时**不出准星横线**（此前只判了纵向，悬停标尺会画出一条悬空的横线 + 价签）。
- **缩放有了上下限**（用户反馈「缩放应该有最大和最小比例限制」）：限制交给 `ice-chart`
  新加的 `interaction.zoom.minBarSpacing` / `maxBarSpacing`（px/根 口径，见该包 CHANGELOG），
  示例页用默认值 —— 最密 0.5px/根、最粗半幅一根。实测：缩到底从原来的 **0.24px/根**
  （一根占不到一个像素，整片糊成色带）收在 0.5px/根；放到头约 3 根铺满一屏。
- **缩小时不再凭空长出未来空位**（`anchorRightOnZoom`）：滚轮缩放绕指针锚定，窗口往两边
  一起长 —— 停在最新一根上缩小时右半边会一路长进那 600 个未来空位，画面右半变成一片空白
  （实测缩到底：3565 根里 2400 根是空位）。现在给右端一条闸门：`cap = max(本轮右端, 最新一根)`，
  超了整窗左移（跨度不变）—— 缩小时看到的是**更多历史**，最新那根始终贴在最右边。
  闸门只拦「比之前更靠右」，所以用户自己拖进空位看未来时不会被拽回去（`pan:change` 刷新 cap）。

### 修复

- **示例页的盘口会「穿价」**：伪实时盘口只 upsert 不删除，几十秒后一张 4 万的盘口里攒满了陈价，
  买一高于卖一、价差变成负数。现在深度走「快照 + 增量 + **删除**」：以现价为锚滚动十档，
  离开窗口的档按协议用 `size: 0` 删掉（买卖两侧各删各的 —— 一个价位从买盘迁到卖盘时旧的那侧要先删）。
- **示例页 `renderAccount()` 调用了一个不存在的方法**（`this.positionMargin()`）：只要有持仓，
  每 500ms 就抛一次错。现在账户面板与持仓表同源，都从仓位 topic 的 store 读；顺带把
  `#o-avail` 被写两遍、还重复带上「可用」前缀的问题一起收掉（标签在 HTML 里，`<b>` 里只放数字）。
- **链路自身的提示不再抢脚注那一行**：深度对账（`resync`）原先写 `setHint()`，于是随机丢包会把用户
  刚看到的手势 / 下单反馈顶掉（e2e「底部时间轴上双击」就是这么红的）。现在链路健康归脚注最右那一格
  `#s-feed`（状态 + 重连次数 + 对账计数 + 悬停提示）。

### 新增

- 示例页的 **K 线区域可拖动平移**（横纵都能拖，纵向拖即手动量程）：
  - 光标**只在按住主键时**才是「抓住」的小手：悬停是普通箭头（不给「可抓」，主流看盘
    软件里图表上就是箭头），按下主键立刻变手，松手（哪怕指针已经拖到图外）立刻收回；
    画线工具武装时这一片归画线层的 `crosshair`，不参与；
  - 图上载入 `可见根数 × 3` 的历史，默认仍只显示最后 120 根 —— 不载历史的话
    平移被夹在数据范围内，默认缩放下拖动是**零位移**；
  - **跟盘 / 手动两态**：默认跟盘（新 K 始终钉在右端）；用户拖过或滚轮缩放过就转手动，
    视窗原样保留 —— **图表不再自动向右延伸**，并亮出「回到最新」；重置 / 切周期回到跟盘；
  - 价格 / 成交量 / MACD 的量程改为按**可见窗口**算（否则载入 3 倍历史后 K 线会整体变矮），
    平移/缩放时 rAF 节流重算（实测单帧 ≈ 2.7ms）。
- 右侧「**未来空位**」：视窗停在最新 K 上时向左拖，右端不再是墙，而是一片空白
  （`FUTURE_SLOTS = 600`，拖深了按需再补到 `FUTURE_MAX = 2400`）——
  与左侧「无限画布」对称。空位是**锚在绝对时刻上的类目**（只有 `at` / `x`，没有 OHLC，
  所以什么都不画），新 K 流进来时把已经变成真实 K 的那几个从队首摘掉、队尾补齐，
  **已存在的槽 key 不变** —— 否则用户停在未来时，每来一根新 K 整个视窗都会被顶一下。
  配套三件事（都是实测踩出来的）：
  - 渲染窗口（`renderSlice`）**一定带上最后 `count` 根真实 K**：视窗拖进空位深处后，
    这一段里可能一根真实 K 都没有，量程就没了依据 —— 价格轴掉到 `[-148, 451]`、
    量图掉到 `[0, 1]`、副图掉到 `[-1, 1]`（MACD 的收盘价序列退化成一串 0）；
  - 均线 / MACD / RSI **只喂真实 K**（`indicatorSource`）：它们的输入是收盘价序列，
    空位没有 OHLC 时 `closeSeries` 会沿用上一根收盘，于是指标会在空位里拉出一条平线，
    像「指标跑到未来去了」；
  - 副图再补一个**只带 x、什么都不画**的占位系列（`blankAnchor`）：副图的指标系列虽然
    停在了最后一根真实 K（上面那条），但类目轴是按「这格系列里出现过的 x」建域的 ——
    副图里没有未来那串类目，联动过来的窗口在它那儿找不到右端 key，只能停在老窗口上，
    于是「K 线已经是空白区、副图还在画老数据」，三块 pane 当场错位。
    用 `type: 'bar'` + `value: null` 补类目（量图处理空位用的就是这一手，像素为 0）。
- 时间标签拆成「类目 key」与「显示」两件事：key 带日期保证**全局唯一**，
  显示由 `displayLabel()` 按当前可见跨度决定要不要露日期（一屏不足一天仍是 `HH:MM`）。
  轴刻度、抬头时间、准星时间签三处统一走它。
- 示例页的**十字准星**按主流看盘软件的样子重做：
  - **竖线**由引擎画（`crosshair.axis: 'x'`）并**贯穿三块 pane**（联动同步），是一把时间标尺；
  - **横线**画在**指针所在的那一块**里（页面覆盖层），读数用那一块自己的 y 轴 ——
    在成交量 pane 上读出来就是成交量，在 MACD / RSI pane 上是指标值；
  - **右轴价签**跟指针纵坐标；**时间签**贴在**最下面那块**的时间轴上并按标签宽度居中、
    夹在绘图区内（周/月线的标签比 `HH:MM` 长得多，写死宽度会截断）；
  - 准星价签与最新价签会叠住时，最新价签让位（阈值按标签**实际高度**算）；
  - 关掉引擎的悬停标记（`interaction.hover.mark: false`）：默认会给整列**每个系列各画一个**
    半透明白圆环，一根 K 会连带 MA / BOLL 被圈上、白花花地盖住 K 线。
  - **蜡烛不再有悬停白描边**（`CandlestickSeries` 里删掉了那层 overlay）：准星已经指明
    读的是哪一根，再叠一圈描边只会把正要看的那根 K 盖住。
- 覆盖层改挂在 `#panes`（整摞 pane 的容器）上，坐标原点显式对齐到主图画布左上角
  （`syncChromeBox()`）；指针跟踪也挂在容器上，顺带避开 pane 之间 1px 分隔条导致的准星闪断。
- 三块 pane 的周期表先前已扩到 11 档，本次把准星在各档上都验过（含 1H 的时间签显示
  `09-18 18:46` 这种带日期/年份的标签）。

### 修复

- **量图空档那一根丢了类目 → 后面所有量柱整体错位**：`buildVolumeSeries` 对读不出量的
  数据项推的是 `{ value: null }`（没有 `x`）。类目轴是按「这一份系列里出现过的 x」建域的，
  少一个 x 就少一格：中间空一根，后面所有量柱左移一格；尾巴上连着一片空（比如视窗停在
  最新 K 右边），这一格的类目就整段缺掉，联动过来的窗口在这里找不到右端 key，
  引擎的 clamp 只好退回「整段数据」，量图当场被拉成整幅。现在空档项也带上 x。
  回归用例：`读不出量的那一根**也要带 x**`。
- **纵向拖动方向是反的，而且根本没在平移**：`shiftDomain` 对 x / y 用同一个符号，但
  x 轴「值越大越靠右」与屏幕同向、y 轴「值越大越靠上」与屏幕**反向**，于是向下拖时
  内容往上跑；再加上 `clampAxisDomain` 把窗口与数据范围**求交**（窗口本来就等于数据范围），
  平移被悄悄退化成缩放 —— 实测纵向拖 120px 量程从 `[41100,41700]` 变成 `[41100,41449]`。
  两处都在 `ice-chart` 侧修（见该包 CHANGELOG）。
- **「无限画布」：往左拖不再撞墙**。原先只载 `可见 × 3` 根的固定历史，拖到底就停住
  （用户原话「拖到左侧边缘就无法再拖动了」）。现在内存里存整段历史、往左按需补
  （`ensureHistory` / `prependHistory`），并且**交给图表的只是视窗附近那几百根**
  （`renderSlice`）—— 否则归一化 / 指标 / 图元全是 O(n)，历史一深，拖动每帧一次就顶到
  60fps 预算（实测 360 根 1.8ms → 2760 根 10.7ms）。实测：连拖 12 屏后内存里 1962 根、
  图表只拿 720 根、单帧仍是 1.9ms，历史往前接了 4 天且接缝跳空 0%。
- **十字准星「卡卡的」**：竖线原本交给引擎画，而引擎的准星**吸附到柱心** ——
  慢速横移 61 步（每步 1px）实测：目标位置只变了 9 个值、竖线 60 步里 **53 步位移为 0**、
  剩下 7 步一次跳 8px，即「鼠标在动、线一动不动，攒够了跳一格」。
  改成**两条线都由页面画、自由跟随指针**（`crosshair.show: false`）：位移步长恒为 1px、
  滞后 0px，时间签也跟着指针 x 走（文字取最近那一根）。顺带统一了两条线的虚线节奏，
  并对齐到设备像素（dpr=2 下发虚）。注意这不是性能问题：当时帧间隔 p50 16.7 / p95 17.6，
  一帧没掉、每步 JS 只有 0.2ms。

### 修复（需配套 `ice-chart` 的上游修复，见该包 CHANGELOG）

跨 pane 的准星此前**根本出不来**：被联动回显出悬停的副图，会在同一次 mousemove 里
判定「指针不在我身上」而把回显清掉。上游修了 `ChartLink`（只认源头发的 `item:leave`）
与 `InteractionController.externalHover`（指针只收自己放上去的悬停）之后才成立。

横向拖动还依赖第三个上游修复：**类目轴上的平移原本整条失效**（取窗口时要求
`domain.length === 2`，而类目轴的 `domain` 是窗口内的整串类目；位移计算又把那串当全集）。
症状是「能上下拖、不能左右拖」。

## 0.1.0 - 2026-09-21

首版。交易能力从 `ice-chart` 整体迁出到本包，`ice-chart` 从此不承载金融交易图表。

### 变更

- **K 线（`type: 'candlestick'`）**：作为 ice-chart 的**自定义系列**接入
  （`registerSeriesType`），命中判定 / 悬停高亮 / 提示框 / 图例 / 序列化全部沿用
  ice-chart 既有链路。类型名沿用 ice-chart 0.28 之前的内置名，用户 option 不用改。
- **数据契约**：数据项是 `{ x, o, c, l, h }`（也认 `[开, 收, 低, 高]` 数组、
  也认 `open/close/low/high` 长名）。字段名可用 `openField` / `closeField` /
  `lowField` / `highField` 覆盖。读不出的数据项不画，不补 0。
- **含影线的价格轴量程**：`computePriceRange` 按全量数据的最低价的低点 → 最高价的高点
  算出范围（默认 6% 留白），通过公开的 `yAxis.min` / `yAxis.max` 落下去 ——
  否则 ice-chart 的自动量程只看收盘价，影线会被裁。
  可用 `{ autoPriceRange: false }` 关掉。
- **OHLC 提示框**：`createOhlcTooltipFormatter` 走公开的 `tooltip.formatter`，
  行名「开盘 / 收盘 / 最低 / 最高」可用 `{ priceLabels }` 换；只返回 `rows`，
  标题仍由 ice-chart 按坐标轴格式化给出。
- **时间轴**：默认 `xAxis: { type: 'category' }` —— 等宽 K 线、跳过非交易时段。
- 公开 API：`createTradingChart` / `toTradingOption` / `registerTradingSeries` /
  `readOhlc` / `hasOhlc` / `computePriceRange` / `createOhlcTooltipFormatter` /
  `CandlestickSeries`。
- **成交量副图**：数据项带 `v` 就自动加一个绑到第二 y 轴的 `bar` 系列，轴域钉成
  `[0, ratio × 最大量]` 且 `show:false`，柱子落在绘图区底部 `1/ratio`（默认 20%）。
  可配 `volume: { field, ratio, upColor, downColor, axisIndex, barWidth }`，`volume: false` 关闭。
  柱子按 `close ≥ open` 逐项上色。
- **图表外壳的数据侧**：`createOhlcReadout()` 给出「当前光标那一根」的读数
  （开高低收 / 量 / 涨跌额 / 涨跌幅 / 涨跌方向），供页面画抬头。
- **画布内坐标投影**：`plotRect` / `priceToY` / `yToPrice` / `categoryToX` / `xToCategoryIndex`，
  让页面用 HTML 画的外壳（价签、横线、标签）能与图表精确对齐。
- **格式化**：`formatPrice` / `formatVolume` / `formatSigned` / `formatPct`。
- 提示框默认触发器改为 `axis`（整列读数）—— 与引擎默认一致，抬头跟随十字光标靠它；
  行名与顺序统一为 开 / 高 / 低 / 收（+ 量），量按成交量格式化而不是价格格式化。
- **真副图（pane 栈）**：`createPaneStack` 把容器切成纵向堆叠的多块画布，每块一个 `ICEChart`，
  x 轴类目共享、`linkCharts` 联动 hover / zoom / pan。横向对齐由「等宽字体 + 定宽刻度标签」
  保证（`fixedWidthAxisFormatter`）；更新走 `stack.refresh()`，由栈负责重新注入对齐信息。
- **技术指标**：纯函数 `sma` / `ema` / `stdev` / `bollinger` / `macd` / `rsi`（预热期为 `null`，
  长度与输入一致），以及 `createOverlaySeries`（主图叠加 MA / EMA / BOLL）、
  `createMacdPaneOption`（柱 + DIF + DEA）、`createRsiPaneOption`（RSI + 参考线）、`macdRange`。
  派生系列数据带 `x`，且默认裁掉首尾 `null` —— 引擎会把 null 点当成 0 画出一条竖直假线。
- **画线工具**：`createDrawingLayer` 用 SVG 覆盖层实现水平线 / 垂直线 / 趋势线 / 区间矩形，
  支持选中、拖锚点、整条平移、删除，按**数据坐标**序列化（`dump()` / `load()`），
  缩放平移后按当前比例尺重投影。
- **坐标投影补强**：`xToCategoryIndex` 改用 `scale.invert`（命中不到取最近类目）——
  类目带之间有 20% 空隙，`indexAt` 落在空隙里返回 -1。
- **默认按设备像素比渲染**：引擎的 `dpr` 默认是 1 且不会自己读 `window.devicePixelRatio`，
  不传的话高分屏上整张图是糊的（1x 位图被浏览器放大）。`createTradingChart` /
  `createPaneStack` 现在默认取环境 dpr（上限 3），显式传 `dpr: 1` 可退回旧行为。
- **蜡烛画法重做**（用户反馈「画得很难看」）：
  - 实体改为**纯填充、不描边** —— 同色描边会向外各撑半条线，相邻蜡烛几乎贴在一起；
  - 去掉阳线的半透明（原本 0.55），半透明会让均线从蜡烛里透出来，很脏；
  - 影线改为**实体上下两段**并平头端对，不再从实体中间穿过（空心阳线时那条竖线尤其明显）；
  - 实体边缘与影线对齐设备像素：不传 dpr 时模糊，传了 dpr 又会有 1/3 像素的细线，
    所以线宽统一改按 CSS 像素语义（`cssUnit() = unit() * dpr`）；
  - **影线严格居中**：原先实体左右边缘各自取整、影线单独 `snap()`，两套取整让**根根蜡烛
    都偏 0.5 个设备像素**（用户实测反馈「影线没在蜡烛里居中，好诡异」）。现在绘制与命中
    共用一份 `candleGeometry()`：影线中轴按线宽奇偶落在正确像素上，实体宽取同奇偶的整数
    设备像素并以影线为中轴；
  - 新增 `candle.hollowUp`（阳线空心，国内传统画法），示例里给了开关；
  - **默认实体宽改为「铺满类目带宽」**（`barWidth` 默认 1）：类目轴已经用 `paddingInner`
    扣掉 20% 步距当间隙，实体再乘 0.66 就只剩 53%、一半都是缝（用户反馈「柱之间太稀疏」）。
    主流终端库是「实体占步距的 82%~86%」，铺满带宽即同一量级。成交量柱同样默认铺满 ——
    比蜡烛窄会让副图显得比主图稀疏。
- **盘口组件** `createOrderBook(container, options)`：买卖**十档**（每侧档数可配，默认 10）、
  深度条、中间价与价差、点某一档回调 `onPickPrice`。结构只建一次、按签名跳过无变化的写入、
  自带样式（注入一次）。数据契约为「最优价在前」，卖盘展示时自动倒序。
- 示例的图表顶部工具条按「常显收藏 + 分组下拉」重做：周期（分组 / 星标收藏 / 自定义周期）、
  指标（主图叠加多选 + 副图单选）、画线、显示（涨跌配色 / 阳线空心）；收藏与自定义周期存本地。
  周期从页面顶栏挪到图表顶部。
- **指标预热期**：多生成 40 根只喂指标、不显示（MACD 要 33 根才有第一个柱值），
  消掉副图左侧的空白 —— 与真实终端「多取一段历史」同一个思路。
- 周期表扩到 11 档（加 3m/30m/2H/1W/1M），类目标签按跨度自动补日期/年份，保证逐根唯一。
- 示例：**只保留一个综合示例** `examples/terminal.html`（完整交易终端屏）——
  行情条（含周期切换 1m~1D、涨跌配色切换）＋ 盘口十档（深度渐变、点价填单）＋ 三 pane 真副图
  （价格 / 成交量 / MACD 或 RSI，严格对齐 + 联动）＋ 均线开关 ＋ 画线工具（水平线 / 垂直线 /
  趋势线 / 区间，可拖可删、数据坐标可导出）＋ 最新价线 / 右轴价签 / OHLC 抬头 / 十字光标两侧
  标签 ＋ 下单面板（限价·市价 / 全仓·逐仓 / 杠杆 / 止盈止损 / 只减仓）＋ 持仓表（盈亏、保证金、
  强平价随现价动）＋ 委托表（可撤单、现价穿过自动撮合）＋ 收盘倒计时。
  分页示例（candlestick / panes / drawing）已删除，内容都整合进来了。
- 示例布局改为**图表 · 盘口 · 下单**（盘口从最左移到图表右侧），副图之间改成 **1px 分隔线**
  （原先 6px 间距 + 每块画布上下各 12px 的默认留白，光空隙就吃掉 ~52px），
  成交量轴改为贴着数据（关掉 `nice` 取整，原先 3188 的峰值被抬到 4200，又空出 22px）。

### 其它

- peer 依赖 `@damoqiongqiu/ice-chart@^0.28.0` 与 `ice-render@^4.1.0`；
  `dependencies` 恒为空（家族约定：运行时依赖一律走 peer）。
- 已知边界：价格轴按**全量数据**钉量程，缩放时不自适应。要做「随可见区间自适应」，
  监听 `zoom:change` / `pan:change` 后重算并 `setOption`。
