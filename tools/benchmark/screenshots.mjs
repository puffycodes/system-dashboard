// Take screenshots of the Executables tab with a long list, scrolled to the
// middle: wide in the light and dark themes, and in a narrow window. See README.md.
//
//   node tools/benchmark/screenshots.mjs [--www <dir> | --url <url>] [--out <dir>]
//
// The default folder is tmp/benchmark, which git ignores.
import fs from 'node:fs';
import path from 'node:path';
import { options, startDashboard, startBrowser, openAndScan } from './lib.mjs';

const opts = options({ out: { type: 'string', default: path.join('tmp', 'benchmark') } });
fs.mkdirSync(opts.out, { recursive: true });
const dashboard = await startDashboard(opts);
const browser = await startBrowser();

try {
  await openAndScan(browser, dashboard.url);
  const shots = [
    ['light.png', 'light', 1280],
    ['dark.png', 'dark', 1280],
    ['narrow.png', 'light', 420],
  ];
  for (const [name, theme, width] of shots) {
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.evaluate(`(async () => {
      const box = document.getElementById('executables-scroll');
      box.scrollTop = (box.scrollHeight - box.clientHeight) / 2;
      await new Promise((resolve) => setTimeout(resolve, 300));
    })()`);
    const { data } = await browser.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(opts.out, name);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    console.log(file);
  }
} finally {
  await browser.close();
  dashboard.close();
}
