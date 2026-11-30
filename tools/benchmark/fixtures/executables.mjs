// A fake /api/executables answer. It is the same on every run (a fixed seed),
// and shaped like a real list: many files share a directory (about 9,000
// distinct) or a name (about 70,000 distinct in the full list, some differing
// only in case), sizes and times are mostly distinct, and directories are long.

// As many items as a full scan of a typical Windows machine
export const fullScanCount = 271962;

export function fakeExecutables(count = fullScanCount) {
  const exts = ['exe', 'dll', 'ps1', 'msi', 'bin', 'sys', 'bat'];
  const categories = ['Executable', 'Library', 'Script', 'Installer', 'Other'];
  let seed = 1;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const items = [];
  for (let i = 0; i < count; i++) {
    const d = Math.floor(random() * 30000);
    items.push({
      Name: `${i % 3 ? 'file' : 'File'}${Math.floor(random() * 120000)}.${exts[i % 7]}`,
      Directory: `C:\\Program Files\\Vendor${d % 300}\\Product${d}\\sub\\folder with a fairly long name ${d % 17}`,
      Size: Math.floor(random() * 5e7),
      Modified: new Date(Date.UTC(2020, 0, 1) + Math.floor(random() * 1.5e11)).toISOString().replace(/\.\d+Z$/, '+00:00'),
      Category: categories[i % 5],
    });
  }
  return { computerName: 'BENCH', generatedAt: '2026-01-01T10:00:00+00:00', categories, items };
}
