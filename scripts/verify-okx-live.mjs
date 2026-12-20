#!/usr/bin/env node
/**
 * 真实行情验证（OKX v5 公共接口 · BTC-USDT-SWAP 永续 · 1m）：
 *   node scripts/verify-okx-live.mjs [截图路径]
 *
 * Playwright Chromium 打开 `examples/okx-swap.html`，真实连接：
 *   - REST 历史 K 线：GET https://www.okx.com/api/v5/market/candles
 *   - 业务 WS：wss://ws.okx.com/ws/v5/business（candle1m）
 *   - 公共 WS：wss://ws.okx.com/ws/v5/public（books5 / mark-price / funding-rate）
 * 断言：历史加载、WS K 线 / 盘口 / 标记价格 / 资金费率到位、图表与盘口 DOM 有数据；
 *       模拟断网（window offline）→ REST 降级激活并回写；恢复网络（window online）→ WS 重连、降级退出。
 * 联网观测脚本，不是门禁。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOT = process.argv[2] || '/tmp/okx-live.png';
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
  const file = path.join(ROOT, urlPath === '/' ? '/examples/okx-swap.html' : urlPath);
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

  await page.goto(`http://127.0.0.1:${port}/examples/okx-swap.html`, { waitUntil: 'load', timeout: 30000 });

  await page.waitForFunction(
    () => {
      const d = window.__okxDemo;
      return (
        !!d &&
        d.stats.historyLoaded &&
        d.stats.historySource === 'okx' &&
        d.stats.wsKline >= 2 &&
        d.stats.depthFrames >= 2 &&
        d.stats.markFrames >= 1
      );
    },
    null,
    { timeout: 30000 }
  );

  const live = await page.evaluate(() => {
    const d = window.__okxDemo;
    const kSeries = d.chart.norm.series.find((s) => s.id === 'k');
    const vSeries = d.chart.norm.series.find((s) => s.id === 'k__volume');
    const last = d.bars[d.bars.length - 1];
    const prev = d.bars[d.bars.length - 2];
    const rows = document.querySelectorAll('#order-book .ice-book-row').length;
    return {
      bars: d.bars.length,
      chartPointCount: kSeries ? kSeries.pointCount : -1,
      volumePointCount: vSeries ? vSeries.pointCount : -1,
      lastBar: last,
      prevBar: prev,
      lastPriceText: (document.getElementById('s-last') || {}).textContent,
      markPriceText: (document.getElementById('s-mark') || {}).textContent,
      fundingText: (document.getElementById('s-funding') || {}).textContent,
      nextFundingText: (document.getElementById('s-next-funding') || {}).textContent,
      historyText: (document.getElementById('s-history') || {}).textContent,
      ticksText: (document.getElementById('s-ticks') || {}).textContent,
      states: d.states,
      stats: d.stats,
      bestBid: d.lastBook.bids[0] || null,
      bestAsk: d.lastBook.asks[0] || null,
      bookSeq: d.lastBook.seq,
      bookRows: rows,
      market: d.market,
    };
  });

  if (!live || live.bars < 250) fail(`历史 K 线不足：${live && live.bars}`);
  if (!live.lastBar || !(Number(live.lastBar.c) > 0)) fail('最新 K 线没有有效收盘价');
  if (!live.prevBar || Number(live.prevBar.at) >= Number(live.lastBar.at)) fail('历史 K 线未按时间升序排列（REST 倒序未反转）');
  if (live.chartPointCount !== live.bars) fail(`图表 K 线点数与页面模型不一致：${live.chartPointCount} vs ${live.bars}`);
  if (live.volumePointCount !== live.bars) fail(`量柱点数不一致：${live.volumePointCount} vs ${live.bars}`);
  if (live.states.market !== 'open' || live.states.public !== 'open') fail(`WS 未连上：${live.states.market}/${live.states.public}`);
  if (!live.bestBid || !live.bestAsk) fail('盘口没有买卖档');
  if (live.bookRows < 8) fail(`盘口 DOM 行数不足：${live.bookRows}`);
  if (!live.markPriceText || live.markPriceText === '-') fail('标记价格没有显示');
  if (!live.fundingText || live.fundingText === '-') fail('资金费率没有显示');

  await page.screenshot({ path: SHOT, fullPage: true });

  await page.click('#btn-offline');
  await page.waitForFunction(
    () => {
      const d = window.__okxDemo;
      const fm = d.states.fallbackMarket;
      const fp = d.states.fallbackPublic;
      return !!fm && fm.active && !!fp && fp.active && d.stats.fallbackKline >= 1;
    },
    null,
    { timeout: 12000 }
  );
  const fallback = await page.evaluate(() => {
    const d = window.__okxDemo;
    return {
      states: d.states,
      stats: { ...d.stats },
      lastPriceText: (document.getElementById('s-last') || {}).textContent,
      markPriceText: (document.getElementById('s-mark') || {}).textContent,
      fundingText: (document.getElementById('s-funding') || {}).textContent,
      ticksText: (document.getElementById('s-ticks') || {}).textContent,
      bestBid: d.lastBook.bids[0] || null,
      bestAsk: d.lastBook.asks[0] || null,
    };
  });

  await page.click('#btn-online');
  await page.waitForFunction(
    () => {
      const d = window.__okxDemo;
      const fm = d.states.fallbackMarket;
      const fp = d.states.fallbackPublic;
      return d.states.market === 'open' && d.states.public === 'open' && (!fm || !fm.active) && (!fp || !fp.active);
    },
    null,
    { timeout: 15000 }
  );
  await page.waitForTimeout(1200);
  const recovered = await page.evaluate(() => {
    const d = window.__okxDemo;
    return {
      states: d.states,
      stats: { ...d.stats },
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
  if (recovered.states.market !== 'open') fail('恢复网络后 K 线 WS 未重连');
} catch (error) {
  fail(error && error.stack ? error.stack : String(error));
  summary = summary || { ok: false, error: String(error && error.message ? error.message : error) };
} finally {
  await browser.close();
  server.close();
}
console.log(JSON.stringify(summary, null, 2));
if (process.exitCode) process.exit(process.exitCode);
