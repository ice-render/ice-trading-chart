import type { ICEChart } from '@damoqiongqiu/ice-chart';
import type { DataTable } from '@damoqiongqiu/ice-chart';

/**
 * 无障碍辅助：把图表的数据表（上游 `getDataTable()`）渲染成真实的 `<table>`，
 * 供屏幕阅读器 / 键盘用户读取当前数据。
 */
export interface A11yDataTableOptions {
  chart: () => ICEChart | null;
  /** 挂载容器；不给就只创建元素，由调用方 append。 */
  container?: HTMLElement;
  /** 表格标题（不给用上游 caption）。 */
  caption?: string;
  /** 最多渲染多少行（避免几千行塞爆 DOM），默认 200。 */
  maxRows?: number;
  className?: string;
}

export interface A11yDataTableHandle {
  readonly element: HTMLTableElement;
  /** 数据 / 视图变化后重建表体（上游数据表只给当前视图）。 */
  refresh(): void;
  destroy(): void;
}

function emptyTable(caption: string, className: string): HTMLTableElement {
  const table = document.createElement('table');
  table.className = className;
  table.setAttribute('role', 'table');
  const cap = document.createElement('caption');
  cap.textContent = caption;
  table.appendChild(cap);
  return table;
}

export function createA11yDataTable(options: A11yDataTableOptions): A11yDataTableHandle {
  const maxRows = options.maxRows && options.maxRows > 0 ? Math.floor(options.maxRows) : 200;
  const className = options.className || 'ice-a11y-data-table';
  const table = emptyTable(options.caption || '数据表', className);

  const readTable = (): DataTable | null => {
    const chart = options.chart();
    if (!chart || typeof (chart as any).getDataTable !== 'function') return null;
    try {
      return (chart as any).getDataTable({ maxDataNodesPerSeries: maxRows }) as DataTable;
    } catch (error) {
      return null;
    }
  };

  const refresh = () => {
    const data = readTable();
    while (table.firstChild) table.removeChild(table.firstChild);
    const caption = document.createElement('caption');
    caption.textContent = options.caption || (data && data.caption) || '数据表';
    table.appendChild(caption);

    const columns = data && Array.isArray(data.columns) ? data.columns : [];
    const rows = data && Array.isArray(data.rows) ? data.rows.slice(0, maxRows) : [];
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const column of columns.length ? columns : ['数据']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = String(column);
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const row of rows) {
      const tr = document.createElement('tr');
      const cells = Array.isArray(row) ? row : [];
      cells.forEach((cell, index) => {
        const td = document.createElement('td');
        if (index === 0) td.setAttribute('scope', 'row');
        td.textContent = cell === null || cell === undefined ? '' : String(cell);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
  };

  refresh();
  if (options.container) options.container.appendChild(table);

  return {
    element: table,
    refresh,
    destroy() {
      if (table.parentNode) table.parentNode.removeChild(table);
    },
  };
}
