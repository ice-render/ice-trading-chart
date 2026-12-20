#!/usr/bin/env node
/**
 * 真实行情验证（Binance USDⓈ-M 公共行情 · BTCUSDT 永续 · 1m）：
 *   node scripts/verify-binance-live.mjs [截图路径]
 *
 * 用 Playwright Chromium 打开 `examples/binance-futures.html`，真实连接：
 *   - REST 历史 K 线：GET https://fapi.binance.com/fapi/v1/klines
 *   - 行情 WS：wss://fstream.binance.com/market/stream（kline / markPrice@1s）
 *   - 盘口 WS：wss://fstream.binance.com/public/stream（depth20@100ms）
 * 断言：历史加载、WS K 线/标记价格/盘口都到位，图表与盘口 DOM 真的有数据；
 *       然后模拟断网（window offline）→ 观察 REST 降级（fallback 激活、轮询写回），
 *       再恢复网络（window online）→ 观察 WS 重连、降级退出。
 *
 * 这是联网观测脚本，不是门禁（真实网络不可达时会失败并说明原因）。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOT = process.argv[2] || '/tmp/binance-live.png';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const file = path.join(ROOT, urlPath === '/' ? '/examples/binance-futures.html' : urlPath);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

const fail = (message) => {
  console.error('FAIL:', message);
  process.exitCode = 1;
};

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const browser = await chromium.launch({ headless: true });
let summary = null;
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const consoleErrors = [];
  const pageErrors = [];
  const badResponses = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`);
  });

  await page.goto(`http://127.0.0.1:${port}/examples/binance-futures.html`, { waitUntil: 'load', timeout: 30000 });

  // 1) 等真实历史 + 三类实时数据到位（K 线 250ms 推、标记价 1s、盘口 100ms）
  await page.waitForFunction(
    () => {
      const d = window.__binanceDemo;
      return (
        !!d &&
        d.stats.historyLoaded &&
        d.stats.historySource === 'binance' &&
        d.stats.wsKline >= 2 &&
        d.stats.wsMark >= 1 &&
        d.stats.depthFrames >= 2
      );
    },
    null,
    { timeout: 30000 }
  );

  const live = await page.evaluate(() => {
    const d = window.__binanceDemo;
    const kSeries = d.chart.norm.series.find((s) => s.id === 'k');
    const vSeries = d.chart.norm.series.find((s) => s.id === 'k__volume');
    const last = d.bars[d.bars.length - 1];
    const prev = d.bars[d.bars.length - 2];
    const bestBid = d.lastBook.bids[0] || null;
    const bestAsk = d.lastBook.asks[0] || null;
    const rows = document.querySelectorAll('#order-book .ice-book-row').length;
    return {
      bars: d.bars.length,
      chartPointCount: kSeries ? kSeries.pointCount : -1,
      volumePointCount: vSeries ? vSeries.pointCount : -1,
      lastBar: last,
      prevBar: prev,
      lastPriceText: (document.getElementById('s-last') || {}).textContent,
      markPriceText: (document.getElementById('s-mark') || {}).textContent,
      historyText: (document.getElementById('s-history') || {}).textContent,
      ticksText: (document.getElementById('s-ticks') || {}).textContent,
      states: d.states,
      stats: d.stats,
      bestBid,
      bestAsk,
      bookSeq: d.lastBook.seq,
      bookRows: rows,
      market: d.market,
    };
  });

  if (!live || live.bars < 200) fail(`历史 K 线不足：${live && live.bars}`);
  if (!live.lastBar || !(Number(live.lastBar.c) > 0)) fail('最新 K 线没有有效收盘价');
  if (live.chartPointCount !== live.bars) fail(`图表 K 线点数与页面模型不一致：${live.chartPointCount} vs ${live.bars}`);
  if (live.states.market !== 'open' || live.states.public !== 'open') fail(`WS 未连上：${live.states.market}/${live.states.public}`);
  if (!live.bestBid || !live.bestAsk) fail('盘口没有买卖档');
  if (live.bookRows < 20) fail(`盘口 DOM 行数不足：${live.bookRows}`);
  if (!live.markPriceText || live.markPriceText === '-') fail('标记价格没有显示');

  await page.screenshot({ path: SHOT, fullPage: true });

  // 2) 模拟断网 → 应进入 REST 降级并轮询回写
  await page.click('#btn-offline');
  await page.waitForFunction(
    () => {
      const d = window.__binanceDemo;
      const fm = d.states.fallbackMarket;
      const fp = d.states.fallbackPublic;
      return !!fm && fm.active && !!fp && fp.active && d.stats.fallbackKline >= 1;
    },
    null,
    { timeout: 12000 }
  );
  const fallback = await page.evaluate(() => {
    const d = window.__binanceDemo;
    return {
      states: d.states,
      stats: { ...d.stats },
      fallbackMarket: d.states.fallbackMarket,
      fallbackPublic: d.states.fallbackPublic,
      lastPriceText: (document.getElementById('s-last') || {}).textContent,
      ticksText: (document.getElementById('s-ticks') || {}).textContent,
      bars: d.bars.length,
      bestBid: d.lastBook.bids[0] || null,
      bestAsk: d.lastBook.asks[0] || null,
    };
  });

  // 3) 恢复网络 → WS 应重连成功，降级退出
  await page.click('#btn-online');
  await page.waitForFunction(
    () => {
      const d = window.__binanceDemo;
      const fm = d.states.fallbackMarket;
      const fp = d.states.fallbackPublic;
      return d.states.market === 'open' && d.states.public === 'open' && (!fm || !fm.active) && (!fp || !fp.active);
    },
    null,
    { timeout: 15000 }
  );
  await page.waitForTimeout(1200);
  const recovered = await page.evaluate(() => {
    const d = window.__binanceDemo;
    return {
      states: d.states,
      stats: { ...d.stats },
      bars: d.bars.length,
      lastPriceText: (document.getElementById('s-last') || {}).textContent,
    };
  });
  await page.screenshot({ path: SHOT.replace(/\.png$/i, '-recovered.png'), fullPage: true });

  summary = { ok: true, live, fallback, recovered, consoleErrors, pageErrors, badResponses, screenshot: SHOT };
  if (consoleErrors.length) fail(`console error: ${consoleErrors.join(' | ')}`);
  if (pageErrors.length) fail(`pageerror: ${pageErrors.join(' | ')}`);
  if (badResponses.length) fail(`HTTP >=400: ${badResponses.join(' | ')}`);
  if (!fallback.states.fallbackMarket || !fallback.states.fallbackMarket.active) fail('断网后未进入 REST 降级');
  if (!(fallback.stats.fallbackKline >= 1)) fail('REST 降级没有写回 K 线');
  if (recovered.states.market !== 'open') fail('恢复网络后行情 WS 未重连');
} catch (error) {
  fail(error && error.stack ? error.stack : String(error));
  summary = summary || { ok: false, error: String(error && error.message ? error.message : error) };
} finally {
  await browser.close();
  server.close();
}
console.log(JSON.stringify(summary, null, 2));
if (process.exitCode) process.exit(process.exitCode);
