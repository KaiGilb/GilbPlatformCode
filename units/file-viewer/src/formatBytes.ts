// A named copy of the source app's `formatBytes` (src/lib/format.ts lines 3-14, commit e45779dfba74085f10844e122e00acb6f3b41230).
// The library's `format` unit differs on NaN and negative sizes, so this copy keeps the app's own behaviour.

/** A compact human byte size (e.g. "4.2 KB"). */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}
