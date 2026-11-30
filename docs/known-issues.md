# Known Issues

Each issue is tagged `KI-<year>-<number>`: the year it was recorded, and a number with at least three digits that starts at 001 each year and goes up by one for each new issue that year (001, 002, …, 999, then 1000). A tag stays with its issue, also once it is fixed, and is never reused.

## KI-2026-001: The Executables table is slow for very large lists

**Recorded:** 2026-11-12

**Status:** fixed with options 1 and 5 (virtual scrolling, and work done once per scan). The notes below are kept as the record of the problem and the options.

### Result

Measured in headless Chrome on the Go dashboard, on the same kind of Windows machine, with all categories (261,165 items), using `node tools/benchmark/executables-table/bench.mjs --url ...` (see [tools/benchmark/executables-table](../tools/benchmark/executables-table/)):

| Action | Before | After |
|---|---|---|
| Show the list after the scan (after the server's response) | 31 s | 0.4 s |
| Filter (each change of the filter text) | 1.7 s | 0.03–0.06 s |
| Sort (first click on a column) | 6.6 s | 0.05–0.12 s |
| Sort (a column or direction already sorted since the scan) | 6.6 s | under 0.01 s |

What changed, in `www/app.js` and `www/style.css`:

- Only the rows in view, plus 20 above and below, are in the DOM. Filler rows above and below keep the scrollbar right. The row height is measured from a drawn row.
- The table scrolls in its own box, with the header row kept in view, fixed column widths, and one line per row: long names and directories are cut off with "…" and shown in full on hover. The spec says so.
- When the list loads, each item's lowercase name and directory are joined once for the filter.
- Sorting: each column's distinct values are ranked once per scan, with the same comparison as before. The rows are then sorted by a single number per row, which is the rank, then the place in the directory-then-name order. Each sorted order is kept until the next scan.
- Modified sorts by plain text, not the collator. The timestamps all have the same format, so the order is the same, and it is much faster with many distinct times.
- Sizes are formatted only for the rows drawn, with one shared `Intl.NumberFormat`.

Limits:

- The browser's Ctrl+F only finds rows on screen. The filter still searches the whole list.
- The fillers' height is the row count × about 33 px. Browsers cap an element's height: about 17.9 million px in Firefox, which is about 530,000 rows, and about 33.5 million px in Chrome. Larger lists would need the fillers scaled.
- Beyond about 250,000 rows (2^23 px), Chrome places rows to the nearest pixel, because it keeps some positions as 32-bit floats. Scrolled to the very bottom, the last row can end 2–3 px above the bottom of the box. It is harmless.

`node tools/benchmark/executables-table/check.mjs` passes on the fake list, and against the PowerShell server with a real scan (261,109 items).

### Symptoms

When all categories are scanned on a typical Windows machine, the list has 271,962 items. In headless Chrome on the Go dashboard:

| Action | Time |
|---|---|
| Show the list after the scan | 31 s |
| Filter (each change of the filter text) | 1.7 s |
| Sort (each header click) | 6.6 s |

The page doesn't respond during these. With the default category (Executables only), the list is a few thousand items and the table is fast.

### Cause

- `renderExecutables()` in `www/app.js` rebuilds the whole table on every filter change and sort.
  - With all categories, that's 271,962 rows × 5 cells, about 1.36 million `<td>` elements.
  - Creating these elements and laying out the table takes most of the time.
- Sorting with `Intl.Collator` makes up part of the sort time, but the rebuild still dominates.
- Filtering converts every name and directory to lowercase on each change.
- The 5,000-row cap that used to hide the problem was removed so that the table shows the whole list.

### Options

1. **Virtual scrolling (recommended)**
    - Only the rows in view, about 50, are in the DOM. Spacers above and below keep the scrollbar's size and position right.
    - Expected effect, not measured yet: showing takes milliseconds, and filtering and sorting cost only the work on the data.
    - Trade-offs:
        - Rows need a fixed height, so long directories can't wrap. They'd be cut off with "…" and show the full path on hover (`title`).
        - Columns need fixed widths (`table-layout: fixed`).
        - The browser's Ctrl+F only finds the rows that are on screen. The table's own filter still searches every row.
    - It's about 60–80 lines in `app.js`, with no change to the API or the servers.
2. **Pagination**
    - Show, say, 1,000 rows per page with Previous and Next controls.
    - It's simpler than virtual scrolling and about as fast, but you page through the list instead of scrolling.
    - The spec would need to describe the paging controls.
3. **Let the browser skip off-screen rows**
    - Use `content-visibility: auto` (with `contain-intrinsic-size`) and `table-layout: fixed`.
    - It's a few lines of CSS. Every row stays in the DOM, so Ctrl+F still works.
    - It cuts layout and drawing time, but all the elements are still created. Showing would likely take a few seconds rather than 31, not milliseconds.
4. **Render in chunks**
    - Show the first few hundred rows at once and append the rest in batches, for example with `requestIdleCallback`.
    - The page is usable sooner, but the total work is unchanged. A filter or sort made while rows are still being added has to cancel the pending batches.
5. **Smaller improvements, to combine with any of the above**
    - Prepare the lowercase name and directory and the formatted size once when the list loads, not on every render.
    - Keep the sorted list for each column, so clicking the same header again just reverses it.
6. **Paging, filtering and sorting on the server (not recommended)**
    - This means adding `offset`, `limit`, `filter` and `sort` to `/api/executables` in both servers.
    - It's a big change. The PowerShell server handles one request at a time, so each page request would wait for a scan in progress.

### Recommendation and next steps (done)

- Recommendation: options 1 and 5 together.
- Before implementing, update `docs/spec/system-dashboard.md` to say that long directories are cut off, with the full path on hover.
- Keep `src/go/www` and `src/powershell/www` identical.
- Measure again with all categories: show, filter and sort times. The scripts are now in [tools/benchmark/executables-table](../tools/benchmark/executables-table/).
