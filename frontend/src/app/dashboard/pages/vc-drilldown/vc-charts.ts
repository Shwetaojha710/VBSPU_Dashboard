const indian = new Intl.NumberFormat('en-IN');

export function fmt(n: number): string {
  return indian.format(Math.round(n || 0));
}

export function rupees(n: number): string {
  return `₹ ${fmt(n)}`;
}

/** Axis-friendly Indian short form: 12.5K, 3.4L, 1.2Cr. */
export function shortIndian(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e7) return `${Math.round(v / 1e5) / 100}Cr`;
  if (a >= 1e5) return `${Math.round(v / 1e3) / 100}L`;
  if (a >= 1e3) return `${Math.round(v / 100) / 10}K`;
  return String(Math.round(v));
}

export function pct(part: number, whole: number): string {
  if (!whole) return '0%';
  return `${Math.round((part / whole) * 1000) / 10}%`;
}

export const PALETTE = ['#1f4b7a', '#2563eb', '#16a34a', '#ea580c', '#f59e0b', '#dc2626', '#6d28d9', '#0f766e', '#db2777', '#64748b'];
