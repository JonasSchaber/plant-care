/**
 * Kalenderdaten als Zeichenketten "YYYY-MM-DD".
 *
 * Die App rechnet nur mit ganzen Tagen. Uhrzeiten und Sommerzeit spielen für
 * die Fälligkeit keine Rolle. Intern wird mit UTC-Mitternacht gerechnet, damit
 * die Zeitzone des Servers keinen Einfluss hat.
 */
export type IsoDate = string;

export const APP_TIME_ZONE = "Europe/Berlin";

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(value: string): boolean {
  const m = ISO_RE.exec(value);
  if (!m) return false;
  const d = toUtc(value);
  return formatUtc(d) === value;
}

function toUtc(date: IsoDate): Date {
  const m = ISO_RE.exec(date);
  if (!m) throw new Error(`Ungültiges Datum: ${date}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function formatUtc(d: Date): IsoDate {
  const y = d.getUTCFullYear().toString().padStart(4, "0");
  const mo = (d.getUTCMonth() + 1).toString().padStart(2, "0");
  const da = d.getUTCDate().toString().padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return formatUtc(d);
}

/** Addiert Monate; ein Monatsende wird gekappt (31.01. + 1 Monat = 28./29.02.). */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const d = toUtc(date);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return formatUtc(target);
}

/** Anzahl Tage von a bis b (positiv, wenn b nach a liegt). */
export function diffDays(a: IsoDate, b: IsoDate): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);
}

/** Monat 1 bis 12. */
export function monthOf(date: IsoDate): number {
  return toUtc(date).getUTCMonth() + 1;
}

export function maxDate(a: IsoDate, b: IsoDate): IsoDate {
  return a >= b ? a : b;
}

/** Kalenderdatum eines Zeitpunkts in Europe/Berlin. */
export function dateInZone(instant: Date, timeZone: string = APP_TIME_ZONE): IsoDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Uhrzeit "HH:MM" eines Zeitpunkts in Europe/Berlin. */
export function timeInZone(instant: Date, timeZone: string = APP_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("hour")}:${get("minute")}`;
}

export function todayInBerlin(now: Date = new Date()): IsoDate {
  return dateInZone(now, APP_TIME_ZONE);
}
