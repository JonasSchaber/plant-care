import fs from "node:fs";
import path from "node:path";
import * as webpush from "web-push";
import { TASK_LABELS, timeInZone, todayInBerlin, type TaskType } from "@plant-care/shared";
import type { DB } from "./db.ts";
import type { Repo } from "./repo.ts";

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/** Lädt die VAPID-Schlüssel oder erzeugt sie beim ersten Start. */
export function loadVapidKeys(dataDir: string): VapidKeys {
  const file = path.join(dataDir, "vapid.json");
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")) as VapidKeys;
  const keys = webpush.generateVAPIDKeys();
  fs.writeFileSync(file, JSON.stringify(keys, null, 2), { mode: 0o600 });
  return keys;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  /** Zahl für das App-Symbol (Badge), sofern unterstützt. */
  count?: number;
}

export interface SubscriptionRow {
  id: number;
  session_id: number | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  created_at: string;
  last_ok_at: string | null;
  last_error: string | null;
  fail_count: number;
}

/** Schnittstelle zum eigentlichen Versand, in Tests austauschbar. */
export type PushSender = (
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
) => Promise<{ statusCode: number }>;

/**
 * Bewusst ohne "Topic"- und "Urgency"-Header: Apple (web.push.apple.com)
 * lehnt "Topic" mit 400 BadWebPushTopic ab; "normal" ist ohnehin Standard.
 * Mehrere Nachrichten fasst das Handy über das "tag" im Service Worker zusammen.
 */
export function pushOptions(keys: VapidKeys, subject: string) {
  return {
    vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
    TTL: 12 * 3600,
  };
}

export function webPushSender(keys: VapidKeys, subject: string): PushSender {
  return (sub, payload) => webpush.sendNotification(sub, payload, pushOptions(keys, subject));
}

export const DEFAULT_REMINDER_TIME = "08:00";

export class PushService {
  constructor(
    private db: DB,
    private repo: Repo,
    private sender: PushSender,
    private log: { info: (o: object, m?: string) => void; warn: (o: object, m?: string) => void },
  ) {}

  listSubscriptions(sessionId?: number): SubscriptionRow[] {
    if (sessionId !== undefined) {
      return this.db.prepare(`SELECT * FROM push_subscriptions WHERE session_id = ?`).all(sessionId) as SubscriptionRow[];
    }
    return this.db.prepare(`SELECT * FROM push_subscriptions ORDER BY id`).all() as SubscriptionRow[];
  }

  subscribe(sessionId: number | null, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, now: string) {
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (session_id, endpoint, p256dh, auth, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (endpoint) DO UPDATE SET session_id = excluded.session_id, p256dh = excluded.p256dh,
           auth = excluded.auth, fail_count = 0, last_error = NULL`,
      )
      .run(sessionId, sub.endpoint, sub.keys.p256dh, sub.keys.auth, now);
    return this.db.prepare(`SELECT * FROM push_subscriptions WHERE endpoint = ?`).get(sub.endpoint) as SubscriptionRow;
  }

  unsubscribe(id: number): boolean {
    return this.db.prepare(`DELETE FROM push_subscriptions WHERE id = ?`).run(id).changes > 0;
  }

  unsubscribeEndpoint(endpoint: string): boolean {
    return this.db.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ?`).run(endpoint).changes > 0;
  }

  /** Sendet an die angegebenen Abos; entfernt endgültig ungültige (404/410). */
  async sendTo(subs: SubscriptionRow[], payload: PushPayload, now: string) {
    const body = JSON.stringify(payload);
    let ok = 0;
    let failed = 0;
    for (const s of subs) {
      try {
        await this.sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body);
        this.db
          .prepare(`UPDATE push_subscriptions SET last_ok_at = ?, last_error = NULL, fail_count = 0 WHERE id = ?`)
          .run(now, s.id);
        ok++;
      } catch (err) {
        failed++;
        const status = (err as { statusCode?: number }).statusCode;
        // Der Push-Dienst nennt den Grund im Antworttext (z. B. Apple: {"reason":"BadJwtToken"}).
        const body = String((err as { body?: unknown }).body ?? "").trim();
        const host = (() => {
          try {
            return new URL(s.endpoint).host;
          } catch {
            return "?";
          }
        })();
        const message = `${status ?? ""} ${host}: ${body || (err as Error).message}`.trim().slice(0, 300);
        if (status === 404 || status === 410) {
          this.unsubscribe(s.id);
          this.log.info({ subscription: s.id, status }, "Push-Abo abgelaufen, entfernt");
        } else {
          this.db
            .prepare(`UPDATE push_subscriptions SET last_error = ?, fail_count = fail_count + 1 WHERE id = ?`)
            .run(message, s.id);
          if (s.fail_count + 1 >= 10) this.unsubscribe(s.id);
          this.log.warn({ subscription: s.id, status, err: message }, "Push fehlgeschlagen");
        }
      }
    }
    return { ok, failed };
  }

  reminderTime(): string {
    return this.repo.getSetting("reminder_time") ?? DEFAULT_REMINDER_TIME;
  }

  /** Text der Sammelnachricht oder null, wenn nichts fällig ist. */
  buildDailyPayload(today: string): PushPayload | null {
    const t = this.repo.today(today);
    const open = t.groups.flatMap((g) => g.tasks).filter((x) => x.doneEventId == null);
    if (open.length === 0) return null;
    const counts: Partial<Record<TaskType, number>> = {};
    for (const x of open) counts[x.type] = (counts[x.type] ?? 0) + 1;
    const parts = (Object.keys(counts) as TaskType[]).map((k) => `${TASK_LABELS[k]}: ${counts[k]}`);
    const names = [...new Set(open.map((x) => x.plantName))];
    const shown = names.slice(0, 4).join(", ") + (names.length > 4 ? ` und ${names.length - 4} weitere` : "");
    const title =
      open.length === 1 ? "1 Pflanze braucht dich heute" : `${open.length} Aufgaben für deine Pflanzen`;
    const overdue = t.counts.overdue > 0 ? ` (${t.counts.overdue} überfällig)` : "";
    return { title, body: `${parts.join(" · ")}${overdue}\n${shown}`, url: "/", tag: "daily", count: open.length };
  }

  /**
   * Wird regelmäßig aufgerufen. Sendet einmal pro Tag, sobald die Uhrzeit
   * erreicht ist; nach einem Neustart wird ein verpasster Termin am selben Tag
   * nachgeholt.
   */
  async tick(now: Date): Promise<"sent" | "nothing-due" | "not-yet" | "already-done" | "no-subscribers"> {
    const today = todayInBerlin(now);
    if (timeInZone(now) < this.reminderTime()) return "not-yet";
    const done = this.db.prepare(`SELECT 1 FROM push_log WHERE date = ?`).get(today);
    if (done) return "already-done";
    const subs = this.listSubscriptions();
    const payload = this.buildDailyPayload(today);
    const record = (count: number, sent: boolean) =>
      this.db
        .prepare(`INSERT OR REPLACE INTO push_log (date, checked_at, task_count, sent) VALUES (?, ?, ?, ?)`)
        .run(today, now.toISOString(), count, sent ? 1 : 0);
    if (!payload) {
      record(0, false);
      return "nothing-due";
    }
    const count = this.repo.today(today).counts.open;
    if (subs.length === 0) {
      record(count, false);
      return "no-subscribers";
    }
    record(count, true); // vor dem Versand, damit ein Absturz keine Doppel-Nachricht erzeugt
    const result = await this.sendTo(subs, payload, now.toISOString());
    this.log.info({ ...result, tasks: count }, "Tägliche Erinnerung versendet");
    return "sent";
  }

  /** Wenn sich die Uhrzeit ändert, darf heute erneut geprüft werden. */
  resetToday(now: Date) {
    this.db.prepare(`DELETE FROM push_log WHERE date = ? AND sent = 0`).run(todayInBerlin(now));
  }
}
