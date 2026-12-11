import { entryLabel, entrySuffix, isDirKind, type Listed } from '../listing';
import { calls, els, listPad, overscan, post, session } from './session';

export interface VisibleRow {
  entry: Listed;
  index: number;
  positions: number[] | null;
}

export function visibleRows(): VisibleRow[] {
  const matches = session.activeMatches;
  if (!matches) {
    return session.state.entries.map((entry, index) => ({ entry, index, positions: null }));
  }
  const rows: VisibleRow[] = [];
  for (let i = 0; i < matches.length; i++) {
    const item = matches[i];
    const entry = session.state.entries[item.index];
    if (entry) {
      rows.push({ entry, index: item.index, positions: item.positions });
    }
  }
  return rows;
}

export function findVisible(rows: VisibleRow[]): number {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].index === session.state.index) {
      return i;
    }
  }
  return -1;
}

function fillRow(row: HTMLElement, entry: Listed, positions: number[] | null): void {
  if (!positions || positions.length === 0) {
    row.textContent = entryLabel(entry);
    return;
  }
  const marked: Record<number, true> = Object.create(null) as Record<number, true>;
  for (let i = 0; i < positions.length; i++) {
    marked[positions[i]] = true;
  }
  const name = entry.name;
  for (let i = 0; i < name.length; i++) {
    const ch = name.charAt(i);
    if (marked[i]) {
      const mark = document.createElement('span');
      mark.className = 'match';
      mark.textContent = ch;
      row.appendChild(mark);
    } else {
      row.appendChild(document.createTextNode(ch));
    }
  }
  const extra = entrySuffix(entry.kind);
  if (extra) {
    row.appendChild(document.createTextNode(extra));
  }
}

export function measureRowHeight(): number {
  const height = els().rowProbe.offsetHeight;
  if (height > 0) {
    session.rowHeightPx = height;
    return height;
  }
  const font = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--vscode-editor-font-size'));
  if (font > 0) {
    session.rowHeightPx = Math.round(font * 1.5);
    return session.rowHeightPx;
  }
  if (session.rowHeightPx > 0) {
    return session.rowHeightPx;
  }
  session.rowHeightPx = 21;
  return session.rowHeightPx;
}

function setScrollTop(value: number): void {
  const list = els().list;
  const next = value < 0 ? 0 : value;
  if (list.scrollTop === next) {
    return;
  }
  session.suppressScroll = true;
  list.scrollTop = next;
  session.suppressScroll = false;
}

function rowTop(index: number, height: number): number {
  return listPad + index * height;
}

function ensureSelectionVisible(rows: VisibleRow[], height: number): void {
  const index = findVisible(rows);
  const list = els().list;
  if (index < 0 || height <= 0 || list.clientHeight <= 0) {
    return;
  }
  const top = rowTop(index, height);
  const bottom = top + height;
  if (top < list.scrollTop) {
    setScrollTop(top);
  } else if (bottom > list.scrollTop + list.clientHeight) {
    setScrollTop(bottom - list.clientHeight);
  }
}

function selectionOutside(rows: VisibleRow[], height: number): boolean {
  const index = findVisible(rows);
  const list = els().list;
  if (index < 0 || height <= 0 || list.clientHeight <= 0) {
    return false;
  }
  const top = rowTop(index, height);
  const bottom = top + height;
  return top < list.scrollTop || bottom > list.scrollTop + list.clientHeight;
}

function windowRange(count: number, height: number): { start: number; end: number } {
  if (count === 0 || height <= 0) {
    return { start: 0, end: 0 };
  }
  const list = els().list;
  const viewTop = list.scrollTop - listPad;
  const viewBottom = list.scrollTop + list.clientHeight - listPad;
  let start = Math.floor(viewTop / height) - overscan;
  let end = Math.ceil(viewBottom / height) + overscan;
  if (start < 0) {
    start = 0;
  }
  if (end > count) {
    end = count;
  }
  if (end < start) {
    end = start;
  }
  return { start, end };
}

function windowSignature(rows: VisibleRow[], start: number, end: number): string {
  let signature = '';
  for (let i = start; i < end; i++) {
    const item = rows[i];
    signature += String(item.index) + '\0' + item.entry.name + '\0' + item.entry.kind + '\0';
    const positions = item.positions;
    if (positions) {
      for (let j = 0; j < positions.length; j++) {
        signature += String(positions[j]) + ',';
      }
    }
    signature += '\n';
  }
  return signature;
}

function paintSelectionClasses(): void {
  const nodes = els().listWindow.children;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i] as HTMLElement;
    node.classList.toggle('selected', Number(node.dataset.index) === session.state.index);
  }
}

function createRow(item: VisibleRow, height: number): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'row' + (isDirKind(item.entry.kind) ? ' dir' : '') + (item.index === session.state.index ? ' selected' : '');
  row.dataset.index = String(item.index);
  row.title = item.entry.name;
  row.style.height = height + 'px';
  row.style.lineHeight = height + 'px';
  fillRow(row, item.entry, item.positions);
  row.addEventListener('mousedown', (event) => {
    if (document.activeElement === els().queryInput) {
      event.preventDefault();
    }
  });
  row.addEventListener('click', () => {
    post({ type: 'select', index: item.index });
  });
  row.addEventListener('dblclick', () => {
    if (session.queryMode) {
      calls.submitQuery(item.index);
      return;
    }
    post({ type: 'activate', index: item.index });
  });
  return row;
}

export function layoutList(force: boolean, pinSelection: boolean): void {
  if (session.layingOut) {
    return;
  }
  session.layingOut = true;
  try {
    const { list, listSpacer, listWindow } = els();
    const height = measureRowHeight();
    const rows = visibleRows();
    const contentHeight = listPad * 2 + rows.length * height;
    listSpacer.style.height = contentHeight + 'px';
    if (pinSelection) {
      ensureSelectionVisible(rows, height);
    }
    const maxScroll = Math.max(0, contentHeight - list.clientHeight);
    if (list.scrollTop > maxScroll) {
      setScrollTop(maxScroll);
    }
    const range = windowRange(rows.length, height);
    const signature = windowSignature(rows, range.start, range.end);
    const sameWindow =
      range.start === session.paintedStart &&
      range.end === session.paintedEnd &&
      height === session.paintedHeight &&
      (!force || signature === session.paintedSignature);
    if (sameWindow) {
      paintSelectionClasses();
      return;
    }
    session.paintedStart = range.start;
    session.paintedEnd = range.end;
    session.paintedHeight = height;
    session.paintedSignature = signature;
    listWindow.style.top = (listPad + range.start * height) + 'px';
    const fragment = document.createDocumentFragment();
    for (let i = range.start; i < range.end; i++) {
      fragment.appendChild(createRow(rows[i], height));
    }
    listWindow.replaceChildren(fragment);
  } finally {
    session.layingOut = false;
  }
}

export function pageSize(): number {
  const height = measureRowHeight();
  if (height <= 0) {
    return 1;
  }
  return Math.max(1, Math.floor(els().list.clientHeight / height) - 1);
}

export function bindList(): void {
  const { list, rowProbe } = els();
  list.addEventListener('scroll', () => {
    if (session.suppressScroll || session.scrollScheduled) {
      return;
    }
    session.scrollScheduled = true;
    requestAnimationFrame(() => {
      session.scrollScheduled = false;
      layoutList(false, false);
    });
  });

  const rowObserver = new ResizeObserver(() => {
    const next = rowProbe.offsetHeight;
    if (next > 0 && next !== session.paintedHeight) {
      layoutList(true, true);
    }
  });
  rowObserver.observe(rowProbe);

  const listObserver = new ResizeObserver(() => {
    layoutList(false, selectionOutside(visibleRows(), measureRowHeight()));
  });
  listObserver.observe(list);
}
