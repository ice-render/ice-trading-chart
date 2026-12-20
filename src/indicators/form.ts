import { resolveIndicatorParams } from './controller';
import type { IndicatorDescriptor, IndicatorParams } from './types';

/**
 * 按描述符的参数表自动生成参数表单（周期 / 倍数 / 下拉 / 开关）。
 *
 * 表单只在 `change`（失焦 / 回车）时回调 —— 每敲一个字符重建一次图表太浪费，
 * 与示例页指标面板同一约定。
 */
export function createIndicatorSettingsForm(
  descriptor: IndicatorDescriptor,
  values: IndicatorParams | undefined,
  onChange: (params: IndicatorParams) => void,
  options: { className?: string } = {}
): HTMLFormElement {
  const form = document.createElement('form');
  form.className = options.className || 'ice-indicator-settings';
  form.noValidate = true;
  let current = resolveIndicatorParams(descriptor, values);

  const commit = (id: string, raw: unknown) => {
    const next = resolveIndicatorParams(descriptor, { [id]: raw as never }, current);
    const changed = JSON.stringify(next) !== JSON.stringify(current);
    current = next;
    if (changed) onChange(resolveIndicatorParams(descriptor, undefined, current));
  };

  for (const spec of descriptor.params) {
    const row = document.createElement('div');
    row.className = 'ice-indicator-field';
    row.setAttribute('data-param', spec.id);

    const label = document.createElement('label');
    const caption = document.createElement('span');
    caption.className = 'ice-indicator-field-label';
    caption.textContent = spec.label;
    label.appendChild(caption);

    const value = current[spec.id];

    if (spec.type === 'boolean') {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = !!value;
      input.setAttribute('data-param-input', 'true');
      input.addEventListener('change', () => commit(spec.id, input.checked));
      label.appendChild(input);
    } else if (spec.type === 'select') {
      const select = document.createElement('select');
      select.setAttribute('data-param-input', 'true');
      for (const option of spec.options || []) {
        const node = document.createElement('option');
        node.value = option.value;
        node.textContent = option.label;
        if (String(value) === option.value) node.selected = true;
        select.appendChild(node);
      }
      select.addEventListener('change', () => commit(spec.id, select.value));
      label.appendChild(select);
    } else {
      const input = document.createElement('input');
      input.setAttribute('data-param-input', 'true');
      if (spec.type === 'numbers') {
        input.type = 'text';
        input.value = Array.isArray(value) ? value.join(',') : String(value);
        input.placeholder = '如 7,25,99';
      } else {
        input.type = 'number';
        input.value = String(value);
        if (spec.min !== undefined) input.min = String(spec.min);
        if (spec.max !== undefined) input.max = String(spec.max);
        input.step = String(spec.step !== undefined ? spec.step : spec.integer ? 1 : 'any');
      }
      input.addEventListener('change', () => {
        const raw = spec.type === 'numbers' ? input.value : Number(input.value);
        commit(spec.id, raw);
        // 非法输入被归一化回旧值时，把输入框同步回去
        const normalized = current[spec.id];
        input.value = Array.isArray(normalized) ? normalized.join(',') : String(normalized);
      });
      label.appendChild(input);
    }

    row.appendChild(label);
    form.appendChild(row);
  }

  form.addEventListener('submit', (event) => event.preventDefault());
  return form;
}
