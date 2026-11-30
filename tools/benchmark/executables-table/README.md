# Executables table benchmark

Scripts that time and check the dashboard's Executables table with a long list, in headless Chrome. They were written for the slow-table issue, [KI-2026-001](../../../docs/known-issues.md#ki-2026-001-the-executables-table-is-slow-for-very-large-lists). Run them again after changing the table's code in `www/`.

For what they need and how Chrome is run, see the [benchmarks README](../README.md).

Run them from the repo root:

```sh
node tools/benchmark/executables-table/bench.mjs          # timings
node tools/benchmark/executables-table/check.mjs          # correctness; exits with 1 if a check fails
node tools/benchmark/executables-table/screenshots.mjs    # screenshots into tmp/benchmark/executables-table/
```

## What they test against

By default, each script serves `src/go/www` from a small Node server that gives fake answers to the API. `/api/executables` returns 271,962 made-up items from [`fixtures/executables.mjs`](../fixtures/executables.mjs), as many as a full scan of a typical Windows machine. The items are the same on every run and shaped like a real list: many files share a directory or a name, some names differ only in case, sizes and times are mostly distinct, and directories are long.

Options, for all three scripts:

| Option | |
|---|---|
| `--www <dir>` | Serve another www folder, e.g. `src/powershell/www`, or an older copy to compare with. |
| `--items <n>` | The fake list's length, e.g. `--items 5000` for a quick run. |
| `--url <url>` | Use a running dashboard instead, with a real scan of the local disks, e.g. `--url http://localhost:8080`. Start the Go version with `-open=false` so it doesn't open a browser. The scan takes minutes. |

`screenshots.mjs` also takes `--out <dir>`, where the screenshots go. The default is `tmp/benchmark/executables-table`, which git ignores.

## The scripts

- `bench.mjs` ticks All, presses Scan, and prints how long each step takes, until the browser has drawn the result:
    - **Show, from pressing Scan.** With `--url`, this includes the scan.
    - **Show, the page's work only.** It prepares and draws the list again, without the network.
    - **Filter and sort.** Two filters and clearing the filter, then sorts by Name, Name reversed, Size and Modified, and Name again, which is already sorted.
- `check.mjs` checks, after a scan:
    - **Sort orders.** Every column, in both directions, against a plain sort with the comparison the table used before it was sped up, with ties broken by directory, then name.
    - **The filter.** Rows matching the name or directory, case-insensitive, and the `<shown> of <total>` count.
    - **Scrolling.** At several points, the first row in view is the right one and shows its item. At the bottom, the last row is the list's last and ends at the bottom of the box. On very long lists, the check allows a few pixels: Chrome keeps some positions as 32-bit floats, which are whole pixels beyond 2^23 px (about 250,000 rows).
    - **Layout.** The header row stays in view, a long directory is cut off with its full text on hover, and only about the rows in view are in the page.
- `screenshots.mjs` scrolls to the middle of the list and saves `light.png` and `dark.png` at 1280 px wide, and `narrow.png` at 420 px.
- `scan.mjs` has what the three share: the `--items` option, the dashboard served with the fake list, and pressing Scan and waiting for the list.

`check.mjs` and the "page's work only" timing call the page's own functions and state in `app.js`, such as `executables`, `setExecutables`, `renderExecutables` and `collator`. If those are renamed, update the scripts. On a page that doesn't have them, such as the version before the speed-up, `bench.mjs` skips that timing.

## Results

`bench.mjs` with 271,962 fake items, on the Windows machine the issue was measured on. "Before" is the table before the speed-up, which drew every row:

| Step | Before | After |
|---|---|---|
| Show, from pressing Scan | 37 s | 1.7 s |
| Show, the page's work only | — | 0.9 s |
| Filter | 13–29 s | 0.01–0.16 s |
| Sort, a column not sorted yet | 31–33 s | 0.06–0.14 s |
| Sort, a column already sorted | 32 s | under 0.01 s |

`check.mjs` passes on the fake list, and with `--url` against the PowerShell server with a real scan (261,109 items).

The fake list is harder to sort than a real one, which has fewer distinct names. For the real-scan results, see [KI-2026-001](../../../docs/known-issues.md#ki-2026-001-the-executables-table-is-slow-for-very-large-lists).
