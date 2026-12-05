import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildApp, type App } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { openDatabase } from "../src/db.ts";
import type { PushSender } from "../src/push.ts";

export const PASSWORD = "richtig-gutes-passwort";

export interface TestCtx {
  app: App;
  dir: string;
  clock: { now: Date };
  sent: { endpoint: string; payload: unknown }[];
  pushStatus: Map<string, number>;
  cookie: string;
  close: () => Promise<void>;
}

export async function createTestApp(start = "2026-06-15T08:00:00Z"): Promise<TestCtx> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plant-care-test-"));
  const config = {
    ...loadConfig({}),
    dataDir: path.join(dir, "data"),
    backupDir: path.join(dir, "backups"),
    password: PASSWORD,
    passwordHash: null,
    cookieSecure: false,
    webDir: null,
    logLevel: "silent",
  };
  const db = openDatabase(config.dataDir);
  const clock = { now: new Date(start) };
  const sent: TestCtx["sent"] = [];
  const pushStatus = new Map<string, number>();
  const sender: PushSender = async (sub, payload) => {
    const status = pushStatus.get(sub.endpoint) ?? 201;
    if (status >= 400) throw Object.assign(new Error(`HTTP ${status}`), { statusCode: status, body: `{"reason":"Test${status}"}` });
    sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    return { statusCode: status };
  };
  const app = await buildApp({
    config,
    db,
    vapid: { publicKey: "BPUBLIC", privateKey: "PRIVATE" },
    pushSender: sender,
    now: () => clock.now,
  });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { password: PASSWORD, deviceName: "Testgerät" },
  });
  const cookie = `pc_session=${login.json().token}`;
  return {
    app,
    dir,
    clock,
    sent,
    pushStatus,
    cookie,
    close: async () => {
      await app.close();
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Kurzform für authentifizierte JSON-Aufrufe. */
export function api(ctx: TestCtx) {
  const call = async (method: string, url: string, payload?: unknown) => {
    const res = await ctx.app.inject({
      method: method as "GET",
      url: `/api/v1${url}`,
      headers: { cookie: ctx.cookie },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
    return { status: res.statusCode, body: res.body ? safeJson(res.body) : null, headers: res.headers };
  };
  return {
    get: (url: string) => call("GET", url),
    post: (url: string, body?: unknown) => call("POST", url, body ?? {}),
    patch: (url: string, body: unknown) => call("PATCH", url, body),
    del: (url: string) => call("DELETE", url),
  };
}

function safeJson(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
