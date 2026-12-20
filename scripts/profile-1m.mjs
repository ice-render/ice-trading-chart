#!/usr/bin/env node
/**
 * 1M 根 K 线性能剖面（Playwright Chromium）：
 *   node scripts/profile-1m.mjs [根数，默认 1000000]
 *
 * 两轮测量：
 *   第一轮（页面内 JS 计时，window.__profile）：
 *     ① 数据生成 / 指标输入构建 / 指标纯函数（1M 全量）
 *     ② seriesData / createOverlaySeries（对象分配）
 *     ③ 纯 K 线（autoVolume:false，单虚拟系列）建图、缩放 300 根后的同步渲染（正常 / Canvas 落墨打桩）
 *     ④ 终端盘面（K + 自动量柱 + MA7/25）同上
 *     ⑤ 实时跟盘几种写法的 appendData 同步耗时：
 *        - kOnlyNocap     只 append K、不带 maxPoints（自动量柱不跟随 → 派生 xFrom 失效）
 *        - batchNocap     batch 里同时 append K 与量柱、不带 maxPoints
 *        - batchRing      batch 里同时 append K 与量柱、带 maxPoints（原始环）
 *   第二轮（CDP Profiler CPU 采样）：对 appendData / 同步渲染按函数汇总自耗时。
 *
 * 同步渲染：引擎在导入期就把 requestAnimationFrame 抓进 root.requestFrame，
 * 所以由 Node 侧 addInitScript 在页面脚本前装一个可切换的 rAF 泵（__rafSync / __pumpFrame）。
 * 仅作观测，不是门禁；输出 JSON。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COUNT = Math.max(1000, Number(process.argv[2]) || 1_000_000);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json' };

const PAGE = `<!DOCTYPE html><html><body style="margin:0;background:#0b0e11">
<canvas id="c1" width="1200" height="600"></canvas>
<canvas id="c2" width="1200" height="600" style="display:none"></canvas>
<script src="/node_modules/ice-render/dist/index.umd.js"></script>
<script src="/node_modules/@damoqiongqiu/ice-chart/dist/index.umd.js"></script>
<script src="/dist/index.umd.js"></script>
<script>
const T = () => performance.now();
const round = (n) => Math.round(n * 100) / 100;
async function med(fn, times) {
  const arr = [];
  for (let i = 0; i < times; i++) { const t = T(); await fn(); arr.push(T() - t); }
  arr.sort((a, b) => a - b);
  return { runs: arr.map(round), median: round(arr[Math.floor(arr.length / 2)]), min: round(arr[0]) };
}
function makeData(count) {
  const data = [];
  const start = Date.UTC(2024, 0, 1);
  for (let i = 0; i < count; i++) {
    const base = 100 + Math.sin(i / 600) * 8 + Math.sin(i / 37) * 0.6;
    data.push({ x: 'D' + i, at: start + i * 60000, o: base, c: base + Math.sin(i) * 0.2, l: base - 0.5, h: base + 0.5, v: 100 + (i % 97) });
  }
  return data;
}
function makeBar(state) {
  const i = state.count + state.k;
  const base = 100 + Math.sin(i / 600) * 8 + Math.sin(i / 37) * 0.6;
  return { x: 'D' + i, at: state.data[state.count - 1].at + (state.k + 1) * 60000, o: base, c: base + Math.sin(i) * 0.2, l: base - 0.5, h: base + 0.5, v: 100 + (i % 97) };
}
function makeVolBar(bar) {
  return { x: bar.x, value: bar.v, color: bar.c >= bar.o ? '#26a69a' : '#ef5350' };
}
/**
 * Canvas 打桩：只把「落墨类」方法换成计数空操作 —— 几何 / 比例尺 / 文本测量 / 状态机照跑。
 * 与正常 render 的差值 ≈ 落墨命令 + 浏览器光栅开销。
 */
function inkStub() {
  const proto = CanvasRenderingContext2D.prototype;
  const names = ['fillRect', 'strokeRect', 'fill', 'stroke', 'fillText', 'strokeText', 'drawImage', 'putImageData', 'clearRect'];
  const saved = {};
  const counts = {};
  for (const n of names) {
    saved[n] = proto[n];
    counts[n] = 0;
    proto[n] = function () { counts[n]++; };
  }
  return () => {
    for (const n of names) proto[n] = saved[n];
    return counts;
  };
}
/** 同步跑 times 帧（rAF 泵），量真正的 JS + canvas 调用 CPU 时间。 */
async function renderSyncFrames(chart, times) {
  window.__rafSync(true);
  let frames = 0;
  const t0 = performance.now();
  try {
    for (let t = 0; t < times; t++) {
      let done = false;
      chart.render().then(() => { done = true; });
      for (let k = 0; k < 6 && !done; k++) {
        await Promise.resolve();
        if (done) break;
        window.__pumpFrame();
        frames++;
        await Promise.resolve();
      }
      if (!done) throw new Error('sync render 未在限定帧内完成');
    }
  } finally {
    window.__rafSync(false);
  }
  return { frames, ms: round(performance.now() - t0), perFrameMs: round((performance.now() - t0) / times) };
}
const round5 = (n) => Math.round(n * 10) / 10;

window.__profile = async function (count) {
  const out = { count };
  // ① 数据 & 指标输入 & 纯函数
  let t = T();
  const data = makeData(count);
  out.dataGenMs = round(T() - t);

  const close = new Float64Array(count);
  t = T();
  for (let i = 0; i < count; i++) close[i] = data[i].c;
  out.arrayExtractMs = round(T() - t);
  const candlesOption = { id: 'k', type: 'candlestick', name: 'K', data };

  t = T();
  const input = ICETradingChart.buildIndicatorInput(candlesOption);
  out.buildIndicatorInputMs = round(T() - t);

  const IC = ICETradingChart;
  const pure = {};
  const runPure = (name, fn) => { const s = T(); fn(); pure[name] = round(T() - s); };
  runPure('sma25', () => IC.sma(input.close, 25));
  runPure('ema26', () => IC.ema(input.close, 26));
  runPure('macd', () => IC.macd(input.close, 12, 26, 9));
  runPure('rsi14', () => IC.rsi(input.close, 14));
  runPure('atr14', () => IC.atr(input, 14));
  runPure('adx14', () => IC.adx(input, 14));
  runPure('supertrend', () => IC.superTrend(input, 10, 3));
  runPure('ichimoku', () => IC.ichimoku(input, 9, 26, 52));
  runPure('psar', () => IC.psar(input, 0.02, 0.2));
  runPure('volumeProfile24', () => IC.volumeProfile(input, { bins: 24 }));
  out.indicatorPureMs = pure;

  // ② seriesData / createOverlaySeries（对象分配）
  t = T();
  const maData = IC.seriesData(candlesOption, IC.sma(input.close, 25));
  out.seriesData1Ms = round(T() - t);
  out.seriesData1Points = maData.length;
  t = T();
  const overlays = IC.createOverlaySeries(candlesOption, { ma: [7, 25, 99] });
  out.createOverlaySeries3Ms = round(T() - t);
  out.overlaySeriesCount = overlays.length;

  const zoomLast300 = (chart, arr) => chart.setDomain('x', [arr[count - 300].x, arr[count - 1].x]);
  const chartBase = { legend: { show: false }, animation: { enabled: false }, xAxis: { type: 'category' }, yAxis: { position: 'right' } };

  // ③ 纯 K 线（autoVolume:false，单虚拟系列）
  {
    const d = data.slice();
    const s = { id: 'k', type: 'candlestick', name: 'K', data: d, virtual: true };
    t = T();
    const chart = IC.createTradingChart('c1', { ...chartBase, series: [s] }, { dpr: 1, autoVolume: false });
    out.candlesOnly = { createSyncMs: round(T() - t) };
    t = T();
    await chart.render();
    out.candlesOnly.firstRenderMs = round(T() - t);
    zoomLast300(chart, d);
    await chart.render();
    out.candlesOnly.zoom300 = {
      renderSync: await med(() => renderSyncFrames(chart, 1), 5),
    };
    let restore = inkStub();
    out.candlesOnly.zoom300.renderSyncNoInk = await med(() => renderSyncFrames(chart, 1), 5);
    out.candlesOnly.zoom300.inkCallsPerFrame = restore();
    chart.destroy();
  }

  // ④ 终端盘面：K + 自动量柱 + MA(7,25)
  {
    const d = data.slice();
    const opt = { id: 'k', type: 'candlestick', name: 'K', data: d, virtual: true };
    const ov = IC.createOverlaySeries(opt, { ma: [7, 25] });
    t = T();
    const chart = IC.createTradingChart('c2', { ...chartBase, series: [opt, ...ov] }, { dpr: 1 });
    out.terminal = { createSyncMs: round(T() - t) };
    t = T();
    await chart.render();
    out.terminal.firstRenderMs = round(T() - t);
    zoomLast300(chart, d);
    await chart.render();
    out.terminal.zoom300 = {
      renderSync: await med(() => renderSyncFrames(chart, 1), 5),
    };
    let restore = inkStub();
    out.terminal.zoom300.renderSyncNoInk = await med(() => renderSyncFrames(chart, 1), 5);
    out.terminal.zoom300.inkCallsPerFrame = restore();
    chart.destroy();
  }

  // ⑤ 实时跟盘几种写法的 appendData 同步耗时（K + 自动量柱 [+ MA7/25]）
  const stream = async (label, mode) => {
    const d = data.slice();
    const k = { id: 'k', type: 'candlestick', name: 'K', data: d, virtual: true };
    const withMa = mode === 'allNocap';
    const series = withMa ? [k, ...IC.createOverlaySeries(k, { ma: [7, 25] })] : [k];
    const chart = IC.createTradingChart('c1', { ...chartBase, series }, { dpr: 1 });
    await chart.render();
    zoomLast300(chart, d);
    await chart.render();
    const state = { data: d, count, k: 0 };
    const appendMs = [];
    const domMs = [];
    const renderMs = [];
    const ring = mode === 'batchRing';
    const tick = (maxPoints) => {
      const bar = makeBar(state);
      state.k++;
      const opts = maxPoints ? { maxPoints } : undefined;
      if (mode === 'kOnlyNocap') chart.appendData('k', [bar]);
      else if (mode === 'allNocap') {
        // 与 K 共享 x 的派生系列全部一起追加（K / 量柱 / 两条 MA）→ 点数始终对齐
        chart.batch(() => {
          chart.appendData('k', [bar]);
          chart.appendData('k__volume', [makeVolBar(bar)]);
          chart.appendData('k__ma7', [{ x: bar.x, y: bar.c }]);
          chart.appendData('k__ma25', [{ x: bar.x, y: bar.c }]);
        });
      } else {
        chart.batch(() => {
          chart.appendData('k', [bar], opts);
          chart.appendData('k__volume', [makeVolBar(bar)], opts);
        });
      }
    };
    // 环形模式第一次 appendData 会做「转换」（搬 1M 项进环 + 重建类目），单独计一笔
    const entry = {};
    if (ring) {
      const s0 = T();
      tick(count);
      entry.ringConvertFirstMs = round(T() - s0);
    }
    for (let i = 0; i < 6; i++) {
      const s0 = T();
      tick(ring ? count : 0);
      appendMs.push(round(T() - s0));
      const s1 = T();
      chart.setDomain('x', ['D' + (count + state.k - 300), 'D' + (count + state.k - 1)]);
      const s2 = T();
      await renderSyncFrames(chart, 1);
      domMs.push(round(s2 - s1));
      renderMs.push(round(T() - s2));
    }
    const avg = (a) => round(a.reduce((x, y) => x + y, 0) / a.length);
    out['stream_' + label] = {
      ...entry,
      appendAvgMs: avg(appendMs),
      appendMs,
      setDomainAvgMs: avg(domMs),
      setDomainMs: domMs,
      renderAfterAppendAvgMs: avg(renderMs),
      renderMs,
    };
    chart.destroy();
  };
  await stream('kOnlyNocap', 'kOnlyNocap');
  await stream('batchNocap', 'batchNocap');
  await stream('allNocap', 'allNocap');
  await stream('batchRing', 'batchRing');

  // 内存粗看
  if (performance.memory) {
    out.heapUsedMB = Math.round(performance.memory.usedJSHeapSize / 1048576);
  }
  return out;
};

// ---------------------------------------------------------------- CDP CPU 剖面用挂点
/** 准备一张 1M 根的图并缩到最后 300 根。mode = 'candles'（纯 K）/ 'terminal'（K+自动量柱+MA7/25）。 */
window.__prepProf = async function (mode, count) {
  if (window.__p) window.__disposeProf();
  const data = makeData(count);
  const base = { legend: { show: false }, animation: { enabled: false }, xAxis: { type: 'category' }, yAxis: { position: 'right' } };
  const k = { id: 'k', type: 'candlestick', name: 'K', data, virtual: true };
  const withMa = mode === 'terminal' || mode === 'kma';
  const withVolume = mode === 'terminal' || mode === 'kvol';
  const series = withMa ? [k, ...ICETradingChart.createOverlaySeries(k, { ma: [7, 25] })] : [k];
  const extras = { dpr: 1, autoVolume: withVolume ? undefined : false };
  const chart = ICETradingChart.createTradingChart('c1', { ...base, series }, extras);
  await chart.render();
  chart.setDomain('x', [data[count - 300].x, data[count - 1].x]);
  await chart.render();
  window.__p = { chart, data, count, mode, k: 0 };
};
window.__disposeProf = function () {
  if (window.__p && window.__p.chart) window.__p.chart.destroy();
  window.__p = null;
};
window.__runOp = async function (name, times) {
  const state = window.__p;
  const chart = state.chart;
  const appendK = (maxPoints) => {
    const bar = makeBar(state);
    state.k++;
    chart.appendData('k', [bar], maxPoints ? { maxPoints } : undefined);
    return bar;
  };
  const appendBatch = (maxPoints) => {
    const bar = makeBar(state);
    state.k++;
    const opts = maxPoints ? { maxPoints } : undefined;
    chart.batch(() => {
      chart.appendData('k', [bar], opts);
      chart.appendData('k__volume', [makeVolBar(bar)], opts);
    });
  };
  if (name === 'appendK' || name === 'appendBatch' || name === 'appendBatchRing') {
    const t0 = performance.now();
    for (let t = 0; t < times; t++) {
      if (name === 'appendK') appendK(0);
      else if (name === 'appendBatch') appendBatch(0);
      else appendBatch(state.count);
    }
    return round(performance.now() - t0);
  }
  if (name === 'renderSync') {
    return await renderSyncFrames(chart, times);
  }
  if (name === 'appendBatchThenRender') {
    // 一整个实时 tick：batch 追加 K+量柱（不带 maxPoints）→ setDomain 滑窗 → 同步渲染一帧
    const t0 = performance.now();
    for (let t = 0; t < times; t++) {
      appendBatch(0);
      chart.setDomain('x', ['D' + (state.count + state.k - 300), 'D' + (state.count + state.k - 1)]);
      await renderSyncFrames(chart, 1);
    }
    return round((performance.now() - t0) / times);
  }
  throw new Error('unknown op ' + name);
};
</script></body></html>`;

/** 把 CDP CPU 采样按函数汇总（自耗时，ms/次，占比）。 */
function summarizeProfile(profile, times) {
  const byId = new Map();
  for (const node of profile.nodes) byId.set(node.id, node);
  const self = new Map();
  let total = 0;
  for (let i = 0; i < profile.samples.length; i++) {
    const id = profile.samples[i];
    const dt = (profile.timeDeltas[i] || 0) / 1000;
    total += dt;
    self.set(id, (self.get(id) || 0) + dt);
  }
  const merged = new Map();
  for (const [id, ms] of self) {
    const node = byId.get(id);
    if (!node) continue;
    const cf = node.callFrame || {};
    const file = cf.url ? decodeURIComponent(cf.url.split('/').pop()) : '';
    const key = `${cf.functionName || '(anonymous)'}@${file}`;
    const cur = merged.get(key);
    if (cur) cur.ms += ms;
    else merged.set(key, { fn: cf.functionName || '(anonymous)', where: file ? `${file}:${(cf.lineNumber || 0) + 1}` : '', ms });
  }
  const list = Array.from(merged.values()).sort((a, b) => b.ms - a.ms).slice(0, 12);
  return {
    sampledMs: round10(total / times),
    top: list.map((r) => ({
      fn: r.fn,
      where: r.where,
      ms: round10(r.ms / times),
      pct: Math.round((r.ms / total) * 1000) / 10,
    })),
  };
}
function round10(n) {
  return Math.round(n * 10) / 10;
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/profile.html') {
    res.writeHead(200, { 'content-type': MIME['.html'] });
    res.end(PAGE);
    return;
  }
  const file = path.join(ROOT, urlPath);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const browser = await chromium.launch({ headless: true, args: ['--enable-precise-memory-info'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => console.error('[pageerror]', e.message));
  // 页面脚本加载前装可切换 rAF 泵（引擎在导入期就把 requestAnimationFrame 抓进了 root.requestFrame）。
  // 所有 rAF 都先入队：异步模式由真实 rAF 在下一帧统一 flush，同步模式由 __pumpFrame() 手动 flush ——
  // 避免「切换同步的那一瞬还有真实 rAF 在途」导致的漏帧（否则 sync render 永远等不到 ROUND_FINISH）。
  await page.addInitScript(() => {
    const orig = window.requestAnimationFrame.bind(window);
    let sync = false;
    let scheduled = false;
    let queue = [];
    let seq = 0;
    const flush = () => {
      const list = queue;
      queue = [];
      const stamp = performance.now();
      for (const cb of list) cb(stamp);
    };
    window.requestAnimationFrame = (cb) => {
      queue.push(cb);
      if (!sync && !scheduled) {
        scheduled = true;
        orig(() => {
          scheduled = false;
          if (!sync) flush();
        });
      }
      return ++seq;
    };
    window.__rafSync = (flag) => {
      sync = !!flag;
      if (!sync && queue.length && !scheduled) {
        scheduled = true;
        orig(() => {
          scheduled = false;
          if (!sync) flush();
        });
      }
    };
    window.__pumpFrame = () => {
      const t = performance.now();
      flush();
      return performance.now() - t;
    };
  });
  await page.goto(`http://127.0.0.1:${port}/profile.html`, { waitUntil: 'load' });
  const result = process.env.PROFILE_SKIP_MAIN
    ? { count: COUNT }
    : await page.evaluate((n) => window.__profile(n), COUNT);

  // 第二轮：CDP CPU 采样（按函数自耗时排序），定位 appendData / 同步渲染里的热点
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  const profiled = async (op, times) => {
    await cdp.send('Profiler.start');
    const elapsed = await page.evaluate(([name, t]) => window.__runOp(name, t), [op, times]);
    const { profile } = await cdp.send('Profiler.stop');
    return { op, elapsedMs: typeof elapsed === 'number' ? round10(elapsed) : elapsed, ...summarizeProfile(profile, times) };
  };
  result.profiles = {};
  const plan = {
    candles: ['renderSync'],
    kma: ['renderSync'],
    kvol: ['renderSync', 'appendBatchThenRender'],
    terminal: ['appendK', 'appendBatch', 'appendBatchRing', 'renderSync', 'appendBatchThenRender'],
  };
  for (const mode of Object.keys(plan)) {
    await page.evaluate(([m, n]) => window.__prepProf(m, n), [mode, COUNT]);
    const ops = {};
    result.profiles[mode] = ops;
    if (process.env.PROFILE_DIAG) {
      result.profiles[mode].diag = await page.evaluate(() => {
        const chart = window.__p.chart;
        return chart.seriesComponents.map((c) => {
          const scale = c.coord && c.coord.xScale;
          return {
            id: c.series.id,
            type: c.series.type,
            virtual: !!c.series.virtual,
            raw: !!c.series.raw,
            points: c.series.pointCount,
            xMonotonic: c.xMonotonic,
            isBand: scale && scale.isBand ? scale.isBand() : null,
            xDomainLen: scale && scale.domain ? scale.domain.length : null,
            dense: typeof c.shouldDrawDense === 'function' && c.coord ? c.shouldDrawDense(c.coord) : undefined,
            window: typeof c.virtualVisibleWindow === 'function' ? c.virtualVisibleWindow(10) : undefined,
          };
        });
      });
    }
    for (const op of plan[mode]) {
      // 先预热一次（环形模式的首次转换 / 首次分配不计入稳态）
      await page.evaluate(([name, t]) => window.__runOp(name, t), [op, 1]);
      ops[op] = await profiled(op, 3);
    }
    await page.evaluate(() => window.__disposeProf());
  }
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
  server.close();
}
