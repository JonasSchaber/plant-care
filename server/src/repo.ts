import {
  TASK_TYPES,
  addDays,
  computeTasks,
  getSpecies,
  type IntervalOverrides,
  type IsoDate,
  type Light,
  type TaskDue,
  type TaskType,
} from "@plant-care/shared";
import type { DB } from "./db.ts";

// ---------- Zeilen ----------

export interface RoomRow {
  id: number;
  name: string;
  sort_order: number;
}

export interface PlantRow {
  id: number;
  name: string;
  species_id: string | null;
  room_id: number;
  room_name: string;
  light: Light;
  pot_size_cm: number | null;
  photo: string | null;
  notes: string;
  water_summer_days: number | null;
  water_winter_days: number | null;
  fertilize_days: number | null;
  repot_months: number | null;
  created_at: string;
  updated_at: string;
}

export interface PlantInput {
  name: string;
  speciesId: string | null;
  roomId: number;
  light: Light;
  potSizeCm: number | null;
  notes: string;
  overrides: IntervalOverrides;
  last: Partial<Record<TaskType, IsoDate | null>>;
}

export interface PlantView {
  id: number;
  name: string;
  speciesId: string | null;
  speciesName: string | null;
  speciesBotanical: string | null;
  roomId: number;
  roomName: string;
  light: Light;
  potSizeCm: number | null;
  notes: string;
  photoUrl: string | null;
  thumbUrl: string | null;
  overrides: IntervalOverrides;
  last: Record<TaskType, IsoDate | null>;
  tasks: TaskDue[];
  createdAt: string;
  updatedAt: string;
}

export interface TaskItem {
  plantId: number;
  plantName: string;
  roomId: number;
  roomName: string;
  thumbUrl: string | null;
  type: TaskType;
  due: IsoDate;
  status: "overdue" | "due" | "upcoming";
  daysOverdue: number;
  snoozedUntil: IsoDate | null;
  /** Gesetzt, wenn die Aufgabe heute schon erledigt wurde (für Rückgängig). */
  doneEventId: number | null;
}

export class NotFoundError extends Error {
  statusCode = 404;
}
export class ConflictError extends Error {
  statusCode = 409;
}

export function photoUrls(photo: string | null) {
  if (!photo) return { photoUrl: null, thumbUrl: null };
  return {
    photoUrl: `/api/v1/photos/${photo}.webp`,
    thumbUrl: `/api/v1/photos/${photo}_t.webp`,
  };
}

const PLANT_SELECT = `
  SELECT p.*, r.name AS room_name
  FROM plants p JOIN rooms r ON r.id = p.room_id
`;

export class Repo {
  constructor(private db: DB) {}

  // ---------- Zimmer ----------

  listRooms(): (RoomRow & { plant_count: number })[] {
    return this.db
      .prepare(
        `SELECT r.id, r.name, r.sort_order, COUNT(p.id) AS plant_count
         FROM rooms r LEFT JOIN plants p ON p.room_id = r.id
         GROUP BY r.id ORDER BY r.sort_order, r.name COLLATE NOCASE`,
      )
      .all() as (RoomRow & { plant_count: number })[];
  }

  getRoom(id: number): RoomRow | null {
    return (this.db.prepare(`SELECT id, name, sort_order FROM rooms WHERE id = ?`).get(id) as RoomRow) ?? null;
  }

  createRoom(name: string, now: string): RoomRow {
    const existing = this.db.prepare(`SELECT id FROM rooms WHERE name = ? COLLATE NOCASE`).get(name);
    if (existing) throw new ConflictError("Ein Zimmer mit diesem Namen gibt es schon.");
    const max = this.db.prepare(`SELECT COALESCE(MAX(sort_order), -1) AS m FROM rooms`).get() as { m: number };
    const info = this.db
      .prepare(`INSERT INTO rooms (name, sort_order, created_at) VALUES (?, ?, ?)`)
      .run(name, max.m + 1, now);
    return this.getRoom(Number(info.lastInsertRowid))!;
  }

  updateRoom(id: number, patch: { name?: string; sortOrder?: number }): RoomRow {
    const room = this.getRoom(id);
    if (!room) throw new NotFoundError("Zimmer nicht gefunden.");
    if (patch.name !== undefined) {
      const clash = this.db
        .prepare(`SELECT id FROM rooms WHERE name = ? COLLATE NOCASE AND id <> ?`)
        .get(patch.name, id);
      if (clash) throw new ConflictError("Ein Zimmer mit diesem Namen gibt es schon.");
    }
    this.db
      .prepare(`UPDATE rooms SET name = ?, sort_order = ? WHERE id = ?`)
      .run(patch.name ?? room.name, patch.sortOrder ?? room.sort_order, id);
    return this.getRoom(id)!;
  }

  deleteRoom(id: number): void {
    const count = this.db.prepare(`SELECT COUNT(*) AS c FROM plants WHERE room_id = ?`).get(id) as { c: number };
    if (count.c > 0) throw new ConflictError("In diesem Zimmer stehen noch Pflanzen.");
    const info = this.db.prepare(`DELETE FROM rooms WHERE id = ?`).run(id);
    if (info.changes === 0) throw new NotFoundError("Zimmer nicht gefunden.");
  }

  // ---------- Pflanzen ----------

  private plantRows(where = "", ...params: unknown[]): PlantRow[] {
    return this.db
      .prepare(`${PLANT_SELECT} ${where} ORDER BY r.sort_order, r.name COLLATE NOCASE, p.name COLLATE NOCASE`)
      .all(...params) as PlantRow[];
  }

  getPlantRow(id: number): PlantRow | null {
    return this.plantRows("WHERE p.id = ?", id)[0] ?? null;
  }

  /** Letzte Erledigung je Pflanze und Aufgabe. */
  private lastDates(): Map<number, Record<TaskType, IsoDate | null>> {
    const rows = this.db
      .prepare(`SELECT plant_id, type, MAX(date) AS date FROM care_events GROUP BY plant_id, type`)
      .all() as { plant_id: number; type: TaskType; date: string }[];
    const map = new Map<number, Record<TaskType, IsoDate | null>>();
    for (const r of rows) {
      const entry = map.get(r.plant_id) ?? { water: null, fertilize: null, repot: null };
      entry[r.type] = r.date;
      map.set(r.plant_id, entry);
    }
    return map;
  }

  private snoozeMap(): Map<number, Partial<Record<TaskType, IsoDate>>> {
    const rows = this.db.prepare(`SELECT plant_id, type, until_date FROM snoozes`).all() as {
      plant_id: number;
      type: TaskType;
      until_date: string;
    }[];
    const map = new Map<number, Partial<Record<TaskType, IsoDate>>>();
    for (const r of rows) {
      const entry = map.get(r.plant_id) ?? {};
      entry[r.type] = r.until_date;
      map.set(r.plant_id, entry);
    }
    return map;
  }

  private toView(
    row: PlantRow,
    last: Record<TaskType, IsoDate | null>,
    snoozes: Partial<Record<TaskType, IsoDate>>,
    today: IsoDate,
  ): PlantView {
    const species = getSpecies(row.species_id);
    const overrides: IntervalOverrides = {
      waterSummerDays: row.water_summer_days,
      waterWinterDays: row.water_winter_days,
      fertilizeDays: row.fertilize_days,
      repotMonths: row.repot_months,
    };
    return {
      id: row.id,
      name: row.name,
      speciesId: row.species_id,
      speciesName: species?.name_de ?? null,
      speciesBotanical: species?.name_bot ?? null,
      roomId: row.room_id,
      roomName: row.room_name,
      light: row.light,
      potSizeCm: row.pot_size_cm,
      notes: row.notes,
      ...photoUrls(row.photo),
      overrides,
      last,
      tasks: computeTasks({ species, light: row.light, overrides, last, snoozes, today }),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listPlants(today: IsoDate): PlantView[] {
    const last = this.lastDates();
    const snoozes = this.snoozeMap();
    return this.plantRows().map((r) =>
      this.toView(r, last.get(r.id) ?? { water: null, fertilize: null, repot: null }, snoozes.get(r.id) ?? {}, today),
    );
  }

  getPlant(id: number, today: IsoDate): PlantView {
    const row = this.getPlantRow(id);
    if (!row) throw new NotFoundError("Pflanze nicht gefunden.");
    const last = this.lastDates().get(id) ?? { water: null, fertilize: null, repot: null };
    return this.toView(row, last, this.snoozeMap().get(id) ?? {}, today);
  }

  private assertRoom(roomId: number) {
    if (!this.getRoom(roomId)) throw new NotFoundError("Zimmer nicht gefunden.");
  }

  createPlant(input: PlantInput, now: string, sessionId: number | null): number {
    this.assertRoom(input.roomId);
    return this.db.transaction(() => {
      const info = this.db
        .prepare(
          `INSERT INTO plants (name, species_id, room_id, light, pot_size_cm, notes,
             water_summer_days, water_winter_days, fertilize_days, repot_months, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.name,
          input.speciesId,
          input.roomId,
          input.light,
          input.potSizeCm,
          input.notes,
          input.overrides.waterSummerDays,
          input.overrides.waterWinterDays,
          input.overrides.fertilizeDays,
          input.overrides.repotMonths,
          now,
          now,
        );
      const id = Number(info.lastInsertRowid);
      for (const type of TASK_TYPES) {
        const date = input.last[type];
        if (date) this.setLastDate(id, type, date, now, sessionId);
      }
      return id;
    })();
  }

  updatePlant(id: number, patch: Partial<PlantInput>, now: string, sessionId: number | null): void {
    const row = this.getPlantRow(id);
    if (!row) throw new NotFoundError("Pflanze nicht gefunden.");
    if (patch.roomId !== undefined) this.assertRoom(patch.roomId);
    const o = patch.overrides;
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE plants SET name = ?, species_id = ?, room_id = ?, light = ?, pot_size_cm = ?, notes = ?,
             water_summer_days = ?, water_winter_days = ?, fertilize_days = ?, repot_months = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          patch.name ?? row.name,
          patch.speciesId !== undefined ? patch.speciesId : row.species_id,
          patch.roomId ?? row.room_id,
          patch.light ?? row.light,
          patch.potSizeCm !== undefined ? patch.potSizeCm : row.pot_size_cm,
          patch.notes ?? row.notes,
          o ? o.waterSummerDays : row.water_summer_days,
          o ? o.waterWinterDays : row.water_winter_days,
          o ? o.fertilizeDays : row.fertilize_days,
          o ? o.repotMonths : row.repot_months,
          now,
          id,
        );
      for (const type of TASK_TYPES) {
        const date = patch.last?.[type];
        if (date) this.setLastDate(id, type, date, now, sessionId);
      }
    })();
  }

  setPhoto(id: number, photo: string | null, now: string): string | null {
    const row = this.getPlantRow(id);
    if (!row) throw new NotFoundError("Pflanze nicht gefunden.");
    this.db.prepare(`UPDATE plants SET photo = ?, updated_at = ? WHERE id = ?`).run(photo, now, id);
    return row.photo;
  }

  /** Löscht die Pflanze und gibt den Namen des alten Fotos zurück. */
  deletePlant(id: number): string | null {
    const row = this.getPlantRow(id);
    if (!row) throw new NotFoundError("Pflanze nicht gefunden.");
    this.db.prepare(`DELETE FROM plants WHERE id = ?`).run(id);
    return row.photo;
  }

  /**
   * Setzt "zuletzt erledigt" aus dem Formular. Liegt das neue Datum vor der
   * bisher letzten Erledigung, gilt das als Korrektur: spätere Einträge
   * dieser Aufgabe werden entfernt.
   */
  private setLastDate(plantId: number, type: TaskType, date: IsoDate, now: string, sessionId: number | null) {
    const cur = this.db
      .prepare(`SELECT MAX(date) AS d FROM care_events WHERE plant_id = ? AND type = ?`)
      .get(plantId, type) as { d: string | null };
    if (cur.d === date) return;
    if (cur.d && date < cur.d) {
      this.db.prepare(`DELETE FROM care_events WHERE plant_id = ? AND type = ? AND date > ?`).run(plantId, type, date);
      const exists = this.db
        .prepare(`SELECT 1 FROM care_events WHERE plant_id = ? AND type = ? AND date = ?`)
        .get(plantId, type, date);
      if (exists) return;
    }
    this.db
      .prepare(
        `INSERT INTO care_events (plant_id, type, date, source, session_id, created_at) VALUES (?, ?, ?, 'edit', ?, ?)`,
      )
      .run(plantId, type, date, sessionId, now);
  }

  // ---------- Erledigen, Rückgängig, Verschieben ----------

  completeTask(plantId: number, type: TaskType, date: IsoDate, now: string, sessionId: number | null): number {
    if (!this.getPlantRow(plantId)) throw new NotFoundError("Pflanze nicht gefunden.");
    return this.db.transaction(() => {
      const snooze = this.db
        .prepare(`SELECT until_date FROM snoozes WHERE plant_id = ? AND type = ?`)
        .get(plantId, type) as { until_date: string } | undefined;
      this.db.prepare(`DELETE FROM snoozes WHERE plant_id = ? AND type = ?`).run(plantId, type);
      const info = this.db
        .prepare(
          `INSERT INTO care_events (plant_id, type, date, source, prev_snooze, session_id, created_at)
           VALUES (?, ?, ?, 'task', ?, ?, ?)`,
        )
        .run(plantId, type, date, snooze?.until_date ?? null, sessionId, now);
      return Number(info.lastInsertRowid);
    })();
  }

  /** Macht eine Erledigung rückgängig und stellt einen vorherigen Aufschub wieder her. */
  undoEvent(eventId: number): { plantId: number; type: TaskType } {
    const ev = this.db
      .prepare(`SELECT id, plant_id, type, prev_snooze FROM care_events WHERE id = ?`)
      .get(eventId) as { id: number; plant_id: number; type: TaskType; prev_snooze: string | null } | undefined;
    if (!ev) throw new NotFoundError("Eintrag nicht gefunden.");
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM care_events WHERE id = ?`).run(eventId);
      if (ev.prev_snooze) {
        this.db
          .prepare(
            `INSERT INTO snoozes (plant_id, type, until_date) VALUES (?, ?, ?)
             ON CONFLICT (plant_id, type) DO UPDATE SET until_date = excluded.until_date`,
          )
          .run(ev.plant_id, ev.type, ev.prev_snooze);
      }
    })();
    return { plantId: ev.plant_id, type: ev.type };
  }

  snooze(plantId: number, type: TaskType, days: number, today: IsoDate): IsoDate {
    if (!this.getPlantRow(plantId)) throw new NotFoundError("Pflanze nicht gefunden.");
    const until = addDays(today, days);
    this.db
      .prepare(
        `INSERT INTO snoozes (plant_id, type, until_date) VALUES (?, ?, ?)
         ON CONFLICT (plant_id, type) DO UPDATE SET until_date = excluded.until_date`,
      )
      .run(plantId, type, until);
    return until;
  }

  clearSnooze(plantId: number, type: TaskType): void {
    this.db.prepare(`DELETE FROM snoozes WHERE plant_id = ? AND type = ?`).run(plantId, type);
  }

  listEvents(plantId: number, limit = 100) {
    if (!this.getPlantRow(plantId)) throw new NotFoundError("Pflanze nicht gefunden.");
    return this.db
      .prepare(
        `SELECT e.id, e.type, e.date, e.source, e.created_at AS createdAt, s.device_name AS deviceName
         FROM care_events e LEFT JOIN sessions s ON s.id = e.session_id
         WHERE e.plant_id = ? ORDER BY e.date DESC, e.id DESC LIMIT ?`,
      )
      .all(plantId, limit) as {
      id: number;
      type: TaskType;
      date: string;
      source: "task" | "edit";
      createdAt: string;
      deviceName: string | null;
    }[];
  }

  // ---------- Heute ----------

  today(today: IsoDate, previewDays = 7) {
    const plants = this.listPlants(today);
    const doneToday = this.db
      .prepare(`SELECT id, plant_id, type FROM care_events WHERE date = ? AND source = 'task' ORDER BY id`)
      .all(today) as { id: number; plant_id: number; type: TaskType }[];

    const open: TaskItem[] = [];
    const upcoming: TaskItem[] = [];
    const byId = new Map(plants.map((p) => [p.id, p]));
    const item = (p: PlantView, t: TaskDue, doneEventId: number | null): TaskItem => ({
      plantId: p.id,
      plantName: p.name,
      roomId: p.roomId,
      roomName: p.roomName,
      thumbUrl: p.thumbUrl,
      type: t.type,
      due: t.due!,
      status: t.status!,
      daysOverdue: t.daysOverdue!,
      snoozedUntil: t.snoozedUntil,
      doneEventId,
    });

    for (const p of plants) {
      for (const t of p.tasks) {
        if (!t.due || t.daysOverdue == null) continue;
        if (t.daysOverdue >= 0) open.push(item(p, t, null));
        else if (-t.daysOverdue <= previewDays) upcoming.push(item(p, t, null));
      }
    }

    // Heute Erledigtes bleibt abgehakt sichtbar (letzte Erledigung je Pflanze und Aufgabe).
    const latestDone = new Map<string, number>();
    for (const d of doneToday) latestDone.set(`${d.plant_id}:${d.type}`, d.id);
    const done: TaskItem[] = [];
    for (const [key, eventId] of latestDone) {
      const [pid, type] = key.split(":") as [string, TaskType];
      const p = byId.get(Number(pid));
      if (!p) continue;
      const alreadyOpen = open.some((o) => o.plantId === p.id && o.type === type);
      if (alreadyOpen) continue;
      done.push({
        plantId: p.id,
        plantName: p.name,
        roomId: p.roomId,
        roomName: p.roomName,
        thumbUrl: p.thumbUrl,
        type,
        due: today,
        status: "due",
        daysOverdue: 0,
        snoozedUntil: null,
        doneEventId: eventId,
      });
    }

    const roomOrder = new Map(this.listRooms().map((r, i) => [r.id, i]));
    const groups = new Map<number, { roomId: number; roomName: string; tasks: TaskItem[] }>();
    for (const t of [...open, ...done]) {
      const g = groups.get(t.roomId) ?? { roomId: t.roomId, roomName: t.roomName, tasks: [] };
      g.tasks.push(t);
      groups.set(t.roomId, g);
    }
    const typeOrder: Record<TaskType, number> = { water: 0, fertilize: 1, repot: 2 };
    const sortedGroups = [...groups.values()].sort(
      (a, b) => (roomOrder.get(a.roomId) ?? 0) - (roomOrder.get(b.roomId) ?? 0),
    );
    for (const g of sortedGroups) {
      g.tasks.sort(
        (a, b) =>
          Number(a.doneEventId != null) - Number(b.doneEventId != null) ||
          b.daysOverdue - a.daysOverdue ||
          a.plantName.localeCompare(b.plantName, "de") ||
          typeOrder[a.type] - typeOrder[b.type],
      );
    }

    const days: { date: IsoDate; tasks: TaskItem[] }[] = [];
    for (let i = 1; i <= previewDays; i++) {
      const date = addDays(today, i);
      const tasks = upcoming
        .filter((t) => t.due === date)
        .sort((a, b) => a.plantName.localeCompare(b.plantName, "de") || typeOrder[a.type] - typeOrder[b.type]);
      days.push({ date, tasks });
    }

    return {
      date: today,
      counts: {
        open: open.length,
        overdue: open.filter((t) => t.status === "overdue").length,
        done: done.length,
      },
      groups: sortedGroups,
      upcoming: days,
    };
  }

  // ---------- Einstellungen ----------

  getSetting(key: string): string | null {
    const row = this.db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`)
      .run(key, value);
  }
}
