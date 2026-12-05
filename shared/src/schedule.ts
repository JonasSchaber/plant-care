/**
 * Fälligkeitsberechnung für die Pflegeaufgaben.
 *
 * Regeln:
 * - Fälligkeit = letztes Erledigungsdatum + Intervall.
 * - Sommer = April bis September, Winter = Oktober bis März (Nordhalbkugel).
 *   Maßgeblich ist die Jahreszeit am Tag der letzten Erledigung.
 * - Licht verändert nur das Gießintervall der Art (hell 1,0, halbschattig 1,2,
 *   schattig 1,4). Manuell überschriebene Intervalle gelten unverändert.
 * - Düngen nur innerhalb der Düngesaison der Art. Fällt der Termin außerhalb,
 *   rückt er auf den 1. des nächsten Saisonmonats.
 * - Ohne bisherige Erledigung sind Gießen und Düngen heute fällig (Düngen
 *   frühestens mit Saisonbeginn). Umtopfen wird ohne bekanntes Datum nicht geplant.
 * - "Erde noch feucht" verschiebt auf ein Datum; es gilt der spätere Termin.
 *
 * Die Funktion ist rein: Das heutige Datum wird übergeben.
 */
import { addDays, addMonths, diffDays, maxDate, monthOf, type IsoDate } from "./dates.ts";
import {
  TASK_TYPES,
  type IntervalOverrides,
  type Light,
  type Species,
  type TaskDue,
  type TaskStatus,
  type TaskType,
} from "./types.ts";

export const SUMMER_MONTHS = [4, 5, 6, 7, 8, 9] as const;

/** Richtwerte, bei Bedarf hier anpassen. */
export const LIGHT_WATER_FACTOR: Record<Light, number> = {
  hell: 1.0,
  halbschattig: 1.2,
  schattig: 1.4,
};

/** Düngesaison für "Sonstige". */
export const DEFAULT_FERTILIZE_MONTHS = [3, 4, 5, 6, 7, 8, 9];

/** Rückfallwert, falls bei "Sonstige" kein Gießintervall gesetzt ist. */
const FALLBACK_WATER_DAYS = 7;

export type SpeciesIntervals = Pick<
  Species,
  | "water_summer_days"
  | "water_winter_days"
  | "fertilize_days"
  | "fertilize_months"
  | "repot_months"
>;

export interface ScheduleInput {
  /** null = Art "Sonstige", dann gelten nur die Überschreibungen. */
  species: SpeciesIntervals | null;
  light: Light;
  overrides: IntervalOverrides;
  last: Partial<Record<TaskType, IsoDate | null>>;
  snoozes?: Partial<Record<TaskType, IsoDate | null>>;
  today: IsoDate;
}

export function isSummer(date: IsoDate): boolean {
  return (SUMMER_MONTHS as readonly number[]).includes(monthOf(date));
}

/** Gießintervall in Tagen für eine Erledigung am angegebenen Datum. */
export function waterIntervalAt(
  input: Pick<ScheduleInput, "species" | "light" | "overrides">,
  date: IsoDate,
): number {
  const summer = isSummer(date);
  const override = summer ? input.overrides.waterSummerDays : input.overrides.waterWinterDays;
  if (override != null) return Math.max(1, override);
  if (!input.species) return FALLBACK_WATER_DAYS;
  const base = summer ? input.species.water_summer_days : input.species.water_winter_days;
  return Math.max(1, Math.round(base * LIGHT_WATER_FACTOR[input.light]));
}

export function fertilizeIntervalDays(input: Pick<ScheduleInput, "species" | "overrides">) {
  return input.overrides.fertilizeDays ?? input.species?.fertilize_days ?? null;
}

export function fertilizeMonths(input: Pick<ScheduleInput, "species">): number[] {
  return input.species ? input.species.fertilize_months : DEFAULT_FERTILIZE_MONTHS;
}

export function repotIntervalMonths(input: Pick<ScheduleInput, "species" | "overrides">) {
  return input.overrides.repotMonths ?? input.species?.repot_months ?? null;
}

/** Erstes Datum ab `date` (einschließlich), das in einem der Monate liegt. */
export function nextDateInMonths(date: IsoDate, months: number[]): IsoDate | null {
  if (months.length === 0) return null;
  if (months.includes(monthOf(date))) return date;
  const first = `${date.slice(0, 7)}-01`;
  for (let i = 1; i <= 12; i++) {
    const candidate = addMonths(first, i);
    if (months.includes(monthOf(candidate))) return candidate;
  }
  return null;
}

function statusFor(due: IsoDate, today: IsoDate): { status: TaskStatus; daysOverdue: number } {
  const daysOverdue = diffDays(due, today);
  const status: TaskStatus = daysOverdue > 0 ? "overdue" : daysOverdue === 0 ? "due" : "upcoming";
  return { status, daysOverdue };
}

export function computeTask(input: ScheduleInput, type: TaskType): TaskDue {
  const last = input.last[type] ?? null;
  const snoozedUntil = input.snoozes?.[type] ?? null;
  let due: IsoDate | null = null;
  let interval: number | null = null;

  if (type === "water") {
    interval = waterIntervalAt(input, last ?? input.today);
    due = last ? addDays(last, interval) : input.today;
  } else if (type === "fertilize") {
    interval = fertilizeIntervalDays(input);
    if (interval != null) {
      const base = last ? addDays(last, interval) : input.today;
      due = nextDateInMonths(base, fertilizeMonths(input));
    }
  } else {
    interval = repotIntervalMonths(input);
    if (interval != null && last) due = addMonths(last, interval);
  }

  if (due && snoozedUntil) due = maxDate(due, snoozedUntil);
  if (!due) {
    return { type, due: null, status: null, daysOverdue: null, interval, snoozedUntil };
  }
  return { type, due, ...statusFor(due, input.today), interval, snoozedUntil };
}

export function computeTasks(input: ScheduleInput): TaskDue[] {
  return TASK_TYPES.map((t) => computeTask(input, t));
}
