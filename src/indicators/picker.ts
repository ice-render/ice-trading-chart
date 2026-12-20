import type { IndicatorController } from './controller';
import { listIndicators } from './registry';
import './builtin';

/**
 * 指标选择器面板（搜索 / 分组 / 勾选开关）。
 *
 * 与工具条「指标」下拉同一数据源（注册表 + 控制器状态）；工具条那层只列主图叠加，
 * 这个面板可以同时列副图指标（点击 = 添加 / 隐藏一份默认实例）。
 */
export interface IndicatorPickerOptions {
  controller: IndicatorController;
  /** 挂载容器；不给则只创建元素，由调用方自己 append。 */
  container?: HTMLElement;
  /** 是否列出副图指标，默认 true。 */
  includePanes?: boolean;
  /** 只列主图叠加（优先于 includePanes）。 */
  overlaysOnly?: boolean;
  /** 面板标题（不给不渲染标题行）。 */
  title?: string;
  /** 搜索框占位文字。 */
  placeholder?: string;
  /** 任何开关变化后回调（纯通知，状态本身从 controller 读）。 */
  onChange?: (id: string, active: boolean) => void;
}

export interface IndicatorPicker {
  readonly element: HTMLElement;
  /** 搜索词变化 / 外部改了 controller 后调（不重建输入框焦点）。 */
  refresh(): void;
  /** 当前搜索词。 */
  query(): string;
  setQuery(text: string): void;
  destroy(): void;
}

export function createIndicatorPicker(options: IndicatorPickerOptions): IndicatorPicker {
  const { controller } = options;
  const root = document.createElement('div');
  root.className = 'ice-indicator-picker';

  if (options.title) {
    const header = document.createElement('div');
    header.className = 'ice-indicator-picker-title';
    header.textContent = options.title;
    root.appendChild(header);
  }

  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'ice-indicator-picker-search';
  search.placeholder = options.placeholder || '';
  search.setAttribute('aria-label', options.placeholder || 'search indicators');
  root.appendChild(search);

  const list = document.createElement('div');
  list.className = 'ice-indicator-picker-list';
  list.setAttribute('role', 'listbox');
  root.appendChild(list);

  let text = '';
  let unsubscribe: (() => void) | null = null;
  let active = false;

  const matches = () => {
    const needle = text.trim().toLowerCase();
    const includePanes = options.overlaysOnly ? false : options.includePanes !== false;
    return listIndicators().filter((descriptor) => {
      if (!includePanes && descriptor.kind !== 'overlay') return false;
      if (!needle) return true;
      return descriptor.id.toLowerCase().includes(needle) || descriptor.title.toLowerCase().includes(needle);
    });
  };

  const render = () => {
    if (!active) return;
    const items = matches();
    list.innerHTML = '';
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'ice-indicator-picker-empty';
      empty.textContent = '—';
      list.appendChild(empty);
      return;
    }
    for (const descriptor of items) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'ice-indicator-picker-item';
      row.setAttribute('role', 'option');
      row.setAttribute('data-indicator', descriptor.id);
      row.setAttribute('data-kind', descriptor.kind);
      const on = controller.isActive(descriptor.id);
      row.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) row.classList.add('on');
      const name = document.createElement('span');
      name.className = 'ice-indicator-picker-name';
      name.textContent = descriptor.title;
      const meta = document.createElement('span');
      meta.className = 'ice-indicator-picker-meta';
      meta.textContent = descriptor.kind === 'overlay' ? '主图' : '副图';
      row.append(name, meta);
      row.addEventListener('click', () => {
        const next = controller.toggle(descriptor.id);
        if (options.onChange) options.onChange(descriptor.id, next);
        render();
      });
      list.appendChild(row);
    }
  };

  const onInput = () => {
    text = search.value;
    render();
  };
  search.addEventListener('input', onInput);

  const picker: IndicatorPicker = {
    element: root,
    refresh() {
      render();
    },
    query: () => text,
    setQuery(next: string) {
      text = next;
      search.value = next;
      render();
    },
    destroy() {
      search.removeEventListener('input', onInput);
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };

  if (options.container) {
    options.container.appendChild(root);
    active = true;
    unsubscribe = controller.subscribe(() => render());
    render();
    // 容器里已经有元素了，才算「已挂载」；否则 refresh 时不画（等调用方 append 后再 refresh）
    const originalRefresh = picker.refresh;
    picker.refresh = () => {
      active = true;
      if (!unsubscribe) unsubscribe = controller.subscribe(() => render());
      originalRefresh();
    };
  } else {
    picker.refresh = () => {
      active = true;
      if (!unsubscribe) unsubscribe = controller.subscribe(() => render());
      render();
    };
  }

  return picker;
}
