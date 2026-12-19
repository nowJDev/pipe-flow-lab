// 해설의 일반 문구와 수치를 텍스트로만 삽입한다.
export function el(tag, text, name) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (name) node.className = name;
  return node;
}

export function button(label, action) {
  const node = el('button', label);
  node.type = 'button';
  node.onclick = action;
  return node;
}

export function table(headers, rows) {
  const wrap = el('div', null, 'guide-scroll');
  wrap.tabIndex = 0;
  const grid = el('table');
  const head = grid.createTHead().insertRow();
  for (const label of headers) head.append(el('th', label));
  const body = grid.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const cell of row) {
      const td = tr.insertCell();
      td.textContent = cell ?? '—';
      if (cell === '실패') td.className = 'guide-error';
    }
  }
  wrap.append(grid);
  return wrap;
}
