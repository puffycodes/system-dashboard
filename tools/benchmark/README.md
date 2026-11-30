# Benchmarks

Scripts that time and check the dashboard from the outside: in a browser, or through its API. Each benchmark has its own folder and README.

| Benchmark | |
|---|---|
| [`executables-table/`](executables-table/) | The Executables table with a list of about 270,000 items: how long showing, filtering and sorting take, and whether the rows, sort orders and filter are right. |

They need Node 22 or later, and the browser ones need Chrome or Edge. There's nothing else to install. If Chrome isn't found, set `CHROME` to its path. Chrome runs headless with its own temporary profile, which is deleted afterwards, so the browser you use isn't touched.

Run them from the repo root, e.g. `node tools/benchmark/executables-table/bench.mjs`.

Benchmarks of the Go code itself belong next to it in `src/go`, as Go benchmarks (`go test -bench`), not here.

## Layout

```
tools/benchmark/
├── lib/                 shared code
│   ├── browser.mjs      headless Chrome, driven through the Chrome DevTools Protocol
│   ├── server.mjs       a server for a www folder, with fake API answers
│   └── cli.mjs          the shared options, and printing times and check results
├── fixtures/            fake API data, shared by the benchmarks that need it
│   └── executables.mjs  a fake /api/executables list, the same on every run
└── <name>/              one folder per benchmark, named for what it measures
    ├── README.md
    └── *.mjs
```

- `lib/browser.mjs`: `startBrowser()` returns `open(url)`, `evaluate(expression)`, `send(method, params)` for any DevTools Protocol command, `once(event)` and `close()`. `timed(browser, statements)` times statements in the page until the browser has drawn the result.
- `lib/server.mjs`: `startServer(www, routes)` serves a www folder and answers each path in `routes` with its value as JSON. `/api/host`, `/api/software` and `/api/executables` have small default answers, so the page always loads. `startDashboard(opts, routes)` uses the running dashboard at `--url` instead, when it is given.
- `lib/cli.mjs`: `options(extra)` parses `--www` and `--url`, plus a benchmark's own options. `printTimes(results)` prints `[label, ms]` pairs. `reportChecks(errors)` prints the failures and sets the exit code. `outputDir(name)` is where files such as screenshots go.

## Adding a benchmark

1. Make a folder named for what it measures, e.g. `software-table/` or `api-response-times/`.
2. Use the shared options: `--www <dir>` to serve a www folder with fake data (by default `src/go/www`), and `--url <url>` to use a running dashboard with real data. Add its own options with `options({ ... })`.
3. Put fake data that another benchmark could use in `fixtures/`, and pass it to the server as routes.
4. Follow the same conventions:
    - A script that times prints a table with `printTimes`.
    - A script that checks reports with `reportChecks`, so it exits with 1 when a check fails.
    - Files it writes go in `outputDir('<name>')`, which is `tmp/benchmark/<name>/` and ignored by git.
5. Write its README: what it measures, how to run it, and its results with the machine they were measured on.
6. Add it to the table above.
