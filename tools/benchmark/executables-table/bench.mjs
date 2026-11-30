// Time the Executables table with a long list: showing it after a scan,
// filtering and sorting. See README.md.
//
//   node tools/benchmark/executables-table/bench.mjs                  fake list, src/go/www
//   node tools/benchmark/executables-table/bench.mjs --www <dir>      fake list, another www folder
//   node tools/benchmark/executables-table/bench.mjs --url <url>      a running dashboard, real scan
import { printTimes } from '../lib/cli.mjs';
import { startBrowser, timed } from '../lib/browser.mjs';
import { tableOptions, startTableDashboard, openAndScan } from './scan.mjs';

const opts = tableOptions();
const dashboard = await startTableDashboard(opts);
const browser = await startBrowser();

try {
  const results = [];
  const time = async (label, statements) => results.push([label, await timed(browser, statements)]);

  results.push([opts.url ? 'Show, from pressing Scan (includes the scan)' : 'Show, from pressing Scan',
    await openAndScan(browser, dashboard.url)]);

  // Prepare and draw the list again without the network: the page's own work.
  // It calls app.js's functions, so it is skipped on pages that don't have them.
  if (await browser.evaluate(`typeof setExecutables === 'function'`)) {
    await time('Show, the page\'s work only', 'setExecutables(executables.data.items); renderExecutables()');
  }

  // As typing in the filter does, but without its wait for a pause in typing
  const filter = (text) => `document.getElementById('executables-filter').value = ${JSON.stringify(text)}; renderExecutables()`;
  await time('Filter "file1"', filter('file1'));
  await time('Filter "program files"', filter('program files'));
  await time('Clear the filter', filter(''));

  const click = (column) => `document.querySelector('#panel-executables th[data-sort="${column}"]').click()`;
  await time('Sort by Name', click('Name'));
  await time('Sort by Name, reversed', click('Name'));
  await time('Sort by Size', click('Size'));
  await time('Sort by Modified', click('Modified'));
  await time('Sort by Name again', click('Name'));

  const count = await browser.evaluate(`document.getElementById('executables-count').textContent`);
  const rows = await browser.evaluate(`document.getElementById('executables-body').rows.length`);
  console.log(`${count} items, ${rows} table rows in the page\n`);
  printTimes(results);
} finally {
  await browser.close();
  dashboard.close();
}
