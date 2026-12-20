#!/usr/bin/env node
/**
 * 1M 根 K 线浏览器冒烟基准（Playwright Chromium，本地静态服务器）。
 *
 * 量三件事：① 1M 根 + 量柱 + MA(7,25) 首次建图并渲染的耗时；② 连续 20 次 appendData 的 tick 均值；
 * ③ 渲染后画布有落墨。仅作回归观察（非硬门禁），用法：node scripts/bench-1m.mjs [根数]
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
<canvas id="c" width="1200" height="600"></canvas>
<script src="/node_modules/ice-render/dist/index.umd.js"></script>
<script src="/node_modules/@damoqiongqiu/ice-chart/dist/index.umd.js"></script>
<script src="/dist/index.umd.js"></script>
<script>
class Bench {
  static async run(count) {
    const data = [];
    const start = Date.UTC(2024, 0, 1);
    for (let i = 0; i < count; i++) {
      const base = 100 + Math.sin(i / 600) * 8 + Math.sin(i / 37) * 0.6;
      data.push({ x: 'D' + i, at: start + i * 60000, o: base, c: base + Math.sin(i) * 0.2, l: base - 0.5, h: base + 0.5, v: 100 + (i % 97) });
    }
    const t0 = performance.now();
    const chart = ICETradingChart.createTradingChart('c', {
      legend: { show: false }, animation: { enabled: false }, xAxis: { type: 'category' }, yAxis: { position: 'right' },
      series: [{ id: 'k', type: 'candlestick', name: 'K', data, virtual: true }],
    }, { dpr: 1 });
    await chart.render();
    const buildMs = performance.now() - t0;
    const ticks = [];
    for (let k = 0; k < 20; k++) {
      const i = count + k;
      const base = 100 + Math.sin(i / 600) * 8;
      const bar = { x: 'D' + i, at: start + i * 60000, o: base, c: base + 0.1, l: base - 0.5, h: base + 0.5, v: 120 };
      const s = performance.now();
      chart.appendData('k', [bar]);
      await chart.render();
      ticks.push(performance.now() - s);
    }
    const avg = ticks.reduce((a, b) => a + b, 0) / ticks.length;
    const cv = document.getElementById('c');
    let ink = 0;
    try {
      const img = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      for (let i = 3; i < img.length; i += 4) if (img[i] > 10) ink++;
    } catch (e) { ink = -1; }
    return { count, buildMs: +buildMs.toFixed(1), tickAvgMs: +avg.toFixed(2), tickMaxMs: +Math.max(...ticks).toFixed(2), bars: chart.getOption().series[0].data ? chart.getOption().series[0].data.length : count, ink };
  }
}
window.__bench = (n) => Bench.run(n);
</script></body></html>`;

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/bench.html') {
    res.writeHead(200, { 'content-type': MIME['.html'] });
    res.end(PAGE);
    return;
  }
  const file = path.join(ROOT, urlPath);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (error) => console.error('[pageerror]', error.message));
  await page.goto(`http://127.0.0.1:${port}/bench.html`, { waitUntil: 'load' });
  const result = await page.evaluate((n) => window.__bench(n), COUNT);
  console.log(JSON.stringify(result, null, 2));
  if (!(result.ink > 2000)) process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
