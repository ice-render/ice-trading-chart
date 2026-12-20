# 1M 根性能剖面（ice-trading-chart）

> 复现：`node scripts/profile-1m.mjs 1000000`（Playwright headless Chromium，1200×600 画布、dpr 1，页面内计时 + CDP CPU 采样两轮；仅作观测，不是门禁）。
>
> 结论先行：**瓶颈不在指标纯函数，也不在 Canvas 落墨，而在「类目轴上的虚拟（惰性原始点）派生系列」的全量扫描与重算**。

## 1. 一次性 / 数据层耗时（ms，1M 根）

| 项 | 耗时 |
|---|---:|
| 合成 1M 根 K 线（对象数组） | 81.4 |
| `buildIndicatorInput` | 77.6 |
| `sma(25)` / `ema(26)` / `rsi(14)` / `atr(14)` / `psar` | 8.0 / 3.3 / 11.6 / 7.6 / 12.5 |
| `macd` / `adx(14)` / `superTrend` / `volumeProfile(24)` / `ichimoku` | 59.9 / 46.9 / 20.7 / 64.7 / 154.6 |
| `seriesData`（1M `{x,y}` 对象） | 26.3 |
| `createOverlaySeries(ma:[7,25,99])`（含 sma + 3×seriesData） | 133.2 |
| `createTradingChart`：纯 K（`autoVolume:false`） / 终端盘面（K+量柱+MA7/25） | 411 / 914 |
| 首帧 `render()`：纯 K / 终端盘面 | 192 / 279 |

## 2. 静态帧（缩放到最后 300 根，rAF 泵同步计时，中位数 ms/帧）

| 盘面 | 正常 | Canvas 落墨打桩 | 落墨+光栅 ≈ |
|---|---:|---:|---:|
| 纯 K（单虚拟系列） | **1.7** | 1.6 | ~0.1 |
| K + 自动量柱 + MA7/25（各 1M） | **15.8–17.5** | 15.2–15.7 | ~1 |

对照（隔离轮，含采样器波动）：只加自动量柱约 9–10ms/帧，只加两条 MA 约加倍；纯 K 稳定 1.7ms。

逐系列隔离后归因（diag，`window.__p.chart.seriesComponents`）：

- 所有 raw 虚拟系列的 `xMonotonic` 都是 **false**——类目 x 是字符串，`buildVirtualRawPoints` 用 `Number('D123')` 判单调 → NaN；
- `SeriesBase.virtualVisibleWindow()` 在 `!xMonotonic` 时直接返回 `{ i0: 0, i1: n-1 }` → **每帧按全量 1M 扫描**，而不是可见 300 根：
  - MA 折线 `LineSeries.virtualRenderSequence`：全量 1M 按 stride≈113 抽样（plotWidth≈1100、8 点/列），每条线每帧 ~8.8k 次 `virtualPixelAt`（含 `rawAccessors` 解析 + BandScale 查表）≈ +3.8ms/两条；
  - 量柱 `BarSeries.shouldDrawDense()` 只看总量 `n/width`，判定 `dense=true`，`drawDense()` 按 `i*limit/n` 把**全量 1M** 聚成像素列——既每帧 `computeEffective` 兜底，也在缩放窗口下没有按可见窗口聚合（渲染语义需核对，疑为失真来源）；
  - 纯 K 系列虽然同样 `xMonotonic=false`，但其虚拟绘制路径足够便宜，静态帧 1.7ms 达标。

## 3. 实时 tick（appendData → setDomain → 同步渲染 1 帧，ms/tick）

| 写法 | append | setDomain | render | 合计 |
|---|---:|---:|---:|---:|
| ① 只 `appendData('k')`，不带 `maxPoints`（自动量柱存在） | **89–95** | 0.4 | 9.4 | ~100 |
| ② `batch(k + 量柱)`，不带 `maxPoints` | 1.2 | 0.25 | **78.7** | ~80 |
| ③ 全部共享 x 系列一起追加（K+量柱+MA7+MA25，batch） | 1.2 | 0.27 | **114.5** | ~116 |
| ④ `batch(k + 量柱)` + `maxPoints:1e6`（原始环） | 2.2 | 0.2 | 10.0（首帧 257） | **~12.4** |

- ① 的 90ms：`k__volume` / `k__ma*` 声明了 `xFrom: 'k'`；只给 K 追加后点数不再相等（1M+1 vs 1M），`withoutAliasedX` 放弃别名 → `buildXDomain` 退回 `String()+Map` 多源合并（CDP 采样：`normalizeOption` 86ms / `buildXDomain` ~97ms）。同时自动量柱数据也不会跟随更新。
- ②③ 的 79–115ms：`SeriesBase.updateSeries()` 每次数据变化都清 `cacheKey`，且 `n` 每 tick +1 → `effective.length !== n*2` → `computeEffective()` / `readGenericPoint*` 全量 1M 重新解析（CDP：`readGenericPoint` 38.8ms + `readGenericPointInto` 27.8ms + `drawDense` 20ms + `computeEffective` 7.5ms）。
- ④ 环形态 `n` 恒为 1M：缓存结构长度不变 → `computeEffective` 命中，steady-state 渲染只剩全量扫描那 ~10ms；首次转环一次性 ~380ms。

## 4. 优化候选（按收益/成本排序）

| 优先级 | 改动 | 位置 | 预期 |
|---|---|---|---|
| P0 | 类目轴 raw 虚拟系列可见窗口：`xMonotonic` 按原始 x（字符串比较/查表）判定，或 `virtualVisibleWindow` 在 band 轴上用 `rawCategoryIndex / indexAt` 取区间；`BarSeries.drawDense` 在视窗裁剪时按**可见窗口**聚合 | ice-chart | 终端盘面静态帧 16–20ms → ~2–4ms；所有派生系列渲染成本与总量解耦 |
| P0 | 实时追加对齐：trading-chart 提供「追加一根 K 同时同步量柱/派生系列」的入口（或 `appendData('k')` 时自动跟随 `xFrom` 源系列）；`withoutAliasedX` 点数不齐时至少走增量扩展而非全量合并 | ice-trading-chart / ice-chart | ① 90ms → 个位数 |
| P1 | raw 虚拟系列 `computeEffective` 增量/容量预留（nocap 路径 n 增长时不重算全量）；或统一引导实时流用 `maxPoints` 环 | ice-chart / 文档 | ②③ 79–115ms → ~15ms |
| P1 | 量一下指标控制器每 tick 是否全量重算（1M 下 ichimoku 155ms / macd 60ms / adx 47ms）；若是，补尾部增量状态或窗口+预热 | ice-trading-chart | 取决于调用量 |
| P2 | Worker：仅适合批量预热 / volumeProfile / 回放扫描；WASM：当前数据下不划算（单帧大头是 JS 全量扫描，P0/P1 可解） | — | 暂缓 |

## 5. 方法备注

- `requestAnimationFrame` 被引擎在导入期捕获进 `root.requestFrame`，运行期替换无效；剖面脚本在 `addInitScript` 里装可切换 rAF 泵（`__rafSync(true)` 入队、`__pumpFrame()` 同步 flush）才能量到真实帧 CPU。
- Canvas 落墨打桩（替换 `fillRect/fill/stroke/fillText/...` 为空操作）用于把 JS/几何与落墨/光栅分开。
- CDP `Profiler` 采样只用于函数级归因（采样器会放大绝对耗时，绝对值以页面内无采样计时为准）。

## 6. 优化后复测（2026-12-20，同脚本同一台机器）

| 项 | 优化前 | 优化后 | 倍数 |
|---|---:|---:|---:|
| 纯 K 缩放 300 根（静态同步帧） | 1.7 | 1.6 | — |
| K + 自动量柱 + MA7/25 缩放 300 根（静态同步帧） | 15.8–17.5 | **1.3–1.6** | ≈12× |
| 实时 tick：只对 K `appendData`（nocap，自动量柱跟随） | append 90 + render 9.4 ≈ **100** | append 1.2 + setDomain 0.3 + render 2.3 ≈ **3.8** | ≈26× |
| 实时 tick：batch(K + MA7 + MA25 同推，量柱自动) | append 1.2 + render 114.5 ≈ **116** | append 1.3 + render 2.65 ≈ **4.3** | ≈27× |
| 实时 tick：环形态（`maxPoints`，量柱自动跟随） | append 2.2 + render 10 ≈ 12.4 | append 2.5 + render ~10 ≈ 12.7 | 持平 |
| 首次转环（一次性） | ~380 | ~390 | 持平 |

落地内容：

- **ice-chart 0.30.22**
  - `SeriesRawPoints.categoryMonotonic`：类目轴 x 是字符串（`xMonotonic` 数值单调恒为 false）时，
    按 `categorySeq` 维护「逻辑 x 按类目序不降」；`buildVirtualRawPoints` / `refreshRawDomains` /
    `appendRawItems`（含转环重建与头部淘汰）维护，保守只多 false。
  - `SeriesBase`：band 轴上借 `categoryMonotonic` 置 `xMonotonic`；`virtualVisibleWindow` 走
    `xScale.invert → rawCategoryIndex → 类目序二分`；虚拟系列新增 `effectiveTopAt / effectiveBaseAt`
    按需现算（不物化 1M 长 `effective`）。
  - `BarSeries`：`shouldDrawDense` 按**可见窗口**根数判定；`drawDense` 只在可见窗口内聚合且列号按
    x 比例尺映射（修正缩放窗口下按全量 `i×limit/n` 聚合成全历史的问题）；非稠密绘制 / 命中只扫可见窗口；
    虚拟系列不调 `rebuildPixels()`。
  - `withoutAliasedX`：`xFrom` 派生系列比来源短且 raw `categories` 是来源逐项前缀时仍从类目合并摘掉。
  - `rawAccessors`：共用 scratch（`readGenericPointInto`），不再逐点分配解析对象。
  - 门禁：`tests/chart/raw-category-window.test.ts`（8 条），全量 690 单测 + e2e 42 通过（annotation 一条
    存盘逐像素用例为**改动前就存在**的失败，已在 main 基线复测确认；与本次改动无关）。
- **ice-trading-chart 0.6.4**
  - `createTradingChart` 包一层 `appendData`：对带 `id` 的 K 线源追加时同一批自动追加 `<id>__volume`
    （`buildVolumeItem` 与 `buildVolumeSeries` 同规则）；同一 tick 旧写法再手动推同 x 量柱会被判重忽略；
    `autoVolume:false` / `volume:false` 不生效。
  - 门禁：`tests/volume-follow.test.ts`（6 条）；全量 419 单测 + 59 e2e 通过。
  - `scripts/profile-1m.mjs` 随新行为更新实时场景（只推 K / 同批推 MA / 环形态）。
