import path from "node:path";

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  backupDir: string;
  backupKeep: number;
  /** Uhrzeit "HH:MM" (Europe/Berlin) für das tägliche Backup; leer = aus. */
  backupTime: string;
  /** Klartext-Passwort (einfach) oder scrypt-Hash (empfohlen). */
  password: string | null;
  passwordHash: string | null;
  /** Öffentliche Adresse, z. B. https://jonas-plants.duckdns.org */
  publicUrl: string | null;
  vapidSubject: string;
  cookieSecure: boolean;
  trustProxy: boolean;
  /** Verzeichnis mit dem gebauten Frontend; null = keins ausliefern. */
  webDir: string | null;
  logLevel: string;
}

function bool(v: string | undefined, fallback: boolean): boolean {
  if (v == null || v === "") return fallback;
  return ["1", "true", "yes", "ja", "on"].includes(v.toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = path.resolve(env.DATA_DIR ?? "./data");
  const publicUrl = env.PUBLIC_URL?.replace(/\/+$/, "") || null;
  return {
    port: Number(env.PORT ?? 8090),
    host: env.HOST ?? "0.0.0.0",
    dataDir,
    backupDir: path.resolve(env.BACKUP_DIR ?? path.join(dataDir, "..", "backups")),
    backupKeep: Number(env.BACKUP_KEEP ?? 14),
    backupTime: env.BACKUP_TIME ?? "03:30",
    password: env.APP_PASSWORD || null,
    passwordHash: env.APP_PASSWORD_HASH || null,
    publicUrl,
    vapidSubject: env.VAPID_SUBJECT || publicUrl || "mailto:plant-care@example.invalid",
    cookieSecure: bool(env.COOKIE_SECURE, true),
    trustProxy: bool(env.TRUST_PROXY, true),
    webDir: env.WEB_DIR === "" ? null : path.resolve(env.WEB_DIR ?? "./web/dist"),
    logLevel: env.LOG_LEVEL ?? "info",
  };
}
