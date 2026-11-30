// Check that the Executables table shows a long list correctly: the sort
// orders, the filter, and the rows drawn while scrolling. Exits with 1 if a
// check fails. See README.md.
//
//   node tools/benchmark/executables-table/check.mjs [--www <dir> | --url <url>] [--items <n>]
import { reportChecks } from '../lib/cli.mjs';
import { startBrowser } from '../lib/browser.mjs';
import { tableOptions, startTableDashboard, openAndScan } from './scan.mjs';

// Runs in the page, after a scan. It uses app.js's state and functions.
async function pageChecks() {
  const errors = [];
  const { items } = executables;
  const filter = document.getElementById('executables-filter');
  const count = document.getElementById('executables-count');

  // Sort orders: each column, both ways, against a plain sort with the
  // comparison the table used before it was sped up (the collator, and Size as
  // a number), ties broken by directory, then name. Items that compare equal
  // all the way may come in either order.
  const compare = (key) => (a, b) => (key === 'Size' ? a.Size - b.Size : collator.compare(a[key], b[key]));
  const ties = (a, b) => collator.compare(a.Directory, b.Directory) || collator.compare(a.Name, b.Name);
  filter.value = '';
  for (const key of ['Name', 'Directory', 'Size', 'Modified', 'Category']) {
    for (const dir of [1, -1]) {
      executables.sortKey = key;
      executables.sortDir = dir;
      renderExecutables();
      const got = [...executables.view].map((i) => items[i]);
      const want = [...items].sort((a, b) => dir * compare(key)(a, b) || ties(a, b));
      const wrong = want.findIndex((b, k) => got[k] !== b && (compare(key)(got[k], b) || ties(got[k], b)));
      if (got.length !== want.length) errors.push(`Sort by ${key} (${dir}): ${got.length} rows, expected ${want.length}`);
      else if (wrong >= 0) errors.push(`Sort by ${key} (${dir}): row ${wrong} is ${JSON.stringify(got[wrong])}, expected ${JSON.stringify(want[wrong])}`);
    }
  }

  // Filter: matching the name or directory, case-insensitive, and the count
  executables.sortKey = 'Directory';
  executables.sortDir = 1;
  for (const text of ['FILE1', 'vendor12', '.DLL', 'no such file']) {
    filter.value = text;
    renderExecutables();
    const query = text.toLowerCase();
    const expected = items.filter((item) =>
      item.Name.toLowerCase().includes(query) || item.Directory.toLowerCase().includes(query)).length;
    if (executables.view.length !== expected) errors.push(`Filter "${text}": ${executables.view.length} rows, expected ${expected}`);
    if (count.textContent !== `${expected} of ${items.length}`) errors.push(`Filter "${text}": the count says "${count.textContent}"`);
  }
  filter.value = '';
  renderExecutables();

  // Scrolling: the first row in view is the right one, and shows its item
  const box = document.getElementById('executables-scroll');
  const head = document.querySelector('#executables-table thead');
  const twoFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const drawnRows = () => [...document.querySelectorAll('#executables-body tr:not(.filler)')];
  for (const fraction of [0, 0.123, 0.5, 1]) {
    box.scrollTop = fraction * (box.scrollHeight - box.clientHeight);
    await twoFrames();
    const top = box.getBoundingClientRect().top + head.offsetHeight;
    const row = drawnRows().find((tr) => tr.getBoundingClientRect().bottom > top + 1);
    const index = Number(row.getAttribute('aria-rowindex')) - 2;
    const expected = Math.floor(box.scrollTop / executables.rowHeight);
    if (Math.abs(index - expected) > 1) errors.push(`Scrolled to ${fraction * 100}%: the first row in view is ${index}, expected about ${expected}`);
    if (row.cells[0].textContent !== items[executables.view[index]].Name) errors.push(`Scrolled to ${fraction * 100}%: row ${index} shows the wrong item`);
  }

  // At the bottom: the last row is the list's last, and ends at the box's bottom
  const last = drawnRows().pop();
  const boxRect = box.getBoundingClientRect();
  if (Number(last.getAttribute('aria-rowindex')) !== items.length + 1) errors.push(`The last row drawn is ${last.getAttribute('aria-rowindex')}`);
  // Chrome keeps some positions as 32-bit floats, so far down a long list
  // they are only as precise as a float at that height: whole pixels beyond
  // 2^23 px (about 250,000 rows). Allow 2 px, plus 2 steps of that precision.
  const precision = 2 ** (Math.floor(Math.log2(box.scrollHeight)) - 23);
  const gap = last.getBoundingClientRect().bottom - boxRect.bottom;
  if (Math.abs(gap) > 2 + 2 * precision) errors.push(`The last row ends ${gap.toFixed(2)} px from the bottom of the box`);

  // The header stays in view, and long directories are cut off, in full on hover
  const headTop = head.querySelector('th').getBoundingClientRect().top; // the cells stay in view, not the thead
  if (Math.abs(headTop - boxRect.top) > 1) errors.push(`The header row is at ${headTop}, not at the top of the box (${boxRect.top})`);
  const directory = last.cells[1];
  if (directory.title !== directory.textContent) errors.push('A directory has no hover text');
  if (directory.scrollWidth <= directory.clientWidth) errors.push('A long directory is not cut off');
  if (drawnRows().length > 200) errors.push(`${drawnRows().length} rows in the page; only those in view should be`);

  return errors;
}

const opts = tableOptions();
const dashboard = await startTableDashboard(opts);
const browser = await startBrowser();
let errors;
try {
  await openAndScan(browser, dashboard.url);
  errors = await browser.evaluate(`(${pageChecks})()`);
} finally {
  await browser.close();
  dashboard.close();
}
reportChecks(errors);
