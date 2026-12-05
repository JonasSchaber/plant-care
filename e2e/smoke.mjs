/**
 * Durchlauf von Anfang bis Ende im Browser (iPhone-Ansicht):
 * Login, Pflanze mit Foto anlegen, Heute-Liste, Abhaken, Rückgängig,
 * Verschieben, Offline-Ansicht, Einstellungen.
 *
 * Voraussetzung: npm run build, Playwright mit Chromium.
 * Aufruf: node e2e/smoke.mjs [Ordner für Screenshots]
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const sharp = require("sharp");

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = process.argv[2] ?? null;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plant-care-e2e-"));
const PORT = 8097;
const BASE = `http://localhost:${PORT}`;
const PASSWORD = "e2e-passwort-123";

function assert(cond, msg) {
  if (!cond) throw new Error(`Prüfung fehlgeschlagen: ${msg}`);
  console.log(`  ✓ ${msg}`);
}

const server = spawn(process.execPath, [path.join(root, "server/dist/main.js")], {
  env: {
    ...process.env,
    PORT: String(PORT),
    DATA_DIR: path.join(tmp, "data"),
    BACKUP_DIR: path.join(tmp, "backups"),
    APP_PASSWORD: PASSWORD,
    COOKIE_SECURE: "false",
    WEB_DIR: path.join(root, "web/dist"),
    LOG_LEVEL: "warn",
  },
  stdio: ["ignore", "inherit", "inherit"],
});

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/api/v1/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Server startet nicht");
}

const browser = await chromium.launch();
let failed = false;
let page;
try {
  await waitForServer();
  const photo = path.join(tmp, "monstera.jpg");
  await sharp({ create: { width: 2400, height: 1800, channels: 3, background: "#4a8a5c" } })
    .composite([{ input: Buffer.from('<svg width="2400" height="1800"><circle cx="1200" cy="900" r="600" fill="#2f6b4f"/></svg>') }])
    .jpeg()
    .toFile(photo);

  const context = await browser.newContext({ ...devices["iPhone 13"], locale: "de-DE", timezoneId: "Europe/Berlin" });
  page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = async (name) => shots && (await page.screenshot({ path: path.join(shots, `${name}.png`) }));

  console.log("Login");
  await page.goto(BASE);
  await page.getByLabel("Passwort").fill(PASSWORD);
  await page.getByLabel("Name dieses Geräts").fill("Test-iPhone");
  await shot("01-login");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByRole("heading", { name: "Heute" }).waitFor();
  await page.getByText("Heute ist nichts zu tun.").waitFor({ timeout: 5000 });
  assert(true, "leere Heute-Liste nach dem Login");

  console.log("Pflanze mit Foto anlegen");
  const started = Date.now();
  await page.getByRole("link", { name: "Pflanzen", exact: true }).click();
  await page.getByRole("link", { name: "Pflanze hinzufügen" }).click();
  await page.locator('input[type="file"]').setInputFiles(photo);
  await page.getByLabel("Art suchen").fill("mons");
  await page.getByRole("option", { name: /^Monstera \(Fensterblatt\)/ }).click();
  assert((await page.getByLabel("Name").inputValue()) === "Monstera", "Name wird aus der Art übernommen");
  await page.getByRole("button", { name: "Wohnzimmer" }).click();
  await page.getByRole("radio", { name: "Halbschattig" }).click();
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  await page.getByLabel("Zuletzt gegossen").fill(daysAgo(40)); // überfällig, auch mit Winterintervall
  await shot("02-formular");
  await page.getByRole("button", { name: "Pflanze anlegen" }).click();
  await page.getByText("Monstera angelegt").waitFor();
  assert(Date.now() - started < 60_000, `Anlegen mit Foto in ${((Date.now() - started) / 1000).toFixed(1)} s (automatisiert)`);
  await page.locator(".plant-row img.thumb").first().waitFor();
  assert(await page.locator(".plant-row img.thumb").count() === 1, "Vorschaubild in der Liste");

  console.log("Zweite Pflanze: Sonstige mit eigenen Intervallen");
  await page.getByRole("link", { name: "Pflanze hinzufügen" }).click();
  await page.getByRole("option", { name: /^Sonstige/ }).click();
  await page.getByLabel("Name").fill("Kräutertopf");
  await page.getByRole("button", { name: "+ Neu" }).click();
  await page.getByRole("button", { name: "Küche" }).click();
  await page.getByRole("button", { name: "Pflanze anlegen" }).click();
  assert(await page.getByText(/Sommer und Winter eintragen/).isVisible(), "Pflichtfelder bei Sonstige werden verlangt");
  await page.getByLabel(/Gießen Sommer/).fill("3");
  await page.getByLabel(/Gießen Winter/).fill("5");
  await page.getByLabel("Zuletzt gegossen").fill(daysAgo(6)); // seit einem Tag fällig
  await page.getByRole("button", { name: "Pflanze anlegen" }).click();
  await page.getByText("Kräutertopf angelegt").waitFor();

  console.log("Heute-Liste");
  await page.getByRole("link", { name: "Heute" }).click();
  await page.locator(".task").first().waitFor();
  await shot("03-heute");
  const monsteraWater = page.locator(".task", { hasText: "Monstera" }).filter({ hasText: "Gießen" });
  assert(await monsteraWater.locator(".badge-overdue").isVisible(), "überfälliges Gießen ist markiert");
  assert(await page.getByRole("heading", { name: "Wohnzimmer" }).isVisible(), "Gruppe Wohnzimmer");
  assert(await page.getByRole("heading", { name: "Küche" }).isVisible(), "Gruppe Küche");

  console.log("Abhaken und Rückgängig");
  await monsteraWater.getByRole("button", { name: /erledigt/ }).click();
  await page.getByText("Gegossen: Monstera").waitFor();
  assert(await monsteraWater.getByRole("button", { pressed: true }).isVisible(), "Aufgabe ist abgehakt");
  await shot("04-abgehakt");
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await monsteraWater.getByRole("button", { pressed: false }).waitFor();
  await monsteraWater.locator(".badge-overdue").waitFor({ timeout: 5000 });
  assert(true, "nach Rückgängig wieder überfällig");
  await monsteraWater.getByRole("button", { name: /erledigt/ }).click();
  await monsteraWater.getByRole("button", { pressed: true }).waitFor();

  console.log("Erde noch feucht");
  const herbs = page.locator(".task", { hasText: "Kräutertopf" }).filter({ hasText: "Gießen" });
  await herbs.locator(".task-body").click();
  await shot("05-verschieben");
  await herbs.getByRole("button", { name: "+2 Tage" }).click();
  await page.getByText(/Kräutertopf: Gießen in 2 Tagen/).waitFor();
  assert((await page.locator(".task", { hasText: "Kräutertopf" }).filter({ hasText: "Gießen" }).count()) === 0, "verschobene Aufgabe verschwindet aus Heute");
  assert(await page.locator(".preview-item", { hasText: "Kräutertopf" }).first().isVisible(), "verschobene Aufgabe erscheint in der Vorschau");

  console.log("Pflanzendetails");
  await page.getByRole("link", { name: "Pflanzen", exact: true }).click();
  await page.getByRole("link", { name: /Monstera/ }).click();
  await page.getByText("Pflegehinweis").waitFor();
  await shot("06-detail");
  assert(await page.locator("img.hero").isVisible(), "Foto in der Detailansicht");

  console.log("Offline");
  await page.getByRole("link", { name: "Heute" }).click();
  await page.locator(".task").first().waitFor();
  await page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 10_000 });
  await context.setOffline(true);
  await page.reload();
  await page.getByText(/^Offline\. Stand von/).waitFor();
  assert(await page.locator(".task", { hasText: "Monstera" }).first().isVisible(), "Heute-Liste offline lesbar");
  assert(await page.locator(".check").first().isDisabled(), "Abhaken offline gesperrt");
  await shot("07-offline");
  await context.setOffline(false);

  console.log("Einstellungen");
  await page.getByRole("link", { name: "Einstellungen" }).click();
  await page.getByText("Zum Home-Bildschirm").waitFor();
  assert(true, "iPhone-Hinweis für Push ohne Installation");
  await shot("08-einstellungen");

  console.log("Dunkler Modus");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByRole("link", { name: "Heute" }).click();
  await page.locator(".task").first().waitFor();
  await shot("09-heute-dunkel");
  await page.getByRole("link", { name: "Pflanzen", exact: true }).click();
  await page.getByRole("link", { name: "Pflanze hinzufügen" }).click();
  await shot("10-formular-dunkel");

  assert(errors.length === 0, `keine JavaScript-Fehler${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log("\nAlles in Ordnung.");
} catch (e) {
  failed = true;
  console.error(`\n${e.stack ?? e}`);
  if (page && shots) await page.screenshot({ path: path.join(shots, "fehler.png") }).catch(() => {});
} finally {
  await browser.close();
  server.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
