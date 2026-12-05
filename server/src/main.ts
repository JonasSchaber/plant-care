import { loadConfig } from "./config.ts";
import { openDatabase } from "./db.ts";
import { buildApp } from "./app.ts";
import { loadVapidKeys, webPushSender } from "./push.ts";
import { createBackup } from "./backup.ts";
import { timeInZone, todayInBerlin } from "@plant-care/shared";

const config = loadConfig();
const db = openDatabase(config.dataDir);
const vapid = loadVapidKeys(config.dataDir);
const app = await buildApp({ config, db, vapid, pushSender: webPushSender(vapid, config.vapidSubject) });

// Planer: Push-Erinnerung und nächtliches Backup, jede halbe Minute geprüft.
let lastBackupDay: string | null = null;
let running = false;
const tick = async () => {
  if (running) return;
  running = true;
  const now = new Date();
  try {
    await app.push.tick(now);
  } catch (err) {
    app.log.error(err, "Fehler beim Push-Planer");
  }
  try {
    const day = todayInBerlin(now);
    if (config.backupTime && timeInZone(now) === config.backupTime && lastBackupDay !== day) {
      lastBackupDay = day;
      const file = await createBackup({ db, dataDir: config.dataDir, backupDir: config.backupDir, keep: config.backupKeep, now });
      app.log.info({ file }, "Backup erstellt");
    }
  } catch (err) {
    app.log.error(err, "Backup fehlgeschlagen");
  } finally {
    running = false;
  }
};
const timer = setInterval(tick, 30_000);
setTimeout(tick, 5_000);

const shutdown = async (signal: string) => {
  app.log.info(`${signal} empfangen, beende`);
  clearInterval(timer);
  await app.close();
  db.close();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await app.listen({ port: config.port, host: config.host });
