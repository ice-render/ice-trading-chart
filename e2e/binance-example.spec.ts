import { expect, test } from '@playwright/test';

/**
 * Binance 合约示例页（examples/binance-futures.html）的**确定性**端到端回归：
 * 用 Playwright 拦截 REST（`page.route`）与两条 WS（`page.routeWebSocket`），
 * 喂**真实 Binance 报文形状**（market 流的 kline / markPriceUpdate 包装帧、public 流的
 * depthUpdate 快照帧、REST 12 元组 K 线、REST 盘口 + premiumIndex），把
 * 「历史加载 → 实时 K 线更新/接新根 → 标记价 → 盘口 → 断网 REST 降级 → 恢复 WS」整条链路跑一遍。
 *
 * 真实联网的观测脚本另见 `scripts/verify-binance-live.mjs`（非门禁）。
 */
const STEP = 60_000;
const END = Math.floor(Date.now() / STEP) * STEP;
const SYMBOL = 'BTCUSDT';

const round = (n: number, d = 2) => Number(n.toFixed(d));

/** Binance REST `/fapi/v1/klines` 的 12 元组（真实字段顺序）。 */
const klineRows = (count: number, lastClose: number, endTime = END): any[][] => {
  const rows: any[][] = [];
  for (let i = 0; i < count; i++) {
    const t = endTime - (count - 1 - i) * STEP;
    const base = 46000 + Math.sin(i / 7) * 120 + i * 2;
    const o = round(base);
    const c = i === count - 1 ? lastClose : round(base + Math.sin(i) * 15);
    const h = round(Math.max(o, c) + 12);
    const l = round(Math.min(o, c) - 10);
    rows.push([t, String(o), String(h), String(l), String(c), String(100 + (i % 50)), t + STEP - 1, '0', 0, '0', '0', '0']);
  }
  return rows;
};

const klineFrame = (t: number, o: number, c: number, h: number, l: number, v: number, closed = false) => ({
  stream: `btcusdt@kline_1m`,
  data: {
    e: 'kline',
    E: Date.now(),
    s: SYMBOL,
    k: {
      t,
      T: t + STEP - 1,
      s: SYMBOL,
      i: '1m',
      f: 1,
      L: 2,
      o: String(o),
      c: String(c),
      h: String(h),
      l: String(l),
      v: String(v),
      n: 2,
      x: closed,
      q: '0',
      V: '0',
      Q: '0',
      B: '0',
    },
  },
});

const markFrame = (markPrice: number, indexPrice = 46600.5, fundingRate = 0.0001) => ({
  stream: 'btcusdt@markPrice@1s',
  data: {
    e: 'markPriceUpdate',
    E: Date.now(),
    s: SYMBOL,
    p: String(markPrice),
    ap: String(markPrice),
    P: String(markPrice),
    i: String(indexPrice),
    r: String(fundingRate),
    T: END + 3600_000,
    st: 1,
  },
});

/** Binance public 流 `depth20@100ms`：每条都带完整 20 档（这里给 3 档即可）。 */
const depthFrame = (u: number, bids: any[], asks: any[]) => ({
  stream: 'btcusdt@depth20@100ms',
  data: {
    e: 'depthUpdate',
    E: Date.now(),
    T: Date.now(),
    s: SYMBOL,
    ps: SYMBOL,
    U: u - 5,
    u,
    pu: u - 6,
    b: bids,
    a: asks,
    st: 1,
  },
});

test.describe('Binance 合约示例页（真实报文形状 · 模拟传输）', () => {
  test('REST 历史 + 两条公共 WS + 断网 REST 降级 + 恢复重连', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));

    let offlinePhase = false;
    const marketSockets: any[] = [];
    const publicSockets: any[] = [];

    // ---- REST（历史 / 降级回源）
    await page.route('https://fapi.binance.com/**', async (route) => {
      const url = new URL(route.request().url());
      const headers = { 'access-control-allow-origin': '*' };
      if (url.pathname === '/fapi/v1/klines') {
        // 降级回源时 REST 跟上实时进度（最后一根就是刚追加的那一分钟）
        const rows = offlinePhase ? klineRows(61, 46999.5, END + STEP) : klineRows(60, 46555.5);
        await route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(rows) });
        return;
      }
      if (url.pathname === '/fapi/v1/depth') {
        const seq = offlinePhase ? 900 : 500;
        const bids = [
          ['46555.30', '1.250'],
          ['46555.20', '0.800'],
        ];
        const asks = [
          ['46555.50', '2.100'],
          ['46555.60', '0.400'],
        ];
        await route.fulfill({
          status: 200,
          headers,
          contentType: 'application/json',
          body: JSON.stringify({ lastUpdateId: seq, E: Date.now(), T: Date.now(), bids, asks }),
        });
        return;
      }
      if (url.pathname === '/fapi/v1/premiumIndex') {
        await route.fulfill({
          status: 200,
          headers,
          contentType: 'application/json',
          body: JSON.stringify({
            symbol: SYMBOL,
            markPrice: offlinePhase ? '47777.70000000' : '46666.60000000',
            indexPrice: '46650.10000000',
            lastFundingRate: '0.00012500',
            nextFundingTime: END + 3600_000,
            time: Date.now(),
          }),
        });
        return;
      }
      await route.fulfill({ status: 404, headers, contentType: 'application/json', body: '{}' });
    });

    // ---- 两条 WS：market（kline/markPrice）与 public（depth20）
    await page.routeWebSocket(/fstream\.binance\.com\/market\/stream/, (ws) => {
      marketSockets.push(ws);
      ws.onMessage((raw) => {
        const msg = JSON.parse(String(raw));
        if (msg && msg.method === 'SUBSCRIBE') ws.send(JSON.stringify({ result: null, id: msg.id }));
      });
    });
    await page.routeWebSocket(/fstream\.binance\.com\/public\/stream/, (ws) => {
      publicSockets.push(ws);
      ws.onMessage((raw) => {
        const msg = JSON.parse(String(raw));
        if (msg && msg.method === 'SUBSCRIBE') ws.send(JSON.stringify({ result: null, id: msg.id }));
      });
    });

    await page.goto('/examples/binance-futures.html', { waitUntil: 'load' });
    await page.waitForFunction(
      () => {
        const d = (window as any).__binanceDemo;
        return !!d && d.stats.historyLoaded && d.states.market === 'open' && d.states.public === 'open';
      },
      null,
      { timeout: 10_000 }
    );
    await expect.poll(() => marketSockets.length, { timeout: 5_000 }).toBeGreaterThan(0);
    await expect.poll(() => publicSockets.length, { timeout: 5_000 }).toBeGreaterThan(0);

    // 历史 60 根已进图表（K 线 + 自动量柱各 60 点）
    const initial = await page.evaluate(() => {
      const d = (window as any).__binanceDemo;
      const k = d.chart.norm.series.find((s: any) => s.id === 'k');
      const v = d.chart.norm.series.find((s: any) => s.id === 'k__volume');
      return {
        source: d.stats.historySource,
        bars: d.bars.length,
        kPoints: k.pointCount,
        vPoints: v.pointCount,
        last: d.bars[d.bars.length - 1],
        lastText: document.getElementById('s-last')!.textContent,
      };
    });
    expect(initial.source).toBe('binance');
    expect(initial.bars).toBe(60);
    expect(initial.kPoints).toBe(60);
    expect(initial.vPoints).toBe(60);
    expect(initial.last.c).toBe(46555.5);
    expect(initial.lastText).toBe('46,555.50');

    // 1) 当前 K 线就地更新（同一根 t，新高新收）→ 根数不变、图表同步
    marketSockets[0].send(
      JSON.stringify(klineFrame(initial.last.x, initial.last.o, 46588.8, 46600, 46500, 77.7))
    );
    await page.waitForFunction(() => (window as any).__binanceDemo.stats.wsKline >= 1);
    const updated = await page.evaluate(() => {
      const d = (window as any).__binanceDemo;
      const k = d.chart.norm.series.find((s: any) => s.id === 'k');
      return { bars: d.bars.length, last: d.bars[d.bars.length - 1], kPoints: k.pointCount, lastText: document.getElementById('s-last')!.textContent };
    });
    expect(updated.bars).toBe(60);
    expect(updated.kPoints).toBe(60);
    expect(updated.last.c).toBe(46588.8);
    expect(updated.last.h).toBe(46600);
    expect(updated.lastText).toBe('46,588.80');

    // 2) 新的一分钟：追加一根（CandleStream append + 图表多一根，量柱也跟着长）
    const nextT = Number(initial.last.x) + STEP;
    marketSockets[0].send(JSON.stringify(klineFrame(nextT, 46588.8, 46620.2, 46630, 46580, 12.3)));
    await page.waitForFunction(() => (window as any).__binanceDemo.bars.length === 61);
    const appended = await page.evaluate(() => {
      const d = (window as any).__binanceDemo;
      const k = d.chart.norm.series.find((s: any) => s.id === 'k');
      const v = d.chart.norm.series.find((s: any) => s.id === 'k__volume');
      const last = d.bars[d.bars.length - 1];
      return { lastX: last.x, lastC: last.c, kPoints: k.pointCount, vPoints: v.pointCount };
    });
    expect(appended).toEqual({ lastX: String(nextT), lastC: 46620.2, kPoints: 61, vPoints: 61 });

    // 3) 标记价格流（markPriceUpdate）
    marketSockets[0].send(JSON.stringify(markFrame(46699.9)));
    await page.waitForFunction(() => (window as any).__binanceDemo.stats.wsMark >= 1);
    const markText = await page.locator('#s-mark').textContent();
    expect(markText).toBe('46,699.90');

    // 4) 盘口：两条 depth20 快照帧，store 取最新一条
    publicSockets[0].send(
      JSON.stringify(
        depthFrame(100, [
          ['46588.70', '1.500'],
          ['46588.60', '0.900'],
        ], [
          ['46588.90', '2.250'],
          ['46589.00', '0.600'],
        ])
      )
    );
    publicSockets[0].send(
      JSON.stringify(
        depthFrame(101, [
          ['46588.80', '3.000'],
          ['46588.70', '1.500'],
        ], [
          ['46589.10', '1.100'],
          ['46589.20', '0.700'],
        ])
      )
    );
    // 同一帧内两条 depth 快照会被 hub 按帧合并成一次通知（状态取最新一条）
    await page.waitForFunction(() => {
      const d = (window as any).__binanceDemo;
      return d.stats.depthFrames >= 1 && d.lastBook && d.lastBook.seq === 101;
    });
    const book = await page.evaluate(() => {
      const d = (window as any).__binanceDemo;
      return {
        seq: d.lastBook.seq,
        bestBid: d.lastBook.bids[0],
        bestAsk: d.lastBook.asks[0],
        rows: document.querySelectorAll('#order-book .ice-book-row').length,
        seqText: document.getElementById('s-book-seq')!.textContent,
      };
    });
    expect(book.seq).toBe(101);
    expect(book.bestBid).toEqual({ price: 46588.8, size: 3 });
    expect(book.bestAsk).toEqual({ price: 46589.1, size: 1.1 });
    expect(book.rows).toBeGreaterThan(0);
    expect(book.seqText).toBe('seq 101');

    // 5) 模拟断网（window offline）→ 宽限期后自动进入 REST 降级并回写数据
    offlinePhase = true;
    await page.click('#btn-offline');
    await page.waitForFunction(
      () => {
        const d = (window as any).__binanceDemo;
        return !!d && !!d.states.fallbackMarket && d.states.fallbackMarket.active && d.stats.fallbackKline >= 1;
      },
      null,
      { timeout: 8_000 }
    );
    await page.waitForFunction(
      () => {
        const d = (window as any).__binanceDemo;
        return !!d && !!d.states.fallbackPublic && d.states.fallbackPublic.active;
      },
      null,
      { timeout: 8_000 }
    );
    const fallback = await page.evaluate(() => {
      const d = (window as any).__binanceDemo;
      return {
        lastC: d.bars[d.bars.length - 1].c,
        markText: document.getElementById('s-mark')!.textContent,
        fallbackKline: d.stats.fallbackKline,
        states: d.states,
      };
    });
    // REST 轮询把 K 线收盘改成 46999.5、标记价改成 47777.7
    expect(fallback.lastC).toBe(46999.5);
    expect(fallback.markText).toBe('47,777.70');
    expect(fallback.states.market).toBe('reconnecting');

    // 6) 恢复网络（window online）→ WS 重连成功、降级退出
    await page.click('#btn-online');
    await page.waitForFunction(
      () => {
        const d = (window as any).__binanceDemo;
        const fm = d.states.fallbackMarket;
        const fp = d.states.fallbackPublic;
        return d.states.market === 'open' && d.states.public === 'open' && (!fm || !fm.active) && (!fp || !fp.active);
      },
      null,
      { timeout: 8_000 }
    );

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
