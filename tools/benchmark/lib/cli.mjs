// Command-line options and output shared by the benchmarks.
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

// The options every benchmark takes, plus its own (in parseArgs' format):
//   --www <dir>   serve this www folder with fake data (default: src/go/www)
//   --url <url>   use a running dashboard instead, with real data
export function options(extra = {}) {
  const { values } = parseArgs({
    options: {
      www: { type: 'string', default: path.join(repoRoot, 'src', 'go', 'www') },
      url: { type: 'string' },
      ...extra,
    },
  });
  return values;
}

// Where a benchmark writes files such as screenshots: tmp/benchmark/<name>
// in the repo, which git ignores
export const outputDir = (name) => path.join(repoRoot, 'tmp', 'benchmark', name);

// Print [label, milliseconds] pairs as a table
export function printTimes(results) {
  const width = Math.max(...results.map(([label]) => label.length));
  for (const [label, ms] of results) console.log(`${label.padEnd(width)}  ${String(ms).padStart(7)} ms`);
}

// Print check failures, and exit with 1 if there are any
export function reportChecks(errors) {
  for (const error of errors) console.log(`FAIL  ${error}`);
  console.log(errors.length ? `${errors.length} checks failed` : 'All checks passed');
  process.exitCode = errors.length ? 1 : 0;
}
