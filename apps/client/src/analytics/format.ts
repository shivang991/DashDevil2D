export function percent(value: number | null) {
  return value === null
    ? "—"
    : value.toLocaleString(undefined, { style: "percent", maximumFractionDigits: 1 });
}
export function duration(value: number | null) {
  if (value === null) return "—";
  const seconds = Math.round(value);
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m ${seconds % 60}s`;
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}
