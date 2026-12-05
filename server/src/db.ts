import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export type DB = Database.Database;

/**
 * Migrationen werden der Reihe nach ausgeführt. Bestehende Einträge nie
 * ändern, nur neue anhängen. Der Stand steht in PRAGMA user_version.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE rooms (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
  );

  CREATE TABLE sessions (
    id            INTEGER PRIMARY KEY,
    token_hash    TEXT NOT NULL UNIQUE,
    device_name   TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    last_seen_at  TEXT NOT NULL,
    expires_at    TEXT NOT NULL
  );

  CREATE TABLE plants (
    id                 INTEGER PRIMARY KEY,
    name               TEXT NOT NULL,
    species_id         TEXT,
    room_id            INTEGER NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
    light              TEXT NOT NULL CHECK (light IN ('hell','halbschattig','schattig')),
    pot_size_cm        INTEGER,
    photo              TEXT,
    notes              TEXT NOT NULL DEFAULT '',
    water_summer_days  INTEGER,
    water_winter_days  INTEGER,
    fertilize_days     INTEGER,
    repot_months       INTEGER,
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
  );

  CREATE TABLE care_events (
    id           INTEGER PRIMARY KEY,
    plant_id     INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
    type         TEXT NOT NULL CHECK (type IN ('water','fertilize','repot')),
    date         TEXT NOT NULL,
    source       TEXT NOT NULL CHECK (source IN ('task','edit')),
    prev_snooze  TEXT,
    session_id   INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
    created_at   TEXT NOT NULL
  );
  CREATE INDEX care_events_plant_type_date ON care_events (plant_id, type, date);

  CREATE TABLE snoozes (
    plant_id    INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
    type        TEXT NOT NULL CHECK (type IN ('water','fertilize','repot')),
    until_date  TEXT NOT NULL,
    PRIMARY KEY (plant_id, type)
  );

  CREATE TABLE push_subscriptions (
    id          INTEGER PRIMARY KEY,
    session_id  INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
    endpoint    TEXT NOT NULL UNIQUE,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    last_ok_at  TEXT,
    last_error  TEXT,
    fail_count  INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE settings (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  );

  CREATE TABLE push_log (
    date        TEXT PRIMARY KEY,
    checked_at  TEXT NOT NULL,
    task_count  INTEGER NOT NULL,
    sent        INTEGER NOT NULL
  );
  `,
];

export function openDatabase(dataDir: string): DB {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, "plant-care.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}

export function migrate(db: DB): void {
  const current = db.pragma("user_version", { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}
