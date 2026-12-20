export function formatTenthClock(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const date = new Date(ms);
  const h = date.getHours();
  const hour12 = h % 12 || 12;
  const m = String(date.getMinutes()).padStart(2, "0");
  const s = String(date.getSeconds()).padStart(2, "0");
  const tenth = Math.floor(date.getMilliseconds() / 100);
  const ampm = h >= 12 ? "PM" : "AM";
  return `${hour12}:${m}:${s}.${tenth} ${ampm}`;
}
