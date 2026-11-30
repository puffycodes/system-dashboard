// What the Executables table scripts share: their options, the dashboard with
// the fake list, and scanning.
import { options } from '../lib/cli.mjs';
import { startDashboard } from '../lib/server.mjs';
import { nextFrame } from '../lib/browser.mjs';
import { fakeExecutables, fullScanCount } from '../fixtures/executables.mjs';

// The shared options, plus --items <n>: the fake list's length
export function tableOptions(extra = {}) {
  const opts = options({ items: { type: 'string', default: String(fullScanCount) }, ...extra });
  return { ...opts, items: Number(opts.items) };
}

// The dashboard at --url, or --www served with the fake list
export const startTableDashboard = (opts) =>
  startDashboard(opts, () => ({ '/api/executables': fakeExecutables(opts.items) }));

// Open the Executables tab, tick All, press Scan and wait until the list is
// shown. Returns the time from pressing Scan, in milliseconds.
export async function openAndScan(browser, url) {
  await browser.open(`${url}/#executables`);
  return browser.evaluate(`(async () => {
    const all = document.getElementById('executables-all');
    all.checked = true;
    all.dispatchEvent(new Event('change'));
    const started = performance.now();
    document.getElementById('executables-scan').click();
    const count = document.getElementById('executables-count');
    const status = document.getElementById('executables-status');
    while (!count.textContent) {
      if (status.classList.contains('error')) throw new Error(status.textContent);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await ${nextFrame};
    return Math.round(performance.now() - started);
  })()`);
}
