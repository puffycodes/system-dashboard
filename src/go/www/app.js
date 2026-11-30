'use strict';

// System panel: read from /api/host when the page loads.
const system = {
  host: document.getElementById('system-host'),
  ips: document.getElementById('system-ips'),
  status: document.getElementById('system-status'),
};

async function loadHost() {
  try {
    const res = await fetch('/api/host');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    system.host.textContent = data.computerName;
    system.ips.textContent = data.ipAddresses.length ? data.ipAddresses.join(', ') : 'N/A';
    system.status.hidden = true;
  } catch (err) {
    system.status.textContent = `Could not read the host information: ${err.message}`;
    system.status.hidden = false;
  }
}

// Tabs: the selected one is kept in the URL (#software, #executables), so a
// reload or a link opens the same tab. Hidden tabs keep their state.
const tabs = [...document.querySelectorAll('[role="tab"]')];

function tabFromHash() {
  const name = location.hash.slice(1);
  return tabs.some((tab) => tab.dataset.tab === name) ? name : 'software';
}

function showTab(name) {
  for (const tab of tabs) {
    const selected = tab.dataset.tab === name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
  }
}

function selectTab(tab) {
  tab.focus();
  if (location.hash !== `#${tab.dataset.tab}`) location.hash = tab.dataset.tab;
}

for (const tab of tabs) {
  tab.addEventListener('click', () => selectTab(tab));
  // Arrow keys move between tabs, as in the ARIA tabs pattern
  tab.addEventListener('keydown', (event) => {
    const i = tabs.indexOf(tab);
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectTab(tabs[(next + tabs.length) % tabs.length]);
  });
}
window.addEventListener('hashchange', () => showTab(tabFromHash()));
showTab(tabFromHash());

// Installed software tab: fetch /api/software, then filter and sort client-side.
const software = {
  items: [],
  data: null, // last /api/software response, for Download
  sortKey: 'Name',
  sortDir: 1,
  els: {
    count: document.getElementById('software-count'),
    filter: document.getElementById('software-filter'),
    refresh: document.getElementById('software-refresh'),
    format: document.getElementById('software-format'),
    download: document.getElementById('software-download'),
    time: document.getElementById('software-time'),
    status: document.getElementById('software-status'),
    body: document.getElementById('software-body'),
    headers: document.querySelectorAll('#panel-software th[data-sort]'),
  },
};

async function loadSoftware() {
  const { els } = software;
  els.refresh.disabled = true;
  els.download.disabled = true;
  els.status.className = 'muted';
  els.status.textContent = 'Reading installed software…';

  try {
    const res = await fetch('/api/software');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    software.items = data.items;
    software.data = data;
    els.time.textContent = `Read at ${new Date(data.generatedAt).toLocaleString()}`;
    els.status.textContent = '';
    renderSoftware();
  } catch (err) {
    els.status.className = 'error';
    els.status.textContent = `Could not load installed software: ${err.message}`;
  } finally {
    els.refresh.disabled = false;
    // After a failed refresh, the previous list can still be downloaded
    els.download.disabled = !software.data;
  }
}

function renderSoftware() {
  const { els, sortKey, sortDir } = software;
  const query = els.filter.value.trim().toLowerCase();

  const rows = software.items
    .filter((item) => !query ||
      item.Name.toLowerCase().includes(query) ||
      item.Version.toLowerCase().includes(query))
    .sort((a, b) => sortDir * a[sortKey].localeCompare(b[sortKey], undefined, { numeric: true, sensitivity: 'base' }));

  // Build rows with textContent so names are never interpreted as HTML
  const fragment = document.createDocumentFragment();
  for (const item of rows) {
    const tr = document.createElement('tr');
    for (const value of [item.Name, item.Version]) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.appendChild(td);
    }
    fragment.appendChild(tr);
  }
  els.body.replaceChildren(fragment);

  els.count.textContent = query
    ? `${rows.length} of ${software.items.length}`
    : `${software.items.length}`;

  showSortOrder(els.headers, sortKey, sortDir);
}

function showSortOrder(headers, sortKey, sortDir) {
  for (const th of headers) {
    th.setAttribute('aria-sort',
      th.dataset.sort === sortKey ? (sortDir === 1 ? 'ascending' : 'descending') : 'none');
  }
}

// Executables tab: nothing is searched until Scan is pressed, because a full
// search can take minutes. The result stays until the next Scan.
//
// The list can have hundreds of thousands of items, so only the rows in view
// are in the DOM: filler rows above and below them keep the scrollbar's size
// and position right. Every row is one line, so they all have the same height.
const executables = {
  items: [],
  search: [], // each item's lowercase name and directory, for the filter
  ranks: {}, // column -> each item's rank in it; see rankExecutables
  base: null, // the list's own order; see baseOrder
  sorted: {}, // "<column>:<dir>" -> the items' indexes in that order
  view: [], // the sorted indexes of the items that match the filter
  rowHeight: 0, // measured from a drawn row
  drawn: '', // the range of rows drawn, so scrolling within it draws nothing
  data: null, // last /api/executables response, for Download
  sortKey: 'Directory',
  sortDir: 1,
  scanning: false,
  els: {
    count: document.getElementById('executables-count'),
    filter: document.getElementById('executables-filter'),
    scan: document.getElementById('executables-scan'),
    format: document.getElementById('executables-format'),
    download: document.getElementById('executables-download'),
    all: document.getElementById('executables-all'),
    categories: document.querySelectorAll('#panel-executables input[name="category"]'),
    time: document.getElementById('executables-time'),
    status: document.getElementById('executables-status'),
    scroll: document.getElementById('executables-scroll'),
    table: document.getElementById('executables-table'),
    body: document.getElementById('executables-body'),
    headers: document.querySelectorAll('#panel-executables th[data-sort]'),
  },
};

const categoryLabels = {
  Executable: 'Executables',
  Library: 'Dynamic Libraries',
  Script: 'Scripts',
  Installer: 'Installers',
  Other: 'Others',
};

function selectedCategories() {
  return [...executables.els.categories].filter((box) => box.checked).map((box) => box.value);
}

function updateScanButton() {
  executables.els.scan.disabled = executables.scanning || selectedCategories().length === 0;
}

// "All" is ticked when every category is, and partly ticked when only some are
function updateAllCheckbox() {
  const { all, categories } = executables.els;
  const ticked = selectedCategories().length;
  all.checked = ticked === categories.length;
  all.indeterminate = ticked > 0 && ticked < categories.length;
}

function elapsed(ms) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

async function scanExecutables() {
  const { els } = executables;
  const categories = selectedCategories();
  executables.scanning = true;
  updateScanButton();
  els.download.disabled = true;
  els.status.className = 'muted';

  const started = Date.now();
  const tick = () => {
    els.status.textContent = `Searching the local disks… ${elapsed(Date.now() - started)}`;
  };
  tick();
  const timer = setInterval(tick, 1000);

  try {
    const res = await fetch(`/api/executables?categories=${categories.join(',')}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    setExecutables(data.items);
    executables.data = data;
    els.time.textContent = `Read at ${new Date(data.generatedAt).toLocaleString()} · ` +
      data.categories.map((name) => categoryLabels[name] || name).join(', ');
    els.status.textContent = '';
    renderExecutables();
  } catch (err) {
    els.status.className = 'error';
    els.status.textContent = `Could not scan for executables: ${err.message}`;
  } finally {
    clearInterval(timer);
    executables.scanning = false;
    updateScanButton();
    // After a failed scan, the previous list can still be downloaded
    els.download.disabled = !executables.data;
  }
}

// The lowercase name and directory are worked out once here, not on every
// change of the filter. A filter can't contain "\0", so a match can't span both.
function setExecutables(items) {
  executables.items = items;
  executables.search = items.map((item) => `${item.Name.toLowerCase()}\0${item.Directory.toLowerCase()}`);
  executables.ranks = {};
  executables.base = null;
  executables.sorted = {};
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const sizeFormat = new Intl.NumberFormat();

// How each column's values compare. Text compares as in the installed
// software table, except Modified: the timestamps all have the same format,
// so their plain text order is their time order, and it is much faster.
const compareExecutables = {
  Name: collator.compare,
  Directory: collator.compare,
  Size: (a, b) => a - b,
  Modified: (a, b) => (a < b ? -1 : a > b ? 1 : 0),
  Category: collator.compare,
};

// Each item's place in a column's order, as a number, so sorting the list
// compares numbers. There are far fewer distinct values than items (many files
// share a directory or a name), so only the distinct values are compared.
// Values that compare equal get the same rank. Worked out once per column per scan.
function rankExecutables(key) {
  if (!executables.ranks[key]) {
    const { items } = executables;
    const compare = compareExecutables[key];
    const values = [...new Set(items.map((item) => item[key]))].sort(compare);
    const rankOf = new Map();
    let rank = 0;
    values.forEach((value, i) => {
      if (i > 0 && compare(values[i - 1], value) !== 0) rank++;
      rankOf.set(value, rank);
    });
    const ranks = new Uint32Array(items.length);
    items.forEach((item, i) => { ranks[i] = rankOf.get(item[key]); });
    executables.ranks[key] = { ranks, count: rank + 1 };
  }
  return executables.ranks[key];
}

// The list's own order, by directory, then name, which breaks ties in every
// column's order: order lists the items' indexes in it, and place each
// item's position in it
function baseOrder() {
  if (!executables.base) {
    const dir = rankExecutables('Directory').ranks;
    const name = rankExecutables('Name').ranks;
    const order = new Uint32Array(executables.items.length).map((_, i) => i)
      .sort((a, b) => dir[a] - dir[b] || name[a] - name[b] || a - b);
    const place = new Uint32Array(order.length);
    order.forEach((index, position) => { place[index] = position; });
    executables.base = { order, place };
  }
  return executables.base;
}

// The items' indexes in the table's sort order. Each order is sorted once per
// scan, so going back to a column, or reversing it again, sorts nothing.
function sortedExecutables() {
  const { sorted, sortKey, sortDir } = executables;
  const cacheKey = `${sortKey}:${sortDir}`;
  if (!sorted[cacheKey]) {
    // One number per item, (rank in the column) × n + (place in the list's own
    // order), so a plain numeric sort, much faster than one with a compare
    // function, sorts by the column and then breaks ties. The numbers stay
    // below n², exact in a double for any list that fits in memory.
    const { order, place } = baseOrder();
    const { ranks, count } = rankExecutables(sortKey);
    const n = order.length;
    const keys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const rank = sortDir === 1 ? ranks[i] : count - 1 - ranks[i];
      keys[i] = rank * n + place[i];
    }
    keys.sort();
    const indexes = new Uint32Array(n);
    for (let k = 0; k < n; k++) indexes[k] = order[keys[k] % n];
    sorted[cacheKey] = indexes;
  }
  return sorted[cacheKey];
}

// Sort and filter the list, then draw it from the top
function renderExecutables() {
  const { els, sortKey, sortDir, search } = executables;
  const query = els.filter.value.trim().toLowerCase();
  const sorted = sortedExecutables();
  executables.view = query ? sorted.filter((i) => search[i].includes(query)) : sorted;

  els.count.textContent = query
    ? `${executables.view.length} of ${executables.items.length}`
    : `${executables.items.length}`;
  els.table.setAttribute('aria-rowcount', String(executables.view.length + 1));
  showSortOrder(els.headers, sortKey, sortDir);

  els.scroll.scrollTop = 0;
  executables.drawn = '';
  drawExecutables();
}

// Rows drawn above and below the ones in view, so a short scroll shows no gap
const OVERSCAN = 20;

// Draw the rows in view, with filler rows for the ones above and below
function drawExecutables() {
  const { els, view } = executables;
  const rowHeight = executables.rowHeight || 33;
  const top = Math.max(0, els.scroll.scrollTop - els.table.tHead.offsetHeight);
  const first = Math.min(view.length, Math.max(0, Math.floor(top / rowHeight) - OVERSCAN));
  const last = Math.min(view.length, Math.ceil((top + els.scroll.clientHeight) / rowHeight) + OVERSCAN);
  const range = `${first}-${last}`;
  if (range === executables.drawn) return;
  executables.drawn = range;

  const fragment = document.createDocumentFragment();
  fragment.appendChild(fillerRow(first * rowHeight));
  for (let i = first; i < last; i++) fragment.appendChild(executableRow(executables.items[view[i]], i));
  fragment.appendChild(fillerRow((view.length - last) * rowHeight));
  els.body.replaceChildren(fragment);

  // The fillers assume a row height: measure a real row, and redraw if it
  // differs (e.g. another font or zoom level). Hidden, it measures 0.
  if (last > first) {
    const measured = els.body.rows[1].getBoundingClientRect().height;
    if (measured > 0 && Math.abs(measured - rowHeight) > 0.01) {
      executables.rowHeight = measured;
      executables.drawn = '';
      drawExecutables();
    }
  }
}

function fillerRow(height) {
  const tr = document.createElement('tr');
  tr.className = 'filler';
  tr.setAttribute('aria-hidden', 'true');
  const td = document.createElement('td');
  td.colSpan = 5;
  td.style.height = `${height}px`;
  tr.appendChild(td);
  return tr;
}

// Built with textContent so names are never interpreted as HTML. A long name
// or directory is cut off with "…", so its full text is shown on hover.
function executableRow(item, index) {
  const tr = document.createElement('tr');
  tr.setAttribute('aria-rowindex', String(index + 2)); // the header row is 1
  const cells = [
    [item.Name, '', true],
    [item.Directory, '', true],
    [sizeFormat.format(item.Size), 'num'],
    [item.Modified, 'nowrap'],
    [item.Category],
  ];
  for (const [value, className, hover] of cells) {
    const td = document.createElement('td');
    td.textContent = value;
    if (className) td.className = className;
    if (hover) td.title = value;
    tr.appendChild(td);
  }
  return tr;
}

// Download: the same formats and layout as list_installed_software.sh and
// list_executables.sh. Always the whole list, in the order the server sent it
// (the scripts' order), whatever the table's filter and sort.
const downloadTypes = {
  text: { ext: 'txt', type: 'text/plain' },
  csv: { ext: 'csv', type: 'text/csv' },
  json: { ext: 'json', type: 'application/json' },
  html: { ext: 'html', type: 'text/html' },
};

// As in the scripts: ISO 8601 to the second, with the time-zone offset
function isoSeconds(timestamp) {
  return timestamp.replace(/\.\d+/, '').replace(/Z$/, '+00:00');
}

const csvField = (s) => `"${String(s).replace(/"/g, '""')}"`;
const htmlText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The host tag that each list's file starts with: the host name, and when
// the list was read
function hostTag(data) {
  return { host: data.computerName, time: isoSeconds(data.generatedAt) };
}

const textTag = (tag) => `Host Name: ${tag.host}\nTimestamp: ${tag.time}\n\n`;
const csvTag = (tag) => `${csvField(tag.host)},${csvField(tag.time)},`;
const jsonTag = (tag) => `  "HostName": ${JSON.stringify(tag.host)},\n  "Timestamp": ${JSON.stringify(tag.time)},\n`;
const htmlTag = (tag) => '<table>\n' +
  `<tr><th>Host Name</th><td>${htmlText(tag.host)}</td></tr>\n` +
  `<tr><th>Timestamp</th><td>${htmlText(tag.time)}</td></tr>\n` +
  '</table>\n';

// The installed software formats, with the host tag first
const softwareFormats = {
  text(items, tag) {
    const width = Math.max(4, ...items.map((item) => item.Name.length));
    const row = (name, version) => `${name.padEnd(width)}  ${version}\n`;
    return textTag(tag) +
      row('Name', 'Version') +
      row('----', '-------') +
      items.map((item) => row(item.Name, item.Version)).join('');
  },

  csv(items, tag) {
    const prefix = csvTag(tag);
    return '"HostName","Timestamp","Name","Version"\n' +
      items.map((item) => `${prefix}${csvField(item.Name)},${csvField(item.Version)}\n`).join('');
  },

  json(items, tag) {
    const str = JSON.stringify;
    return '{\n' +
      jsonTag(tag) +
      '  "Software": [\n' +
      items.map((item, i) => `    {"Name": ${str(item.Name)}, "Version": ${str(item.Version)}}` +
        (i < items.length - 1 ? ',\n' : '\n')).join('') +
      '  ]\n}\n';
  },

  html(items, tag) {
    const title = `Installed software on ${htmlText(tag.host)}`;
    return '<!DOCTYPE html>\n' +
      `<html><head><meta charset="utf-8"><title>${title}</title></head><body>\n` +
      `<h1>${title}</h1>\n` +
      htmlTag(tag) +
      `<p>${items.length} items</p>\n` +
      '<table>\n' +
      '<tr><th>Name</th><th>Version</th></tr>\n' +
      items.map((item) => `<tr><td>${htmlText(item.Name)}</td><td>${htmlText(item.Version)}</td></tr>\n`).join('') +
      '</table>\n' +
      '</body></html>\n';
  },
};

// The executables formats, as list_executables.sh writes them, with the host tag first
const executableFormats = {
  text(items, tag) {
    // A loop, not Math.max(...): the list can be longer than a call's argument limit
    const width = (key, min) => items.reduce((w, item) => Math.max(w, String(item[key]).length), min);
    const wn = width('Name', 4);
    const wd = width('Directory', 9);
    const ws = width('Size', 4);
    const row = (name, dir, size, modified, category) =>
      `${name.padEnd(wn)}  ${dir.padEnd(wd)}  ${size.padStart(ws)}  ${modified.padEnd(25)}  ${category}\n`;
    return textTag(tag) +
      row('Name', 'Directory', 'Size', 'Modified', 'Category') +
      row('----', '---------', '----', '--------', '--------') +
      items.map((item) => row(item.Name, item.Directory, String(item.Size), item.Modified, item.Category)).join('');
  },

  csv(items, tag) {
    const prefix = csvTag(tag);
    return '"HostName","Timestamp","Name","Directory","Size","Modified","Category"\n' +
      items.map((item) => prefix + [item.Name, item.Directory, item.Size, item.Modified, item.Category]
        .map(csvField).join(',') + '\n').join('');
  },

  json(items, tag) {
    const str = JSON.stringify;
    return '{\n' +
      jsonTag(tag) +
      '  "Executables": [\n' +
      items.map((item, i) => `    {"Name": ${str(item.Name)}, "Directory": ${str(item.Directory)}, ` +
        `"Size": ${item.Size}, "Modified": ${str(item.Modified)}, "Category": ${str(item.Category)}}` +
        (i < items.length - 1 ? ',\n' : '\n')).join('') +
      '  ]\n}\n';
  },

  html(items, tag) {
    const title = `Executable files on ${htmlText(tag.host)}`;
    return '<!DOCTYPE html>\n' +
      `<html><head><meta charset="utf-8"><title>${title}</title></head><body>\n` +
      `<h1>${title}</h1>\n` +
      htmlTag(tag) +
      `<p>${items.length} files</p>\n` +
      '<table>\n' +
      '<tr><th>Name</th><th>Directory</th><th>Size</th><th>Modified</th><th>Category</th></tr>\n' +
      items.map((item) => `<tr><td>${htmlText(item.Name)}</td><td>${htmlText(item.Directory)}</td>` +
        `<td>${item.Size}</td><td>${htmlText(item.Modified)}</td><td>${htmlText(item.Category)}</td></tr>\n`).join('') +
      '</table>\n' +
      '</body></html>\n';
  },
};

// <prefix>_<hostname>_<YYYYMMDD_HHMMSS>.<ext>, using the time the list was read
// in the machine's local time, as in the file. Characters that aren't allowed
// in Windows file names are replaced with "_".
function downloadFileName(prefix, host, time, ext) {
  const safeHost = host.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  // time is "YYYY-MM-DDTHH:MM:SS<offset>"
  const stamp = `${time.slice(0, 10).replace(/\D/g, '')}_${time.slice(11, 19).replace(/\D/g, '')}`;
  return `${prefix}_${safeHost}_${stamp}.${ext}`;
}

function saveFile(text, format, name) {
  const blob = new Blob([text], { type: `${format.type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function downloadSoftware() {
  const { data, els } = software;
  const format = downloadTypes[els.format.value];
  const tag = hostTag(data);
  saveFile(softwareFormats[els.format.value](data.items, tag), format,
    downloadFileName('installed_software', tag.host, tag.time, format.ext));
}

function downloadExecutables() {
  const { data, els } = executables;
  const format = downloadTypes[els.format.value];
  const tag = hostTag(data);
  saveFile(executableFormats[els.format.value](data.items, tag), format,
    downloadFileName('executables', tag.host, tag.time, format.ext));
}

// Click a column header to sort by it; click again to reverse the order
function sortOnClick(state, render) {
  for (const th of state.els.headers) {
    th.addEventListener('click', () => {
      if (state.sortKey === th.dataset.sort) {
        state.sortDir = -state.sortDir;
      } else {
        state.sortKey = th.dataset.sort;
        state.sortDir = 1;
      }
      render();
    });
  }
}

sortOnClick(software, renderSoftware);
software.els.filter.addEventListener('input', renderSoftware);
software.els.refresh.addEventListener('click', loadSoftware);
software.els.download.addEventListener('click', downloadSoftware);

sortOnClick(executables, renderExecutables);
let filterTimer;
executables.els.filter.addEventListener('input', () => {
  // The list can be long, so wait for a pause in typing
  clearTimeout(filterTimer);
  filterTimer = setTimeout(renderExecutables, 150);
});
// Draw the rows that come into view, at most once per frame
let drawPending = false;
function drawSoon() {
  if (drawPending) return;
  drawPending = true;
  requestAnimationFrame(() => {
    drawPending = false;
    drawExecutables();
  });
}
executables.els.scroll.addEventListener('scroll', drawSoon);
window.addEventListener('resize', drawSoon);
// A hidden tab has no height, so draw again when the tab is shown
window.addEventListener('hashchange', () => {
  executables.drawn = '';
  drawSoon();
});
executables.els.scan.addEventListener('click', scanExecutables);
executables.els.download.addEventListener('click', downloadExecutables);
for (const box of executables.els.categories) {
  box.addEventListener('change', () => {
    updateAllCheckbox();
    updateScanButton();
  });
}
// Ticking "All" selects every category; clearing it clears them all
executables.els.all.addEventListener('change', () => {
  for (const box of executables.els.categories) box.checked = executables.els.all.checked;
  updateAllCheckbox();
  updateScanButton();
});
updateAllCheckbox();

loadHost();
loadSoftware();
