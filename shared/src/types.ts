import type { IsoDate } from "./dates.ts";

export const TASK_TYPES = ["water", "fertilize", "repot"] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export const LIGHT_LEVELS = ["hell", "halbschattig", "schattig"] as const;
export type Light = (typeof LIGHT_LEVELS)[number];

export const TASK_LABELS: Record<TaskType, string> = {
  water: "Gießen",
  fertilize: "Düngen",
  repot: "Umtopfen",
};

export const TASK_DONE_LABELS: Record<TaskType, string> = {
  water: "Gegossen",
  fertilize: "Gedüngt",
  repot: "Umgetopft",
};

export const LIGHT_LABELS: Record<Light, string> = {
  hell: "Hell",
  halbschattig: "Halbschattig",
  schattig: "Schattig",
};

/** Ein Eintrag der eingebauten Pflanzenliste (shared/data/species.json). */
export interface Species {
  id: string;
  name_de: string;
  name_bot: string;
  /** Gießintervall in Tagen, April bis September. */
  water_summer_days: number;
  /** Gießintervall in Tagen, Oktober bis März. */
  water_winter_days: number;
  /** Düngeintervall in Tagen innerhalb der Düngesaison; null = nicht düngen. */
  fertilize_days: number | null;
  /** Monate (1 bis 12), in denen gedüngt wird. */
  fertilize_months: number[];
  /** Umtopfintervall in Monaten; null = nicht planen. */
  repot_months: number | null;
  hint: string;
  /** Felder, deren Wert besonders unsicher ist und geprüft werden sollte. */
  uncertain: string[];
}

/** Manuelle Überschreibungen pro Pflanze. null = Wert der Art verwenden. */
export interface IntervalOverrides {
  waterSummerDays: number | null;
  waterWinterDays: number | null;
  fertilizeDays: number | null;
  repotMonths: number | null;
}

export type TaskStatus = "overdue" | "due" | "upcoming";

export interface TaskDue {
  type: TaskType;
  /** Fälligkeitsdatum; null = nicht geplant (z. B. Umtopfdatum unbekannt). */
  due: IsoDate | null;
  status: TaskStatus | null;
  /** Tage überfällig (> 0), 0 = heute, negativ = in der Zukunft. */
  daysOverdue: number | null;
  /** Wirksames Intervall bei der letzten Erledigung (Tage bzw. Monate beim Umtopfen). */
  interval: number | null;
  snoozedUntil: IsoDate | null;
}
