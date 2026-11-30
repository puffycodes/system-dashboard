// A server for a dashboard www folder, with fake API answers, so the page can
// be tested without scanning the machine.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const generatedAt = '2026-01-01T10:00:00+00:00';

// Small answers for the API calls the page makes when it loads, so it always
// loads. A benchmark passes its own answers to replace or add to these.
export const defaultRoutes = {
  '/api/host': { computerName: 'BENCH', ipAddresses: ['192.0.2.1'] },
  '/api/software': { computerName: 'BENCH', generatedAt, items: [{ Name: 'Example', Version: '1.0' }] },
  '/api/executables': { computerName: 'BENCH', generatedAt, categories: ['Executable'], items: [] },
};

// Serve wwwDir, answering each path in routes with its value as JSON (a string
// is sent as it is). Returns the server's URL and a close function.
export async function startServer(wwwDir, routes = {}) {
  const root = path.resolve(wwwDir);
  const answers = new Map(Object.entries({ ...defaultRoutes, ...routes })
    .map(([route, body]) => [route, typeof body === 'string' ? body : JSON.stringify(body)]));
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (answers.has(pathname)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(answers.get(pathname));
    }
    const file = path.join(root, pathname === '/' ? 'index.html' : path.normalize(pathname));
    if (!file.startsWith(root)) { res.writeHead(404); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

// The dashboard to test: the running one at opts.url, or a server for
// opts.www. routes is a function, so fake data isn't made when it isn't used.
export async function startDashboard(opts, routes = () => ({})) {
  if (opts.url) return { url: opts.url.replace(/\/$/, ''), close() {} };
  return startServer(opts.www, routes());
}
