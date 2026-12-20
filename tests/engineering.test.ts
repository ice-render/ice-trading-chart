import type { ICEChart } from '@damoqiongqiu/ice-chart';
import {
  applyLocale,
  createA11yDataTable,
  createHistoryPager,
  createTouchGestures,
  createTradingChart,
  getLocale,
  isRtlLocale,
  listLocales,
  messagesForLocale,
  registerLocale,
  resolveLocale,
} from '../src/index';
import type { HistoryRequest, TradingChartOption, TradingDataProvider } from '../src/index';

describe('i18n（locale 注册 / 方向 / 文案）', () => {
  it('内置 locale 解析：精确 / 前缀 / 繁体 / 未知', () => {
    expect(listLocales().map((l) => l.code)).toEqual(expect.arrayContaining(['zh', 'zh-TW', 'en', 'ja', 'ko', 'es', 'ar', 'he']));
    expect(resolveLocale('zh-CN')?.code).toBe('zh');
    expect(resolveLocale('zh_HK')?.code).toBe('zh-TW');
    expect(resolveLocale('en-GB')?.code).toBe('en');
    expect(resolveLocale('ar-EG')?.code).toBe('ar');
    expect(resolveLocale('xx-YY')).toBeNull();
    expect(isRtlLocale('ar-SA')).toBe(true);
    expect(isRtlLocale('he')).toBe(true);
    expect(isRtlLocale('zh')).toBe(false);
    expect(getLocale('JA')?.label).toBe('日本語');
  });

  it('registerLocale 扩展新语言；applyLocale 写 lang / dir', () => {
    registerLocale({ code: 'fr-FR', label: 'Français', dir: 'ltr' });
    expect(getLocale('fr-FR')?.label).toBe('Français');
    const root = document.createElement('div');
    const applied = applyLocale('ar-EG', root);
    expect(applied?.code).toBe('ar');
    expect(root.getAttribute('dir')).toBe('rtl');
    expect(root.getAttribute('lang')).toBe('ar');
    applyLocale('en', root);
    expect(root.getAttribute('dir')).toBe('ltr');
    expect(root.getAttribute('lang')).toBe('en');
    expect(() => registerLocale({} as never)).toThrow();
  });

  it('messagesForLocale：中文系走中文目录，其它回退英文', () => {
    expect(messagesForLocale('zh-CN').tooltip.open).toBe('开');
    expect(messagesForLocale('zh-TW').tooltip.open).toBe('开');
    expect(messagesForLocale('en').tooltip.open).not.toBe('开');
    expect(messagesForLocale('ja').tooltip.open).toBe(messagesForLocale('unknown').tooltip.open);
  });
});

describe('无障碍数据表（createA11yDataTable）', () => {
  let canvas: HTMLCanvasElement;
  let chart: ICEChart;
  const option: TradingChartOption = {
    legend: { show: false },
    animation: { enabled: false },
    xAxis: { type: 'category' },
    yAxis: { position: 'right' },
    volume: false,
    series: [{ id: 'k', type: 'candlestick', name: 'K', data: [{ x: 'D1', o: 10, c: 11, l: 9, h: 12 }, { x: 'D2', o: 11, c: 12, l: 10, h: 13 }] }],
  };
  beforeEach(async () => {
    canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 400;
    document.body.appendChild(canvas);
    chart = createTradingChart(canvas, option);
    await chart.render();
  });
  afterEach(() => {
    chart.destroy();
    canvas.remove();
  });

  it('渲染 table / caption / thead，refresh 不抛，destroy 摘除', () => {
    const host = document.createElement('div');
    const handle = createA11yDataTable({ chart: () => chart, container: host, caption: '行情表', maxRows: 2 });
    expect(host.querySelector('table')).toBe(handle.element);
    expect(handle.element.getAttribute('role')).toBe('table');
    expect(handle.element.querySelector('caption')?.textContent).toBe('行情表');
    expect(handle.element.querySelectorAll('thead th').length).toBeGreaterThanOrEqual(1);
    expect(handle.element.querySelectorAll('tbody tr').length).toBeLessThanOrEqual(2);
    expect(() => handle.refresh()).not.toThrow();
    handle.destroy();
    expect(host.querySelector('table')).toBeNull();
  });
});

describe('触屏手势（createTouchGestures）', () => {
  it('双指捏合与平移；抬起后重置；鼠标指针被忽略', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const pinches: Array<{ factor: number; x: number }> = [];
    const pans: Array<{ dx: number; dy: number }> = [];
    const gestures = createTouchGestures({
      element: host,
      onPinch: (factor, info) => pinches.push({ factor, x: info.centerX }),
      onPan: (dx, dy) => pans.push({ dx, dy }),
    });
    const fire = (type: string, id: number, x: number, y: number, pointerType = 'touch') => {
      const event = new Event(type, { bubbles: true, cancelable: true }) as any;
      event.pointerId = id;
      event.clientX = x;
      event.clientY = y;
      event.pointerType = pointerType;
      host.dispatchEvent(event);
    };
    // 鼠标事件不算
    fire('pointerdown', 9, 0, 0, 'mouse');
    expect(gestures.active()).toBe(0);
    expect(pinches).toEqual([]);

    fire('pointerdown', 1, 0, 0);
    fire('pointerdown', 2, 100, 0);
    expect(gestures.active()).toBe(2);
    // 第二指移到 200：距离 100→200（捏合 ×2），中点 50→100（平移 +50）
    fire('pointermove', 2, 200, 0);
    expect(pinches.length).toBe(1);
    expect(pinches[0].factor).toBeCloseTo(2, 8);
    expect(pinches[0].x).toBe(100);
    expect(pans[0]).toEqual({ dx: 50, dy: 0 });

    fire('pointerup', 1, 0, 0);
    expect(gestures.active()).toBe(1);
    fire('pointerup', 2, 200, 0);
    expect(gestures.active()).toBe(0);
    // 新的一组双指重新计基线：不会拿旧距离算比例
    pinches.length = 0;
    fire('pointerdown', 3, 0, 0);
    fire('pointerdown', 4, 50, 0);
    fire('pointermove', 4, 100, 0);
    expect(pinches.length).toBe(1);
    expect(pinches[0].factor).toBeCloseTo(2, 8);
    gestures.destroy();
    host.remove();
  });
});

describe('数据契约与历史分页器（createHistoryPager）', () => {
  function bar(x: string) {
    return { x, o: 1, c: 1, l: 1, h: 1 };
  }
  function makeProvider(pages: Record<string, { bars: any[]; hasMore?: boolean; nextBefore?: string }>) {
    const requests: HistoryRequest[] = [];
    const provider: TradingDataProvider = {
      loadHistory(request) {
        requests.push(request);
        return pages[String(request.before ?? 'INITIAL')] || { bars: [], hasMore: false };
      },
    };
    return { provider, requests };
  }

  it('首页 + 向更早翻页：去重、游标推进、无更多', async () => {
    const { provider, requests } = makeProvider({
      INITIAL: { bars: [bar('D5'), bar('D6'), bar('D7'), bar('D8')], hasMore: true, nextBefore: 'D5' },
      D5: { bars: [bar('D1'), bar('D2'), bar('D3'), bar('D4'), bar('D5')], hasMore: false },
    });
    const pager = createHistoryPager({ provider, symbol: 'SYNUSDT', interval: '5m', pageSize: 4 });
    const initial = await pager.loadInitial();
    expect(initial.map((b) => b.x)).toEqual(['D5', 'D6', 'D7', 'D8']);
    expect(pager.hasMore()).toBe(true);
    expect(pager.cursor()).toBe('D5');
    expect(requests[0]).toEqual({ symbol: 'SYNUSDT', interval: '5m', before: undefined, limit: 4 });

    const added = await pager.loadMore();
    expect(added).toBe(4); // D5 重复被去重
    expect(pager.bars().map((b) => b.x)).toEqual(['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8']);
    expect(pager.hasMore()).toBe(false);
    expect(requests[1]).toEqual({ symbol: 'SYNUSDT', interval: '5m', before: 'D5', limit: 4 });
    expect(await pager.loadMore()).toBe(0);

    pager.reset();
    expect(pager.bars()).toEqual([]);
    expect(pager.hasMore()).toBe(true);
    expect(pager.cursor()).toBeUndefined();
  });

  it('maxBars 只保留最近的一段；并发 loadMore 只发一次请求', async () => {
    let release: (() => void) | null = null;
    let calls = 0;
    const provider: TradingDataProvider = {
      async loadHistory(request) {
        calls++;
        if (request.before === undefined) {
          return { bars: [bar('D4'), bar('D5'), bar('D6'), bar('D7')], hasMore: true, nextBefore: 'D4' };
        }
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { bars: [bar('D1'), bar('D2'), bar('D3'), bar('D4')], hasMore: false };
      },
    };
    const pager = createHistoryPager({ provider, symbol: 'S', interval: '1m', pageSize: 4, maxBars: 5 });
    await pager.loadInitial();
    const first = pager.loadMore();
    expect(pager.loading()).toBe(true);
    const second = pager.loadMore(); // 正在加载：直接返回 0，不发第二次请求
    expect(await second).toBe(0);
    expect(calls).toBe(2);

    // 手动放行挂起的请求
    await Promise.resolve();
    (release as (() => void) | null)?.();
    expect(await first).toBe(3); // D4 重复被去重
    expect(pager.bars().map((b) => b.x)).toEqual(['D3', 'D4', 'D5', 'D6', 'D7']); // maxBars=5 只留最近 5 根
  });
});
