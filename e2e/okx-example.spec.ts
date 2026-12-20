import { expect, test } from '@playwright/test';

/**
 * OKX 永续示例页（examples/okx-swap.html）的**确定性**端到端回归：
 * 用 Playwright 拦截 REST（`https://www.okx.com/api/v5/**`）与两条 WS
 * （`/ws/v5/business` 的 candle1m、`/ws/v5/public` 的 books5 / mark-price / funding-rate），
 * 喂 OKX v5 真实报文形状：REST 蜡烛**最新在前**（页面需反转为升序）、9 元组（成交量取 volCcy）、
 * WS `{arg, data}` 包装 + `event:subscribe` 回执、一帧多根倒序、books5 四列档位、同形的 mark/funding data[0]。
 * 覆盖：历史加载 → 当前根就地更新 → 批量帧接新根（倒序排序）→ 标记价 → 资金费率 → 盘口 → 断网 REST 降级 → 恢复重连。
 */
const STEP = 60_000;
const END = Math.floor(Date.now() / STEP) * STEP;
const INST = 'BTC-USDT-SWAP';

const round = (n: number, d = 2) => Number(n.toFixed(d));

/** OKX `/api/v5/market/candles` 的 9 元组：[ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm]。 */
const klineRow = (t: number, o: number, c: number, opts: { high?: number; low?: number; vol?: number; confirm?: string } = {}) => {
  const h = opts.high === undefined ? round(Math.max(o, c) + 12) : opts.high;
  const l = opts.low === undefined ? round(Math.min(o, c) - 10) : opts.low;
  const vol = opts.vol === undefined ? 100 : opts.vol;
  const volCcy = round(vol / 10, 4);
  return [String(t), String(o), String(h), String(l), String(c), String(vol), String(volCcy), '0', opts.confirm || '0'];
};

/** REST：最新在前（OKX 的真实顺序）。 */
const klineRowsDesc = (count: number, lastClose: number, endTime = END): any[][] => {
  const asc: any[][] = [];
  for (let i = 0; i < count; i++) {
    const t = endTime - (count - 1 - i) * STEP;
    const base = 46000 + Math.sin(i / 7) * 120 + i * 2;
    const o = round(base);
    const c = i === count - 1 ? lastClose : round(base + Math.sin(i) * 15);
    asc.push(klineRow(t, o, c, { confirm: i === count - 1 ? '0' : '1', vol: 100 + i }));
  }
  return asc.reverse();
};

const candleFrame = (rows: any[][]) => ({
  arg: { channel: 'candle1m', instId: INST },
  data: rows,
});
const markFrame = (markPx: number) => ({
  arg: { channel: 'mark-price', instId: INST },
  data: [{ instId: INST, instType: 'SWAP', markPx: String(markPx), ts: String(Date.now()) }],
});
const fundingFrame = (fundingRate: number, fundingTime: number) => ({
  arg: { channel: 'funding-rate', instId: INST },
  data: [{ instId: INST, fundingRate: String(fundingRate), fundingTime: String(fundingTime), nextFundingTime: String(fundingTime + 8 * 3600_000) }],
});
const booksFrame = (seqId: number, bids: any[], asks: any[]) => ({
  arg: { channel: 'books5', instId: INST },
  data: [{ asks, bids, instId: INST, ts: String(Date.now()), seqId }],
});

const ok = (data: any) => ({ code: '0', msg: '', data });

test.describe('OKX 永续示例页（真实报文形状 · 模拟传输）', () => {
  test('REST 历史倒序反转 + business/public 两条 WS + 断网 REST 降级 + 恢复重连', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));

    let offlinePhase = false;
    const businessSockets: any[] = [];
    const publicSockets: any[] = [];

    await page.route('https://www.okx.com/**', async (route) => {
      const url = new URL(route.request().url());
      const headers = { 'access-control-allow-origin': '*' };
      const json = async (body: any) => {
        await route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(body) });
      };
      if (url.pathname === '/api/v5/market/candles') {
        const data = offlinePhase ? klineRowsDesc(61, 46999.5, END + STEP) : klineRowsDesc(60, 46555.5);
        return json(ok(data));
      }
      if (url.pathname === '/api/v5/market/books') {
        return json(
          ok([
            {
              asks: [
                ['46555.50', '2.10', '0', '3'],
                ['46555.60', '0.40', '0', '1'],
              ],
              bids: [
                ['46555.30', '1.25', '0', '2'],
                ['46555.20', '0.80', '0', '1'],
              ],
              ts: String(Date.now()),
              seqId: offlinePhase ? 900 : 500,
            },
          ])
        );
      }
      if (url.pathname === '/api/v5/public/mark-price') {
        return json(ok([{ instId: INST, instType: 'SWAP', markPx: offlinePhase ? '47777.7' : '46666.6', ts: String(Date.now()) }]));
      }
      if (url.pathname === '/api/v5/public/funding-rate') {
        return json(
          ok([
            {
              instId: INST,
              fundingRate: offlinePhase ? '0.0002' : '0.000125',
              fundingTime: String(END + 3600_000),
              nextFundingTime: String(END + 9 * 3600_000),
            },
          ])
        );
      }
      return route.fulfill({ status: 404, headers, contentType: 'application/json', body: '{}' });
    });

    await page.routeWebSocket(/ws\.okx\.com\/ws\/v5\/business/, (ws) => {
      businessSockets.push(ws);
      ws.onMessage((raw) => {
        if (String(raw) === 'ping') {
          ws.send('pong');
          return;
        }
        const msg = JSON.parse(String(raw));
        if (msg && msg.op === 'subscribe') ws.send(JSON.stringify({ event: 'subscribe', arg: msg.args[0], connId: 'biz' }));
      });
    });
    await page.routeWebSocket(/ws\.okx\.com\/ws\/v5\/public/, (ws) => {
      publicSockets.push(ws);
      ws.onMessage((raw) => {
        if (String(raw) === 'ping') {
          ws.send('pong');
          return;
        }
        const msg = JSON.parse(String(raw));
        if (msg && msg.op === 'subscribe') ws.send(JSON.stringify({ event: 'subscribe', arg: msg.args[0], connId: 'pub' }));
      });
    });

    await page.goto('/examples/okx-swap.html', { waitUntil: 'load' });
    await page.waitForFunction(
      () => {
        const d = (window as any).__okxDemo;
        return !!d && d.stats.historyLoaded && d.states.market === 'open' && d.states.public === 'open';
      },
      null,
      { timeout: 10_000 }
    );
    await expect.poll(() => businessSockets.length, { timeout: 5_000 }).toBeGreaterThan(0);
    await expect.poll(() => publicSockets.length, { timeout: 5_000 }).toBeGreaterThan(0);

    // 历史 60 根：REST 最新在前 → 页面必须反转成升序；成交量取 volCcy（第 6 列）
    const initial = await page.evaluate(() => {
      const d = (window as any).__okxDemo;
      const k = d.chart.norm.series.find((s: any) => s.id === 'k');
      const v = d.chart.norm.series.find((s: any) => s.id === 'k__volume');
      const first = d.bars[0];
      const last = d.bars[d.bars.length - 1];
      const prev = d.bars[d.bars.length - 2];
      return {
        source: d.stats.historySource,
        bars: d.bars.length,
        kPoints: k.pointCount,
        vPoints: v.pointCount,
        firstX: first.x,
        lastX: last.x,
        prevX: prev.x,
        lastC: last.c,
        lastV: last.v,
        lastText: document.getElementById('s-last')!.textContent,
      };
    });
    expect(initial.source).toBe('okx');
    expect(initial.bars).toBe(60);
    expect(initial.kPoints).toBe(60);
    expect(initial.vPoints).toBe(60);
    expect(initial.firstX).toBe(String(END - 59 * STEP));
    expect(initial.lastX).toBe(String(END));
    expect(Number(initial.lastX)).toBeGreaterThan(Number(initial.prevX));
    expect(initial.lastC).toBe(46555.5);
    expect(initial.lastV).toBe(15.9); // vol=159 → volCcy = 15.9（不是 index 5 的 159）
    expect(initial.lastText).toBe('46,555.50');

    // 1) 当前 K 线原地更新（同 ts，confirm=0）
    businessSockets[0].send(
      JSON.stringify(candleFrame([klineRow(END, 46550, 46588.8, { high: 46600, low: 46500, vol: 200, confirm: '0' })]))
    );
    await page.waitForFunction(() => (window as any).__okxDemo.stats.wsKline >= 1);
    const updated = await page.evaluate(() => {
      const d = (window as any).__okxDemo;
      return { bars: d.bars.length, lastC: d.bars[d.bars.length - 1].c, lastV: d.bars[d.bars.length - 1].v };
    });
    expect(updated).toEqual({ bars: 60, lastC: 46588.8, lastV: 20 });

    // 2) 一帧多根且**最新在前**：解析器按时间升序重排 → 先更新旧根、再接新根
    const nextT = END + STEP;
    businessSockets[0].send(
      JSON.stringify(
        candleFrame([
          klineRow(nextT, 46588.8, 46620.2, { high: 46630, low: 46580, vol: 123, confirm: '0' }),
          klineRow(END, 46550, 46590.0, { high: 46600, low: 46500, vol: 210, confirm: '1' }),
        ])
      )
    );
    await page.waitForFunction(() => (window as any).__okxDemo.bars.length === 61);
    const appended = await page.evaluate(() => {
      const d = (window as any).__okxDemo;
      const k = d.chart.norm.series.find((s: any) => s.id === 'k');
      const v = d.chart.norm.series.find((s: any) => s.id === 'k__volume');
      return {
        lastX: d.bars[d.bars.length - 1].x,
        lastC: d.bars[d.bars.length - 1].c,
        prevC: d.bars[d.bars.length - 2].c,
        kPoints: k.pointCount,
        vPoints: v.pointCount,
      };
    });
    expect(appended).toEqual({ lastX: String(nextT), lastC: 46620.2, prevC: 46590, kPoints: 61, vPoints: 61 });

    // 3) 标记价格流
    publicSockets[0].send(JSON.stringify(markFrame(46699.9)));
    await page.waitForFunction(() => (window as any).__okxDemo.stats.markFrames >= 1);
    expect(await page.locator('#s-mark').textContent()).toBe('46,699.90');

    // 4) 资金费率流
    publicSockets[0].send(JSON.stringify(fundingFrame(0.000123, END + 3600_000)));
    await page.waitForFunction(() => (window as any).__okxDemo.stats.fundingFrames >= 1);
    expect(await page.locator('#s-funding').textContent()).toBe('0.0123%');
    expect(await page.locator('#s-next-funding').textContent()).not.toBe('-');

    // 5) 盘口 books5（四列档位，取前两列；seqId 当快照 seq）
    publicSockets[0].send(
      JSON.stringify(
        booksFrame(
          100,
          [
            ['46588.80', '1.50', '0', '2'],
            ['46588.70', '0.90', '0', '1'],
          ],
          [
            ['46588.90', '2.25', '0', '3'],
            ['46589.00', '0.60', '0', '1'],
          ]
        )
      )
    );
    publicSockets[0].send(
      JSON.stringify(
        booksFrame(
          101,
          [
            ['46588.80', '3.00', '0', '5'],
            ['46588.70', '1.50', '0', '2'],
          ],
          [
            ['46589.10', '1.10', '0', '4'],
            ['46589.20', '0.70', '0', '1'],
          ]
        )
      )
    );
    // 同帧两条快照会被 hub 按帧合并成一次通知（状态取最新 seqId=101）
    await page.waitForFunction(() => {
      const d = (window as any).__okxDemo;
      return d.stats.depthFrames >= 1 && d.lastBook && d.lastBook.seq === 101;
    });
    const book = await page.evaluate(() => {
      const d = (window as any).__okxDemo;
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

    // 6) 模拟断网 → 宽限期后 REST 降级（公共 hub 3 路：depth / mark / funding）
    offlinePhase = true;
    await page.click('#btn-offline');
    await page.waitForFunction(
      () => {
        const d = (window as any).__okxDemo;
        const fm = d.states.fallbackMarket;
        const fp = d.states.fallbackPublic;
        return !!fm && fm.active && !!fp && fp.active && d.stats.fallbackKline >= 1;
      },
      null,
      { timeout: 8_000 }
    );
    await page.waitForFunction(
      () => {
        const d = (window as any).__okxDemo;
        return d.lastBook && d.lastBook.seq === 900 && document.getElementById('s-mark')!.textContent === '47,777.70';
      },
      null,
      { timeout: 8_000 }
    );
    const fallback = await page.evaluate(() => {
      const d = (window as any).__okxDemo;
      return {
        lastC: d.bars[d.bars.length - 1].c,
        lastText: document.getElementById('s-last')!.textContent,
        markText: document.getElementById('s-mark')!.textContent,
        fundingText: document.getElementById('s-funding')!.textContent,
        states: d.states,
      };
    });
    expect(fallback.lastC).toBe(46999.5);
    expect(fallback.lastText).toBe('46,999.50');
    expect(fallback.markText).toBe('47,777.70');
    expect(fallback.fundingText).toBe('0.0200%');
    expect(fallback.states.market).toBe('reconnecting');
    expect(fallback.states.public).toBe('reconnecting');

    // 7) 恢复网络 → WS 重连、降级退出
    await page.click('#btn-online');
    await page.waitForFunction(
      () => {
        const d = (window as any).__okxDemo;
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
