import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBackup, listBackups, restoreBackup } from "../src/backup.ts";
import { openDatabase } from "../src/db.ts";
import { api, createTestApp, PASSWORD, type TestCtx } from "./helpers.ts";

let ctx: TestCtx;
let A: ReturnType<typeof api>;

beforeEach(async () => {
  ctx = await createTestApp();
  A = api(ctx);
});
afterEach(async () => {
  await ctx.close();
});

async function setupPlant(extra: Record<string, unknown> = {}) {
  const room = await A.post("/rooms", { name: "Wohnzimmer" });
  const plant = await A.post("/plants", {
    name: "Monstera am Fenster",
    speciesId: "monstera",
    roomId: room.body.id,
    light: "hell",
    ...extra,
  });
  expect(plant.status).toBe(201);
  return { roomId: room.body.id as number, plant: plant.body };
}

describe("Zugriffsschutz", () => {
  it("health ist öffentlich, alles andere braucht eine Sitzung", async () => {
    expect((await ctx.app.inject({ url: "/api/v1/health" })).statusCode).toBe(200);
    const res = await ctx.app.inject({ url: "/api/v1/plants" });
    expect(res.statusCode).toBe(401);
    expect(res.json().message).toBe("Bitte anmelden.");
    expect((await ctx.app.inject({ url: "/api/docs/json" })).statusCode).toBe(401);
  });

  it("Login setzt ein langlebiges httpOnly-Cookie", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { password: PASSWORD, deviceName: "iPhone" },
    });
    expect(res.statusCode).toBe(200);
    const c = String(res.headers["set-cookie"]);
    expect(c).toMatch(/pc_session=/);
    expect(c).toMatch(/HttpOnly/);
    expect(c).toMatch(/SameSite=Lax/);
    expect(c).toMatch(/Max-Age=31536000/);
  });

  it("Bearer-Token funktioniert für native Apps", async () => {
    const login = await ctx.app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { password: PASSWORD } });
    const res = await ctx.app.inject({
      url: "/api/v1/auth/session",
      headers: { authorization: `Bearer ${login.json().token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().deviceName).toBe("Unbekanntes Gerät");
  });

  it("sperrt nach 5 Fehlversuchen", async () => {
    const attempt = () =>
      ctx.app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { password: "falsch" } });
    for (let i = 0; i < 5; i++) expect((await attempt()).statusCode).toBe(401);
    const locked = await attempt();
    expect(locked.statusCode).toBe(429);
    expect(Number(locked.headers["retry-after"])).toBeGreaterThan(0);
    // auch das richtige Passwort wird während der Sperre abgewiesen
    const ok = await ctx.app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { password: PASSWORD } });
    expect(ok.statusCode).toBe(429);
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 31_000);
    expect(
      (await ctx.app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { password: PASSWORD } })).statusCode,
    ).toBe(200);
  });

  it("Logout und Abmelden einzelner Geräte", async () => {
    const sessions = await A.get("/auth/sessions");
    expect(sessions.body).toHaveLength(1);
    expect(sessions.body[0].current).toBe(true);
    expect((await A.post("/auth/logout")).status).toBe(200);
    expect((await A.get("/plants")).status).toBe(401);
  });

  it("abgelaufene Sitzungen werden abgewiesen, aktive gleitend verlängert", async () => {
    const before = (await A.get("/auth/session")).body.expiresAt;
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 2 * 86_400_000);
    const after = (await A.get("/auth/session")).body.expiresAt;
    expect(after > before).toBe(true);
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 366 * 86_400_000);
    expect((await A.get("/auth/session")).status).toBe(401);
  });

  it("liefert die OpenAPI-Beschreibung", async () => {
    const res = await ctx.app.inject({ url: "/api/docs/json", headers: { cookie: ctx.cookie } });
    expect(res.statusCode).toBe(200);
    const doc = res.json();
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths)).toContain("/api/v1/today");
    expect(Object.keys(doc.components.schemas)).toContain("Plant");
  });
});

describe("Zimmer und Pflanzen", () => {
  it("Zimmer: anlegen, Duplikat, umbenennen, löschen nur wenn leer", async () => {
    const r = await A.post("/rooms", { name: "Küche" });
    expect(r.status).toBe(201);
    expect((await A.post("/rooms", { name: "küche" })).status).toBe(409);
    expect((await A.patch(`/rooms/${r.body.id}`, { name: "Wohnküche" })).body.name).toBe("Wohnküche");
    await A.post("/plants", { name: "Efeu", speciesId: "efeutute", roomId: r.body.id, light: "schattig" });
    expect((await A.del(`/rooms/${r.body.id}`)).status).toBe(409);
  });

  it("legt eine Pflanze an und berechnet die Aufgaben", async () => {
    const { plant } = await setupPlant({ last: { water: "2026-06-10", repot: "2025-03-01" } });
    expect(plant.speciesName).toBe("Monstera (Fensterblatt)");
    const water = plant.tasks.find((t: { type: string }) => t.type === "water");
    expect(water.due).toBe("2026-06-17");
    const fert = plant.tasks.find((t: { type: string }) => t.type === "fertilize");
    expect(fert.due).toBe("2026-06-15"); // noch nie gedüngt, in der Saison
    const repot = plant.tasks.find((t: { type: string }) => t.type === "repot");
    expect(repot.due).toBe("2027-03-01");
  });

  it("validiert Art und Sonstige", async () => {
    const room = await A.post("/rooms", { name: "Bad" });
    const unknown = await A.post("/plants", { name: "X", speciesId: "gibtsnicht", roomId: room.body.id, light: "hell" });
    expect(unknown.status).toBe(400);
    const missing = await A.post("/plants", { name: "X", speciesId: null, roomId: room.body.id, light: "hell" });
    expect(missing.status).toBe(400);
    expect(missing.body.message).toMatch(/Sonstige/);
    const ok = await A.post("/plants", {
      name: "Unbekannte Schöne",
      speciesId: null,
      roomId: room.body.id,
      light: "hell",
      overrides: { waterSummerDays: 4, waterWinterDays: 8 },
      last: { water: "2026-06-14" },
    });
    expect(ok.status).toBe(201);
    expect(ok.body.tasks[0].due).toBe("2026-06-18");
    const bad = await A.post("/plants", { name: "", speciesId: "monstera", roomId: room.body.id, light: "dunkel" });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("validation");
  });

  it("bearbeiten: Überschreibung und Korrektur von 'zuletzt gegossen'", async () => {
    const { plant } = await setupPlant({ last: { water: "2026-06-14" } });
    const p1 = await A.patch(`/plants/${plant.id}`, {
      overrides: { waterSummerDays: 3, waterWinterDays: null, fertilizeDays: null, repotMonths: null },
    });
    expect(p1.body.tasks[0].due).toBe("2026-06-17");
    // Korrektur auf ein früheres Datum
    const p2 = await A.patch(`/plants/${plant.id}`, { last: { water: "2026-06-12" } });
    expect(p2.body.last.water).toBe("2026-06-12");
    expect(p2.body.tasks[0].due).toBe("2026-06-15");
    const events = await A.get(`/plants/${plant.id}/events`);
    expect(events.body.filter((e: { type: string }) => e.type === "water")).toHaveLength(1);
  });

  it("löschen", async () => {
    const { plant } = await setupPlant();
    expect((await A.del(`/plants/${plant.id}`)).status).toBe(200);
    expect((await A.get(`/plants/${plant.id}`)).status).toBe(404);
  });

  it("Artsuche", async () => {
    const res = await A.get("/species?q=efeu");
    expect(res.body.map((s: { id: string }) => s.id)).toEqual(expect.arrayContaining(["efeutute", "zimmerefeu"]));
    expect((await A.get("/species")).body.length).toBeGreaterThanOrEqual(40);
  });
});

describe("Heute, Abhaken, Rückgängig, Verschieben", () => {
  it("gruppiert nach Zimmer und markiert Überfälliges", async () => {
    const { roomId } = await setupPlant({ last: { water: "2026-06-01", fertilize: "2026-06-10" } });
    const kitchen = await A.post("/rooms", { name: "Küche" });
    await A.post("/plants", {
      name: "Basilikum-Ersatz",
      speciesId: null,
      roomId: kitchen.body.id,
      light: "hell",
      overrides: { waterSummerDays: 2, waterWinterDays: 3 },
      last: { water: "2026-06-13" },
    });
    await A.post("/plants", {
      name: "Grünlilie",
      speciesId: "gruenlilie",
      roomId,
      light: "hell",
      last: { water: "2026-06-12", fertilize: "2026-06-10" },
    });
    const t = (await A.get("/today")).body;
    expect(t.date).toBe("2026-06-15");
    expect(t.groups.map((g: { roomName: string }) => g.roomName)).toEqual(["Wohnzimmer", "Küche"]);
    const wohn = t.groups[0].tasks;
    expect(wohn[0]).toMatchObject({ plantName: "Monstera am Fenster", type: "water", status: "overdue", daysOverdue: 7 });
    expect(t.counts).toMatchObject({ open: 2, overdue: 1 });
    // Grünlilie: gießen am 17.06. (12. + 5), in der Vorschau
    const preview = t.upcoming.find((d: { date: string }) => d.date === "2026-06-17");
    expect(preview.tasks.map((x: { plantName: string }) => x.plantName)).toContain("Grünlilie");
    expect(t.upcoming).toHaveLength(7);
  });

  it("Abhaken berechnet den nächsten Termin, Rückgängig stellt ihn wieder her", async () => {
    const { plant } = await setupPlant({ last: { water: "2026-06-01", fertilize: "2026-06-10" } });
    const done = await A.post("/tasks/complete", { plantId: plant.id, type: "water" });
    expect(done.status).toBe(200);
    expect(done.body.task.due).toBe("2026-06-22");
    // bleibt abgehakt in der Liste
    let t = (await A.get("/today")).body;
    expect(t.groups[0].tasks[0]).toMatchObject({ type: "water", doneEventId: done.body.eventId });
    expect(t.counts.open).toBe(0);
    const undo = await A.del(`/events/${done.body.eventId}`);
    expect(undo.body.task.due).toBe("2026-06-08");
    t = (await A.get("/today")).body;
    expect(t.counts.open).toBe(1);
  });

  it("keine Erledigung in der Zukunft", async () => {
    const { plant } = await setupPlant();
    const res = await A.post("/tasks/complete", { plantId: plant.id, type: "water", date: "2026-06-16" });
    expect(res.status).toBe(400);
  });

  it("Erde noch feucht: verschiebt um 1 bis 3 Tage, Abhaken hebt das auf, Rückgängig stellt es wieder her", async () => {
    const { plant } = await setupPlant({ last: { water: "2026-06-08", fertilize: "2026-06-10" } });
    const s = await A.post("/tasks/snooze", { plantId: plant.id, type: "water", days: 2 });
    expect(s.body.until).toBe("2026-06-17");
    expect(s.body.task).toMatchObject({ due: "2026-06-17", status: "upcoming" });
    expect((await A.post("/tasks/snooze", { plantId: plant.id, type: "water", days: 4 })).status).toBe(400);
    expect((await A.get("/today")).body.counts.open).toBe(0);
    const done = await A.post("/tasks/complete", { plantId: plant.id, type: "water" });
    expect(done.body.task.snoozedUntil).toBeNull();
    const undo = await A.del(`/events/${done.body.eventId}`);
    expect(undo.body.task.snoozedUntil).toBe("2026-06-17");
  });

  it("Tageswechsel nach Berliner Zeit", async () => {
    await setupPlant({ last: { water: "2026-06-09", fertilize: "2026-06-10" } }); // fällig 16.06.
    ctx.clock.now = new Date("2026-06-15T21:59:00Z"); // 23:59 in Berlin
    expect((await A.get("/today")).body.counts.open).toBe(0);
    ctx.clock.now = new Date("2026-06-15T22:00:00Z"); // 00:00 in Berlin
    const t = (await A.get("/today")).body;
    expect(t.date).toBe("2026-06-16");
    expect(t.counts.open).toBe(1);
  });
});

describe("Fotos", () => {
  async function jpegWithGps() {
    return sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#3a7d44" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .withExifMerge({ IFD0: { Make: "TestCam" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 31/1 0/1" } })
      .toBuffer();
  }

  function multipart(buf: Buffer, filename = "foto.jpg") {
    const boundary = "----testgrenze";
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="${filename}"\r\nContent-Type: image/jpeg\r\n\r\n`,
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    return { payload: Buffer.concat([head, buf, tail]), contentType: `multipart/form-data; boundary=${boundary}` };
  }

  it("verkleinert, dreht und entfernt Metadaten", async () => {
    const original = await jpegWithGps();
    const om = await sharp(original).metadata();
    expect(om.exif).toBeDefined();
    expect(om.orientation).toBe(6);
    const { plant } = await setupPlant();
    const { payload, contentType } = multipart(original);
    const res = await ctx.app.inject({
      method: "PUT",
      url: `/api/v1/plants/${plant.id}/photo`,
      headers: { cookie: ctx.cookie, "content-type": contentType },
      payload,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.photoUrl).toMatch(/^\/api\/v1\/photos\/[a-f0-9-]+\.webp$/);

    const img = await ctx.app.inject({ url: body.photoUrl, headers: { cookie: ctx.cookie } });
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/webp");
    const meta = await sharp(img.rawPayload).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    // Orientation 6 = 90° gedreht: aus 3000×2000 wird Hochformat, lange Kante 1600
    expect(meta.width).toBe(1067);
    expect(meta.height).toBe(1600);

    const thumb = await ctx.app.inject({ url: body.thumbUrl, headers: { cookie: ctx.cookie } });
    const tm = await sharp(thumb.rawPayload).metadata();
    expect([tm.width, tm.height]).toEqual([400, 400]);

    // ohne Sitzung kein Zugriff
    expect((await ctx.app.inject({ url: body.photoUrl })).statusCode).toBe(401);
  });

  it("ersetzt und löscht Fotodateien mit", async () => {
    const { plant } = await setupPlant();
    const up = async () => {
      const { payload, contentType } = multipart(await jpegWithGps());
      return (
        await ctx.app.inject({
          method: "PUT",
          url: `/api/v1/plants/${plant.id}/photo`,
          headers: { cookie: ctx.cookie, "content-type": contentType },
          payload,
        })
      ).json();
    };
    await up();
    await up();
    const dir = path.join(ctx.dir, "data", "photos");
    expect(fs.readdirSync(dir)).toHaveLength(2);
    await A.del(`/plants/${plant.id}`);
    expect(fs.readdirSync(dir)).toHaveLength(0);
  });

  it("weist kaputte Dateien und ungültige Namen ab", async () => {
    const { plant } = await setupPlant();
    const { payload, contentType } = multipart(Buffer.from("kein bild"));
    const res = await ctx.app.inject({
      method: "PUT",
      url: `/api/v1/plants/${plant.id}/photo`,
      headers: { cookie: ctx.cookie, "content-type": contentType },
      payload,
    });
    expect(res.statusCode).toBe(400);
    expect((await A.get("/photos/..%2Fplant-care.db")).status).toBe(404);
  });
});

describe("Push-Erinnerung", () => {
  const sub = (n: number) => ({
    endpoint: `https://push.example.com/abo/${n}`,
    keys: { p256dh: "BKEY", auth: "AUTH" },
  });

  it("sendet einmal täglich zur eingestellten Uhrzeit, nur wenn etwas fällig ist", async () => {
    await A.patch("/settings", { reminderTime: "08:30" });
    expect((await A.post("/push/subscriptions", sub(1))).status).toBe(201);

    // 15.06., 10:00 Berlin, aber nichts fällig
    ctx.clock.now = new Date("2026-06-15T08:00:00Z");
    expect(await ctx.app.push.tick(ctx.clock.now)).toBe("nothing-due");

    await setupPlant({ last: { water: "2026-06-14", fertilize: "2026-06-14" } }); // fällig 21.06.
    ctx.clock.now = new Date("2026-06-21T06:29:00Z"); // 08:29 Berlin
    expect(await ctx.app.push.tick(ctx.clock.now)).toBe("not-yet");
    ctx.clock.now = new Date("2026-06-21T06:30:00Z");
    expect(await ctx.app.push.tick(ctx.clock.now)).toBe("sent");
    expect(ctx.sent).toHaveLength(1);
    expect(ctx.sent[0]!.payload).toMatchObject({ title: "1 Pflanze braucht dich heute", url: "/" });
    expect(await ctx.app.push.tick(new Date("2026-06-21T07:00:00Z"))).toBe("already-done");
    expect(ctx.sent).toHaveLength(1);
  });

  it("holt nach einem Neustart am selben Tag nach", async () => {
    await A.post("/push/subscriptions", sub(1));
    await setupPlant();
    // Server war um 08:00 aus, läuft ab 13:00 wieder
    expect(await ctx.app.push.tick(new Date("2026-06-15T11:00:00Z"))).toBe("sent");
  });

  it("entfernt abgelaufene Abos (410) und behält andere", async () => {
    await A.post("/push/subscriptions", sub(1));
    await A.post("/push/subscriptions", sub(2));
    ctx.pushStatus.set(sub(1).endpoint, 410);
    ctx.pushStatus.set(sub(2).endpoint, 500);
    await setupPlant();
    await ctx.app.push.tick(new Date("2026-06-15T09:00:00Z"));
    const list = (await A.get("/push/subscriptions")).body;
    expect(list).toHaveLength(1);
    expect(list[0].lastError).toMatch(/500 push.example.com: {"reason":"Test500"}/);
  });

  it("Test-Push an das eigene Gerät", async () => {
    expect((await A.post("/push/test")).status).toBe(400);
    await A.post("/push/subscriptions", sub(7));
    const res = await A.post("/push/test");
    expect(res.body).toEqual({ ok: 1, failed: 0 });
    expect(ctx.sent[0]!.payload).toMatchObject({ title: "Test-Nachricht" });
  });

  it("Uhrzeit wird validiert", async () => {
    expect((await A.patch("/settings", { reminderTime: "25:00" })).status).toBe(400);
    expect((await A.get("/settings")).body.reminderTime).toBe("08:00");
  });
});

describe("Backup und Wiederherstellung", () => {
  it("sichert Datenbank und Fotos und stellt sie wieder her", async () => {
    const { plant } = await setupPlant({ last: { water: "2026-06-10" } });
    const dataDir = path.join(ctx.dir, "data");
    fs.writeFileSync(path.join(dataDir, "photos", "00000000-0000-0000-0000-000000000000.webp"), "x");
    fs.writeFileSync(path.join(dataDir, "vapid.json"), "{}");
    const db = openDatabase(dataDir);
    const backupDir = path.join(ctx.dir, "backups");
    for (let i = 0; i < 4; i++) {
      await createBackup({ db, dataDir, backupDir, keep: 3, now: new Date(Date.UTC(2026, 5, 15, 3, 30 + i)) });
    }
    db.close();
    const files = listBackups(backupDir);
    expect(files).toHaveLength(3);
    expect(files[2]).toBe("plant-care-2026-06-15_0333.tar.gz");
    expect(fs.statSync(path.join(backupDir, files[2]!)).mode & 0o777).toBe(0o600);

    const restoreDir = path.join(ctx.dir, "restored");
    fs.mkdirSync(restoreDir);
    fs.writeFileSync(path.join(restoreDir, "alt.txt"), "vorher");
    const moved = await restoreBackup(path.join(backupDir, files[2]!), restoreDir);
    expect(moved).not.toBeNull();
    expect(fs.existsSync(path.join(moved!, "alt.txt"))).toBe(true);
    expect(fs.existsSync(path.join(restoreDir, "vapid.json"))).toBe(true);
    expect(fs.readdirSync(path.join(restoreDir, "photos"))).toHaveLength(1);
    const restored = openDatabase(restoreDir);
    const row = restored.prepare("SELECT name FROM plants WHERE id = ?").get(plant.id) as { name: string };
    expect(row.name).toBe("Monstera am Fenster");
    restored.close();
  });
});
