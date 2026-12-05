/**
 * Hilfsbefehle, im Container z. B.:
 *   docker compose exec app node server/dist/cli.js hash-password
 *   docker compose exec app node server/dist/cli.js backup
 *   docker compose run --rm app node server/dist/cli.js restore /backups/plant-care-....tar.gz
 */
import readline from "node:readline";
import { hashPassword } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./db.ts";
import { createBackup, listBackups, restoreBackup } from "./backup.ts";

const [cmd, arg] = process.argv.slice(2);
const config = loadConfig();

async function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>((res) => rl.question(question, res));
  rl.close();
  return answer;
}

switch (cmd) {
  case "hash-password": {
    const pw = arg ?? (await ask("Neues Passwort: "));
    if (pw.length < 10) {
      console.error("Bitte mindestens 10 Zeichen verwenden.");
      process.exit(1);
    }
    const hash = hashPassword(pw);
    console.log("\nIn die .env eintragen (die $-Zeichen sind durch $$ maskiert):\n");
    console.log(`APP_PASSWORD_HASH=${hash.replaceAll("$", "$$$$")}`);
    break;
  }
  case "backup": {
    const db = openDatabase(config.dataDir);
    const file = await createBackup({ db, dataDir: config.dataDir, backupDir: config.backupDir, keep: config.backupKeep });
    db.close();
    console.log(`Backup erstellt: ${file}`);
    break;
  }
  case "list-backups":
    for (const f of listBackups(config.backupDir)) console.log(f);
    break;
  case "restore": {
    if (!arg) {
      console.error("Aufruf: restore <archiv.tar.gz>");
      process.exit(1);
    }
    const moved = await restoreBackup(arg, config.dataDir);
    console.log("Wiederhergestellt.");
    if (moved) console.log(`Die vorherigen Daten liegen in ${moved}`);
    break;
  }
  default:
    console.log("Befehle: hash-password [passwort] | backup | list-backups | restore <archiv>");
    process.exit(cmd ? 1 : 0);
}
