const counters = new Map<string, number>();
const durations = new Map<string, { sum: number; count: number }>();
export function inc(name: string, labels: Record<string, string | number> = {}, by = 1) {
  const key = `${name}${fmt(labels)}`;
  counters.set(key, (counters.get(key) ?? 0) + by);
}
export function observe(name: string, ms: number, labels: Record<string, string | number> = {}) {
  const key = `${name}${fmt(labels)}`;
  const d = durations.get(key) ?? { sum: 0, count: 0 };
  d.sum += ms; d.count += 1; durations.set(key, d);
}
function fmt(l: Record<string, string | number>) {
  const e = Object.entries(l);
  return e.length ? `{${e.map(([k, v]) => `${k}="${v}"`).join(",")}}` : "";
}
export function render(): string {
  const lines: string[] = [];
  for (const [k, v] of counters) lines.push(`${k} ${v}`);
  for (const [k, d] of durations) {
    const i = k.indexOf("{");
    const base = i < 0 ? k : k.slice(0, i), lab = i < 0 ? "" : k.slice(i);
    lines.push(`${base}_sum${lab} ${d.sum.toFixed(1)}`, `${base}_count${lab} ${d.count}`);
  }
  return lines.join("\n") + "\n";
}
