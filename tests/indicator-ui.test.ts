import {
  applyIndicatorPreset,
  captureIndicatorPreset,
  createIndicatorController,
  createIndicatorPicker,
  createLocalStoragePresetStore,
  createMemoryPresetStore,
  createPaneStack,
} from '../src/index';
import type { StorageLike, TradingChartOption } from '../src/index';

const CANDLES = [
  { x: 'D1', o: 100, c: 110, l: 95, h: 115, v: 1000 },
  { x: 'D2', o: 110, c: 105, l: 100, h: 118, v: 2000 },
  { x: 'D3', o: 105, c: 120, l: 102, h: 125, v: 4000 },
  { x: 'D4', o: 120, c: 118, l: 112, h: 126, v: 1500 },
  { x: 'D5', o: 118, c: 128, l: 116, h: 132, v: 3000 },
];

function candles() {
  return { id: 'k', type: 'candlestick', name: 'K', data: CANDLES } as any;
}

describe('指标选择器（createIndicatorPicker）', () => {
  let host: HTMLDivElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => host.remove());

  it('列出全部指标（主图 + 副图），带搜索与勾选', () => {
    const controller = createIndicatorController({ getCandles: candles });
    const changes: Array<[string, boolean]> = [];
    const picker = createIndicatorPicker({
      controller,
      container: host,
      title: '指标',
      placeholder: '搜索指标',
      onChange: (id, active) => changes.push([id, active]),
    });
    const rows = () => Array.from(host.querySelectorAll('.ice-indicator-picker-item')) as HTMLElement[];
    expect(rows().length).toBeGreaterThanOrEqual(23);
    expect(rows().find((row) => row.dataset.kind === 'pane')).toBeTruthy();
    expect(rows().every((row) => row.dataset.kind === 'overlay' || row.dataset.kind === 'pane')).toBe(true);

    const search = host.querySelector('.ice-indicator-picker-search') as HTMLInputElement;
    search.value = 'macd';
    search.dispatchEvent(new Event('input'));
    expect(rows().map((row) => row.dataset.indicator)).toEqual(['macd']);
    expect(picker.query()).toBe('macd');

    (rows()[0]).click();
    expect(controller.isActive('macd')).toBe(true);
    expect(changes[0]).toEqual(['macd', true]);
    expect((rows()[0]).dataset.ariaSelected || rows()[0].getAttribute('aria-selected')).toBe('true');

    search.value = '';
    search.dispatchEvent(new Event('input'));
    const kdj = rows().find((row) => row.dataset.indicator === 'kdj')!;
    kdj.click();
    expect(controller.isActive('kdj')).toBe(true);

    picker.destroy();
    expect(host.querySelector('.ice-indicator-picker')).toBeNull();
  });

  it('overlaysOnly 只列主图叠加；外部改状态后 refresh 跟上', () => {
    const controller = createIndicatorController({ getCandles: candles });
    const picker = createIndicatorPicker({ controller, container: host, overlaysOnly: true });
    const rows = () => Array.from(host.querySelectorAll('.ice-indicator-picker-item')) as HTMLElement[];
    expect(rows().length).toBeGreaterThan(0);
    expect(rows().every((row) => row.dataset.kind === 'overlay')).toBe(true);
    controller.add('kdj');
    controller.add('ma');
    picker.refresh();
    expect(rows().find((row) => row.dataset.indicator === 'ma')?.getAttribute('aria-selected')).toBe('true');
    picker.destroy();
  });
});

describe('指标参数模板（presets）', () => {
  it('内存 store：保存 / 同名覆盖 / 归一化 / 删除 / 清空', () => {
    const store = createMemoryPresetStore();
    expect(store.list('ma')).toEqual([]);
    const saved = store.save('ma', '短线', { periods: [5, 10] });
    expect(saved).toEqual({ name: '短线', params: { periods: [5, 10] } });
    expect(store.list('ma')).toEqual([{ name: '短线', params: { periods: [5, 10] } }]);

    store.save('ma', '短线', { periods: [7] });
    expect(store.list('ma')).toEqual([{ name: '短线', params: { periods: [7] } }]);

    // 非法值被归一化回默认
    store.save('macd', '非法', { fast: 0, slow: 30 });
    expect(store.list('macd')[0].params).toEqual({ fast: 12, slow: 30, signal: 9 });

    expect(store.save('nope', 'x', {})).toBeNull();
    expect(store.save('ma', '  ', {})).toBeNull();
    expect(store.remove('ma', '不存在')).toBe(false);
    expect(store.remove('ma', '短线')).toBe(true);
    expect(store.list('ma')).toEqual([]);
    store.save('rsi', 'a', { period: 6 });
    store.clear();
    expect(store.all()).toEqual({});
  });

  it('localStorage store 走注入后端（JSON 往返）', () => {
    const map = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
      setItem: (key, value) => void map.set(key, value),
      removeItem: (key) => void map.delete(key),
    };
    const store = createLocalStoragePresetStore('test-key', storage);
    store.save('rsi', 'fast', { period: 7 });
    expect(map.get('test-key')).toContain('"fast"');
    const again = createLocalStoragePresetStore('test-key', storage);
    expect(again.list('rsi')).toEqual([{ name: 'fast', params: { period: 7 } }]);
  });

  it('capture / apply：把当前参数存成模板，套到另一个实例上', () => {
    const controller = createIndicatorController({ getCandles: candles });
    const store = createMemoryPresetStore();
    const first = controller.add('boll')!;
    controller.setParams(first.uid, { period: 30, multiplier: 2.5 });
    const preset = captureIndicatorPreset(controller, first.uid, '宽轨', store)!;
    expect(preset.params).toEqual({ period: 30, multiplier: 2.5 });

    const second = controller.add('boll')!;
    applyIndicatorPreset(controller, second.uid, preset);
    expect(controller.getParams(second.uid)).toEqual({ period: 30, multiplier: 2.5 });
  });
});

describe('PaneStack.setPaneWeight', () => {
  it('调整权重后两块 pane 高度按新权重分配；未知 id 返回 false', async () => {
    const host = document.createElement('div');
    host.style.width = '800px';
    document.body.appendChild(host);
    const barOption = (id: string): TradingChartOption => ({
      legend: { show: false },
      animation: { enabled: false },
      xAxis: { type: 'category' },
      yAxis: { position: 'right' },
      series: [{ id, type: 'bar', data: CANDLES.map((row) => ({ x: row.x, y: row.v })) }],
    });
    const stack = createPaneStack(
      host,
      [
        { id: 'price', primary: true, weight: 2, option: { ...barOption('k'), series: [{ id: 'k', type: 'candlestick', data: CANDLES }] } as any },
        { id: 'indicator', weight: 1, option: barOption('ind') },
      ],
      { height: 600, gap: 0 }
    );
    for (const chart of stack.charts) await chart.render();
    const heightOf = (id: string) => parseFloat((stack.holderOf(id) as HTMLElement).style.height);
    expect(heightOf('price')).toBeGreaterThan(heightOf('indicator'));

    expect(stack.setPaneWeight('indicator', 3)).toBe(true);
    expect(heightOf('indicator')).toBeGreaterThan(heightOf('price'));
    expect(stack.setPaneWeight('nope', 1)).toBe(false);
    stack.destroy();
    host.remove();
  });
});
