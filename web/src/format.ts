import { diffDays, type IsoDate, type TaskType } from "@plant-care/shared";

const weekday = new Intl.DateTimeFormat("de-DE", { weekday: "long", timeZone: "UTC" });
const dayMonth = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long", timeZone: "UTC" });
const short = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const weekdayShort = new Intl.DateTimeFormat("de-DE", { weekday: "short", timeZone: "UTC" });

const d = (iso: IsoDate) => new Date(`${iso}T00:00:00Z`);

export const fmtLong = (iso: IsoDate) => `${weekday.format(d(iso))}, ${dayMonth.format(d(iso))}`;
export const fmtShort = (iso: IsoDate) => short.format(d(iso));
export const fmtWeekday = (iso: IsoDate) => weekdayShort.format(d(iso)).replace(".", "");

/** "heute", "morgen", "in 3 Tagen", "vor 2 Tagen" */
export function relativeDay(iso: IsoDate, today: IsoDate): string {
  const n = diffDays(today, iso);
  if (n === 0) return "heute";
  if (n === 1) return "morgen";
  if (n === -1) return "gestern";
  if (n > 1) return n < 60 ? `in ${n} Tagen` : `am ${fmtShort(iso)}`;
  return -n < 60 ? `vor ${-n} Tagen` : `am ${fmtShort(iso)}`;
}

export function overdueText(days: number): string {
  if (days <= 0) return "";
  return days === 1 ? "1 Tag überfällig" : `${days} Tage überfällig`;
}

export const TASK_ICONS: Record<TaskType, string> = { water: "💧", fertilize: "🌱", repot: "🪴" };

export function fmtTime(iso: string): string {
  return new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }).format(
    new Date(iso),
  );
}

export function fmtDateTime(iso: string): string {
  return new Intl.DateTimeFormat("de-DE", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Berlin",
  }).format(new Date(iso));
}
