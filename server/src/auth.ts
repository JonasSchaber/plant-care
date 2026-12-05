import crypto from "node:crypto";
import type { DB } from "./db.ts";

export const SESSION_COOKIE = "pc_session";
export const SESSION_DAYS = 365;

// ---------- Passwort ----------

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

/** Erzeugt "scrypt$N$r$p$salt$hash" (Base64). */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
  });
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), hash.toString("base64")].join(
    "$",
  );
}

export function verifyPasswordHash(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") throw new Error("APP_PASSWORD_HASH hat ein unbekanntes Format");
  const [, n, r, p, saltB64, hashB64] = parts as [string, string, string, string, string, string];
  const expected = Buffer.from(hashB64, "base64");
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return crypto.timingSafeEqual(expected, actual);
}

export function createPasswordChecker(opts: { password: string | null; passwordHash: string | null }) {
  const stored = opts.passwordHash ?? (opts.password ? hashPassword(opts.password) : null);
  if (!stored) {
    throw new Error("Kein Passwort gesetzt: APP_PASSWORD_HASH oder APP_PASSWORD angeben.");
  }
  verifyPasswordHash("format-check", stored); // wirft bei falschem Format
  return (password: string) => verifyPasswordHash(password, stored);
}

// ---------- Sitzungen ----------

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export interface SessionRow {
  id: number;
  device_name: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
}

export class SessionStore {
  constructor(private db: DB) {}

  create(deviceName: string, now: Date): { token: string; session: SessionRow } {
    const token = crypto.randomBytes(32).toString("base64url");
    const created = now.toISOString();
    const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString();
    const info = this.db
      .prepare(
        `INSERT INTO sessions (token_hash, device_name, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(hashToken(token), deviceName, created, created, expires);
    return { token, session: this.get(Number(info.lastInsertRowid))! };
  }

  get(id: number): SessionRow | null {
    return (
      (this.db
        .prepare(`SELECT id, device_name, created_at, last_seen_at, expires_at FROM sessions WHERE id = ?`)
        .get(id) as SessionRow | undefined) ?? null
    );
  }

  /**
   * Prüft ein Token und verlängert die Sitzung gleitend. Gibt zurück, ob das
   * Cookie neu gesetzt werden sollte (höchstens einmal pro Tag).
   */
  touch(token: string, now: Date): { session: SessionRow; refreshed: boolean } | null {
    const row = this.db
      .prepare(
        `SELECT id, device_name, created_at, last_seen_at, expires_at FROM sessions WHERE token_hash = ?`,
      )
      .get(hashToken(token)) as SessionRow | undefined;
    if (!row) return null;
    if (row.expires_at <= now.toISOString()) {
      this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(row.id);
      return null;
    }
    const sinceSeen = now.getTime() - Date.parse(row.last_seen_at);
    if (sinceSeen < 3_600_000) return { session: row, refreshed: false };
    const refreshed = sinceSeen >= 86_400_000;
    const expires = refreshed
      ? new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString()
      : row.expires_at;
    this.db
      .prepare(`UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?`)
      .run(now.toISOString(), expires, row.id);
    return { session: { ...row, last_seen_at: now.toISOString(), expires_at: expires }, refreshed };
  }

  list(): SessionRow[] {
    return this.db
      .prepare(
        `SELECT id, device_name, created_at, last_seen_at, expires_at FROM sessions ORDER BY last_seen_at DESC`,
      )
      .all() as SessionRow[];
  }

  delete(id: number): boolean {
    return this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id).changes > 0;
  }

  purgeExpired(now: Date): void {
    this.db.prepare(`DELETE FROM sessions WHERE expires_at <= ?`).run(now.toISOString());
  }
}

// ---------- Schutz gegen Durchprobieren ----------

/**
 * Pro IP: Die ersten 5 Fehlversuche sind frei, danach wächst die Sperre
 * (30 s, 60 s, 120 s ... höchstens 1 h). Ein erfolgreicher Login setzt zurück.
 */
export class LoginLimiter {
  private entries = new Map<string, { fails: number; lockedUntil: number }>();

  constructor(
    private freeAttempts = 5,
    private baseMs = 30_000,
    private maxMs = 3_600_000,
  ) {}

  /** Sekunden bis zum nächsten erlaubten Versuch, 0 = erlaubt. */
  retryAfter(ip: string, now: number): number {
    const e = this.entries.get(ip);
    if (!e || e.lockedUntil <= now) return 0;
    return Math.ceil((e.lockedUntil - now) / 1000);
  }

  fail(ip: string, now: number): void {
    const e = this.entries.get(ip) ?? { fails: 0, lockedUntil: 0 };
    e.fails += 1;
    if (e.fails >= this.freeAttempts) {
      const ms = Math.min(this.maxMs, this.baseMs * 2 ** (e.fails - this.freeAttempts));
      e.lockedUntil = now + ms;
    }
    this.entries.set(ip, e);
    if (this.entries.size > 10_000) this.entries.clear(); // Speicher begrenzen
  }

  success(ip: string): void {
    this.entries.delete(ip);
  }
}
