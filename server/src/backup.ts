import fs from "node:fs";
import path from "node:path";
import * as tar from "tar";
import type { DB } from "./db.ts";

/**
 * Erstellt ein Archiv plant-care-YYYY-MM-DD_HHMM.tar.gz mit
 *   plant-care.db   konsistente Kopie der Datenbank (SQLite-Backup-API)
 *   vapid.json      Push-Schlüssel (sonst müssen alle Geräte Push neu aktivieren)
 *   photos/         alle Fotos
 * und behält die neuesten `keep` Archive.
 */
export async function createBackup(opts: {
  db: DB;
  dataDir: string;
  backupDir: string;
  keep: number;
  now?: Date;
}): Promise<string> {
  const now = opts.now ?? new Date();
  fs.mkdirSync(opts.backupDir, { recursive: true });
  const staging = path.join(opts.dataDir, ".backup-staging");
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  try {
    await opts.db.backup(path.join(staging, "plant-care.db"));
    const stamp = now.toISOString().slice(0, 16).replace("T", "_").replace(":", "");
    const file = path.join(opts.backupDir, `plant-care-${stamp}.tar.gz`);
    const tmp = `${file}.part`;
    const entries = [".backup-staging/plant-care.db", "photos"];
    if (fs.existsSync(path.join(opts.dataDir, "vapid.json"))) entries.push("vapid.json");
    await tar.create(
      {
        file: tmp,
        gzip: true,
        cwd: opts.dataDir,
        portable: true,
        onWriteEntry: (entry) => {
          if (entry.path.startsWith(".backup-staging/")) entry.path = entry.path.slice(".backup-staging/".length);
        },
      },
      entries,
    );
    fs.chmodSync(tmp, 0o600); // enthält den privaten VAPID-Schlüssel
    fs.renameSync(tmp, file);
    pruneBackups(opts.backupDir, opts.keep);
    return file;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

export function listBackups(backupDir: string): string[] {
  if (!fs.existsSync(backupDir)) return [];
  return fs
    .readdirSync(backupDir)
    .filter((f) => /^plant-care-.*\.tar\.gz$/.test(f))
    .sort();
}

export function pruneBackups(backupDir: string, keep: number): void {
  const files = listBackups(backupDir);
  for (const f of files.slice(0, Math.max(0, files.length - keep))) {
    fs.rmSync(path.join(backupDir, f), { force: true });
  }
}

/**
 * Stellt ein Archiv in ein (leeres oder vorhandenes) Datenverzeichnis wieder
 * her. Der Server darf dabei nicht laufen. Bestehende Daten werden vorher
 * nach data/.before-restore-<Zeit> verschoben.
 */
export async function restoreBackup(archive: string, dataDir: string): Promise<string | null> {
  if (!fs.existsSync(archive)) throw new Error(`Archiv nicht gefunden: ${archive}`);
  fs.mkdirSync(dataDir, { recursive: true });
  let moved: string | null = null;
  const existing = fs.readdirSync(dataDir).filter((f) => !f.startsWith(".before-restore-"));
  if (existing.length > 0) {
    moved = path.join(dataDir, `.before-restore-${Date.now()}`);
    fs.mkdirSync(moved);
    for (const f of existing) fs.renameSync(path.join(dataDir, f), path.join(moved, f));
  }
  await tar.extract({ file: archive, cwd: dataDir, strict: true });
  if (!fs.existsSync(path.join(dataDir, "plant-care.db"))) {
    throw new Error("Im Archiv fehlt plant-care.db");
  }
  return moved;
}
