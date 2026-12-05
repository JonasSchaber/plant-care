import fs from "node:fs";
import path from "node:path";
import Fastify, { LogController, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { z } from "zod";
import { SPECIES, getSpecies, searchSpecies, todayInBerlin, type TaskType } from "@plant-care/shared";
import {
  LoginLimiter,
  SESSION_COOKIE,
  SESSION_DAYS,
  SessionStore,
  createPasswordChecker,
  type SessionRow,
} from "./auth.ts";
import type { Config } from "./config.ts";
import type { DB } from "./db.ts";
import { PhotoStore, PHOTO_MAX_BYTES } from "./photos.ts";
import { PushService, type PushSender, type VapidKeys } from "./push.ts";
import { NotFoundError, Repo, type PlantInput } from "./repo.ts";
import * as S from "./schemas.ts";

declare module "fastify" {
  interface FastifyRequest {
    session: SessionRow | null;
  }
}

export interface AppDeps {
  config: Config;
  db: DB;
  vapid: VapidKeys;
  pushSender: PushSender;
  now?: () => Date;
}

const PUBLIC_API = new Set(["/api/v1/auth/login", "/api/v1/health"]);
const API_VERSION = "1.0.0";

export async function buildApp(deps: AppDeps) {
  const { config, db } = deps;
  const now = deps.now ?? (() => new Date());
  const today = () => todayInBerlin(now());

  const app = Fastify({
    logger: config.logLevel === "silent" ? false : { level: config.logLevel },
    trustProxy: config.trustProxy,
    bodyLimit: 1024 * 1024,
    // Nicht jede Anfrage protokollieren (Healthcheck alle 30 s); Fehler siehe unten.
    logController: new LogController({ disableRequestLogging: config.logLevel !== "debug" }),
  }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const repo = new Repo(db);
  const sessions = new SessionStore(db);
  const checkPassword = createPasswordChecker(config);
  const limiter = new LoginLimiter();
  const photos = new PhotoStore(config.dataDir);
  const push = new PushService(db, repo, deps.pushSender, app.log);

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: PHOTO_MAX_BYTES, files: 1, fields: 5 } });

  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "Plant Care API",
        version: API_VERSION,
        description: [
          "API der Pflanzenpflege-App. Alle Pfade außer `/auth/login` und `/health` brauchen eine Sitzung:",
          "entweder das Cookie `pc_session` (Browser) oder den Header `Authorization: Bearer <token>` (native Apps).",
          "Datumsangaben sind Kalendertage `JJJJ-MM-TT` in der Zeitzone Europe/Berlin.",
          "Fehler haben die Form `{ error, message }`.",
        ].join("\n\n"),
      },
      servers: [{ url: config.publicUrl ?? "/" }],
      components: {
        securitySchemes: {
          cookie: { type: "apiKey", in: "cookie", name: SESSION_COOKIE },
          bearer: { type: "http", scheme: "bearer" },
        },
      },
      security: [{ cookie: [] }, { bearer: [] }],
    },
    transform: jsonSchemaTransform,
    transformObject: jsonSchemaTransformObject,
  });
  await app.register(swaggerUi, { routePrefix: "/api/docs" });

  // ---------- Sicherheits-Header ----------

  app.addHook("onSend", async (req, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "same-origin");
    reply.header("X-Frame-Options", "DENY");
    if (config.cookieSecure) reply.header("Strict-Transport-Security", "max-age=31536000");
    if (!req.url.startsWith("/api/docs")) {
      reply.header(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
          "connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      );
    }
    if (req.url.startsWith("/api/") && !reply.hasHeader("Cache-Control")) {
      reply.header("Cache-Control", "no-store");
    }
    return payload;
  });

  app.addHook("onResponse", async (req, reply) => {
    if (reply.statusCode >= 500) req.log.error({ url: req.url, status: reply.statusCode }, "Serverfehler");
  });

  // ---------- Fehler ----------

  app.setErrorHandler((err, req, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) {
      const first = err.validation[0];
      const field = first?.instancePath?.replace(/^\//, "").replace(/\//g, ".") || "";
      return reply.code(400).send({
        error: "validation",
        message: `Ungültige Eingabe${field ? ` (${field})` : ""}: ${first?.message ?? ""}`.trim(),
      });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    const error = status === 404 ? "not_found" : status === 409 ? "conflict" : status === 401 ? "unauthorized" : status >= 500 ? "internal" : "bad_request";
    const message = status >= 500 ? "Interner Fehler" : (err as Error).message;
    return reply.code(status).send({ error, message });
  });

  // ---------- Sitzung ----------

  const setSessionCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie(SESSION_COOKIE, token, {
      path: "/",
      httpOnly: true,
      secure: config.cookieSecure,
      sameSite: "lax",
      maxAge: SESSION_DAYS * 86_400,
    });

  const readToken = (req: FastifyRequest): { token: string; fromCookie: boolean } | null => {
    const auth = req.headers.authorization;
    if (auth?.startsWith("Bearer ")) return { token: auth.slice(7).trim(), fromCookie: false };
    const c = req.cookies[SESSION_COOKIE];
    return c ? { token: c, fromCookie: true } : null;
  };

  app.decorateRequest("session", null);
  app.addHook("onRequest", async (req, reply) => {
    const url = req.url.split("?")[0]!;
    if (!url.startsWith("/api/")) return;
    const t = readToken(req);
    if (t) {
      const r = sessions.touch(t.token, now());
      if (r) {
        req.session = r.session;
        if (r.refreshed && t.fromCookie) setSessionCookie(reply, t.token);
      }
    }
    if (!req.session && !PUBLIC_API.has(url)) {
      return reply.code(401).send({ error: "unauthorized", message: "Bitte anmelden." });
    }
  });

  const sessionInfo = (s: SessionRow, currentId: number | undefined) => ({
    id: s.id,
    deviceName: s.device_name,
    createdAt: s.created_at,
    lastSeenAt: s.last_seen_at,
    expiresAt: s.expires_at,
    current: s.id === currentId,
  });

  const err = { 400: S.ErrorResponse, 401: S.ErrorResponse, 404: S.ErrorResponse, 409: S.ErrorResponse };

  // ---------- Routen ----------

  await app.register(
    async (api) => {
      const r = api.withTypeProvider<ZodTypeProvider>();

      r.get("/health", { schema: { tags: ["System"], response: { 200: z.object({ ok: z.literal(true), version: z.string() }) } } }, async () => ({
        ok: true as const,
        version: API_VERSION,
      }));

      // --- Auth ---
      r.post(
        "/auth/login",
        {
          schema: {
            tags: ["Auth"],
            summary: "Anmelden und Sitzung anlegen",
            security: [],
            body: S.LoginBody,
            response: { 200: S.LoginResponse, 401: S.ErrorResponse, 429: S.ErrorResponse },
          },
        },
        async (req, reply) => {
          const ip = req.ip;
          const wait = limiter.retryAfter(ip, now().getTime());
          if (wait > 0) {
            reply.header("Retry-After", String(wait));
            return reply.code(429).send({
              error: "rate_limited",
              message: `Zu viele Fehlversuche. Bitte in ${wait} Sekunden erneut versuchen.`,
            });
          }
          if (!checkPassword(req.body.password)) {
            limiter.fail(ip, now().getTime());
            req.log.warn({ ip }, "Fehlgeschlagener Login");
            return reply.code(401).send({ error: "unauthorized", message: "Falsches Passwort." });
          }
          limiter.success(ip);
          sessions.purgeExpired(now());
          const { token, session } = sessions.create(req.body.deviceName, now());
          setSessionCookie(reply, token);
          return { token, session: sessionInfo(session, session.id) };
        },
      );

      r.post("/auth/logout", { schema: { tags: ["Auth"], summary: "Aktuelle Sitzung beenden", response: { 200: S.Ok } } }, async (req, reply) => {
        if (req.session) sessions.delete(req.session.id);
        reply.clearCookie(SESSION_COOKIE, { path: "/" });
        return { ok: true as const };
      });

      r.get("/auth/session", { schema: { tags: ["Auth"], summary: "Aktuelle Sitzung", response: { 200: S.SessionInfo } } }, async (req) =>
        sessionInfo(req.session!, req.session!.id),
      );

      r.get("/auth/sessions", { schema: { tags: ["Auth"], summary: "Alle angemeldeten Geräte", response: { 200: z.array(S.SessionInfo) } } }, async (req) =>
        sessions.list().map((s) => sessionInfo(s, req.session!.id)),
      );

      r.delete(
        "/auth/sessions/:id",
        { schema: { tags: ["Auth"], summary: "Gerät abmelden", params: S.IdParam, response: { 200: S.Ok, ...err } } },
        async (req) => {
          if (!sessions.delete(req.params.id)) throw new NotFoundError("Sitzung nicht gefunden.");
          return { ok: true as const };
        },
      );

      // --- Arten ---
      r.get(
        "/species",
        {
          schema: {
            tags: ["Arten"],
            summary: "Eingebaute Pflanzenliste, optional gefiltert",
            querystring: z.object({ q: z.string().max(100).optional() }),
            response: { 200: z.array(S.SpeciesSchema) },
          },
        },
        async (req, reply) => {
          if (!req.query.q) reply.header("Cache-Control", "private, max-age=3600");
          return req.query.q ? searchSpecies(req.query.q) : searchSpecies("", SPECIES);
        },
      );

      // --- Zimmer ---
      const roomOut = (x: { id: number; name: string; sort_order: number; plant_count?: number }) => ({
        id: x.id,
        name: x.name,
        sortOrder: x.sort_order,
        plantCount: x.plant_count ?? 0,
      });

      r.get("/rooms", { schema: { tags: ["Zimmer"], response: { 200: z.array(S.RoomSchema) } } }, async () =>
        repo.listRooms().map(roomOut),
      );
      r.post("/rooms", { schema: { tags: ["Zimmer"], body: S.RoomCreate, response: { 201: S.RoomSchema, ...err } } }, async (req, reply) => {
        const room = repo.createRoom(req.body.name, now().toISOString());
        return reply.code(201).send(roomOut(room));
      });
      r.patch(
        "/rooms/:id",
        { schema: { tags: ["Zimmer"], params: S.IdParam, body: S.RoomPatch, response: { 200: S.RoomSchema, ...err } } },
        async (req) => roomOut(repo.updateRoom(req.params.id, req.body)),
      );
      r.delete(
        "/rooms/:id",
        { schema: { tags: ["Zimmer"], summary: "Nur leere Zimmer können gelöscht werden", params: S.IdParam, response: { 200: S.Ok, ...err } } },
        async (req) => {
          repo.deleteRoom(req.params.id);
          return { ok: true as const };
        },
      );

      // --- Pflanzen ---
      const validateSpecies = (speciesId: string | null | undefined, overrides: PlantInput["overrides"] | undefined, existing?: { speciesId: string | null; overrides: PlantInput["overrides"] }) => {
        const sid = speciesId !== undefined ? speciesId : existing?.speciesId ?? null;
        const o = overrides ?? existing?.overrides;
        if (sid && !getSpecies(sid)) {
          throw Object.assign(new Error("Unbekannte Art."), { statusCode: 400 });
        }
        if (!sid && (!o || o.waterSummerDays == null || o.waterWinterDays == null)) {
          throw Object.assign(new Error("Bei \"Sonstige\" bitte Gießintervall für Sommer und Winter angeben."), { statusCode: 400 });
        }
      };

      r.get("/plants", { schema: { tags: ["Pflanzen"], response: { 200: z.array(S.PlantSchema) } } }, async () => repo.listPlants(today()));

      r.post(
        "/plants",
        { schema: { tags: ["Pflanzen"], body: S.PlantCreate, response: { 201: S.PlantSchema, ...err } } },
        async (req, reply) => {
          validateSpecies(req.body.speciesId, req.body.overrides);
          const id = repo.createPlant(req.body, now().toISOString(), req.session?.id ?? null);
          return reply.code(201).send(repo.getPlant(id, today()));
        },
      );

      r.get("/plants/:id", { schema: { tags: ["Pflanzen"], params: S.IdParam, response: { 200: S.PlantSchema, ...err } } }, async (req) =>
        repo.getPlant(req.params.id, today()),
      );

      r.patch(
        "/plants/:id",
        { schema: { tags: ["Pflanzen"], params: S.IdParam, body: S.PlantPatch, response: { 200: S.PlantSchema, ...err } } },
        async (req) => {
          const existing = repo.getPlant(req.params.id, today());
          validateSpecies(req.body.speciesId, req.body.overrides, existing);
          repo.updatePlant(req.params.id, req.body, now().toISOString(), req.session?.id ?? null);
          return repo.getPlant(req.params.id, today());
        },
      );

      r.delete("/plants/:id", { schema: { tags: ["Pflanzen"], params: S.IdParam, response: { 200: S.Ok, ...err } } }, async (req) => {
        photos.remove(repo.deletePlant(req.params.id));
        return { ok: true as const };
      });

      r.get(
        "/plants/:id/events",
        { schema: { tags: ["Pflanzen"], summary: "Pflegeverlauf", params: S.IdParam, response: { 200: z.array(S.EventSchema), ...err } } },
        async (req) => repo.listEvents(req.params.id),
      );

      r.put(
        "/plants/:id/photo",
        {
          schema: {
            tags: ["Pflanzen"],
            summary: "Foto hochladen (multipart/form-data, Feld \"photo\")",
            description: "JPEG, PNG, WebP oder AVIF bis 20 MB. Wird auf 1600 px verkleinert, Metadaten werden entfernt.",
            params: S.IdParam,
            consumes: ["multipart/form-data"],
            response: { 200: S.PlantSchema, ...err },
          },
        },
        async (req) => {
          repo.getPlant(req.params.id, today()); // 404, falls nicht vorhanden
          const file = await req.file();
          if (!file) throw Object.assign(new Error("Kein Foto übermittelt."), { statusCode: 400 });
          const buf = await file.toBuffer();
          let id: string;
          try {
            id = await photos.save(buf);
          } catch {
            throw Object.assign(new Error("Das Bild konnte nicht gelesen werden. Bitte JPEG oder PNG verwenden."), { statusCode: 400 });
          }
          photos.remove(repo.setPhoto(req.params.id, id, now().toISOString()));
          return repo.getPlant(req.params.id, today());
        },
      );

      r.delete("/plants/:id/photo", { schema: { tags: ["Pflanzen"], params: S.IdParam, response: { 200: S.PlantSchema, ...err } } }, async (req) => {
        photos.remove(repo.setPhoto(req.params.id, null, now().toISOString()));
        return repo.getPlant(req.params.id, today());
      });

      r.get(
        "/photos/:file",
        { schema: { tags: ["Pflanzen"], summary: "Foto abrufen", params: z.object({ file: z.string() }) } },
        async (req, reply) => {
          const p = photos.resolve(req.params.file);
          if (!p) throw new NotFoundError("Foto nicht gefunden.");
          reply.header("Cache-Control", "private, max-age=31536000, immutable");
          reply.type("image/webp");
          return reply.send(fs.createReadStream(p));
        },
      );

      // --- Heute und Aufgaben ---
      r.get(
        "/today",
        {
          schema: {
            tags: ["Pflegeplan"],
            summary: "Heute fällige und überfällige Aufgaben nach Zimmer, dazu die nächsten 7 Tage",
            response: { 200: S.TodaySchema },
          },
        },
        async () => repo.today(today()),
      );

      const taskOf = (plantId: number, type: TaskType) =>
        repo.getPlant(plantId, today()).tasks.find((t) => t.type === type)!;

      r.post(
        "/tasks/complete",
        {
          schema: {
            tags: ["Pflegeplan"],
            summary: "Aufgabe abhaken; liefert den neuen Termin",
            body: S.CompleteBody,
            response: { 200: S.CompleteResponse, ...err },
          },
        },
        async (req) => {
          const date = req.body.date ?? today();
          if (date > today()) throw Object.assign(new Error("Datum liegt in der Zukunft."), { statusCode: 400 });
          const eventId = repo.completeTask(req.body.plantId, req.body.type, date, now().toISOString(), req.session?.id ?? null);
          return { eventId, task: taskOf(req.body.plantId, req.body.type) };
        },
      );

      r.delete(
        "/events/:id",
        {
          schema: {
            tags: ["Pflegeplan"],
            summary: "Erledigung rückgängig machen",
            params: S.IdParam,
            response: { 200: z.object({ task: S.TaskDueSchema }), ...err },
          },
        },
        async (req) => {
          const { plantId, type } = repo.undoEvent(req.params.id);
          return { task: taskOf(plantId, type) };
        },
      );

      r.post(
        "/tasks/snooze",
        {
          schema: {
            tags: ["Pflegeplan"],
            summary: "\"Erde noch feucht\": Aufgabe um 1 bis 3 Tage ab heute verschieben",
            body: S.SnoozeBody,
            response: { 200: S.SnoozeResponse, ...err },
          },
        },
        async (req) => {
          const until = repo.snooze(req.body.plantId, req.body.type, req.body.days, today());
          return { until, task: taskOf(req.body.plantId, req.body.type) };
        },
      );

      r.delete(
        "/tasks/snooze",
        {
          schema: {
            tags: ["Pflegeplan"],
            summary: "Verschiebung aufheben",
            querystring: z.object({ plantId: z.coerce.number().int().positive(), type: S.TaskType }),
            response: { 200: z.object({ task: S.TaskDueSchema }), ...err },
          },
        },
        async (req) => {
          repo.clearSnooze(req.query.plantId, req.query.type);
          return { task: taskOf(req.query.plantId, req.query.type) };
        },
      );

      // --- Einstellungen ---
      r.get("/settings", { schema: { tags: ["Einstellungen"], response: { 200: S.SettingsSchema } } }, async () => ({
        reminderTime: push.reminderTime(),
      }));
      r.patch(
        "/settings",
        { schema: { tags: ["Einstellungen"], body: S.SettingsSchema.partial(), response: { 200: S.SettingsSchema, ...err } } },
        async (req) => {
          if (req.body.reminderTime) {
            repo.setSetting("reminder_time", req.body.reminderTime);
            push.resetToday(now());
          }
          return { reminderTime: push.reminderTime() };
        },
      );

      // --- Push ---
      r.get(
        "/push/public-key",
        { schema: { tags: ["Push"], summary: "VAPID-Schlüssel für PushManager.subscribe()", response: { 200: z.object({ publicKey: z.string() }) } } },
        async () => ({ publicKey: deps.vapid.publicKey }),
      );

      const subOut = (s: ReturnType<typeof push.listSubscriptions>[number], currentSession?: number) => ({
        id: s.id,
        createdAt: s.created_at,
        lastOkAt: s.last_ok_at,
        lastError: s.last_error,
        deviceName: s.session_id ? (sessions.get(s.session_id)?.device_name ?? null) : null,
        current: s.session_id != null && s.session_id === currentSession,
      });

      r.get(
        "/push/subscriptions",
        { schema: { tags: ["Push"], summary: "Alle Geräte mit Push", response: { 200: z.array(S.PushSubscriptionInfo) } } },
        async (req) => push.listSubscriptions().map((s) => subOut(s, req.session!.id)),
      );

      r.post(
        "/push/subscriptions",
        { schema: { tags: ["Push"], summary: "Push für dieses Gerät aktivieren", body: S.PushSubscriptionBody, response: { 201: S.PushSubscriptionInfo, ...err } } },
        async (req, reply) => {
          const s = push.subscribe(req.session!.id, req.body, now().toISOString());
          return reply.code(201).send(subOut(s, req.session!.id));
        },
      );

      r.delete(
        "/push/subscriptions/:id",
        { schema: { tags: ["Push"], params: S.IdParam, response: { 200: S.Ok, ...err } } },
        async (req) => {
          if (!push.unsubscribe(req.params.id)) throw new NotFoundError("Abo nicht gefunden.");
          return { ok: true as const };
        },
      );

      r.post(
        "/push/test",
        {
          schema: {
            tags: ["Push"],
            summary: "Test-Nachricht an alle Push-Abos dieses Geräts",
            response: { 200: z.object({ ok: z.number(), failed: z.number() }), ...err },
          },
        },
        async (req) => {
          const subs = push.listSubscriptions(req.session!.id);
          if (subs.length === 0) throw Object.assign(new Error("Für dieses Gerät ist Push nicht aktiviert."), { statusCode: 400 });
          return push.sendTo(
            subs,
            { title: "Test-Nachricht", body: "Push funktioniert. 🌱", url: "/einstellungen", tag: "test" },
            now().toISOString(),
          );
        },
      );
    },
    { prefix: "/api/v1" },
  );

  // ---------- Frontend ----------

  if (config.webDir && fs.existsSync(path.join(config.webDir, "index.html"))) {
    await app.register(fastifyStatic, {
      root: config.webDir,
      wildcard: false,
      index: false,
      setHeaders: (res, filePath) => {
        const name = path.basename(filePath);
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.header("Cache-Control", "public, max-age=31536000, immutable");
        } else if (name === "sw.js" || name === "index.html" || name.endsWith(".webmanifest")) {
          res.header("Cache-Control", "no-cache");
        } else {
          res.header("Cache-Control", "public, max-age=86400");
        }
      },
    });
    const indexHtml = fs.readFileSync(path.join(config.webDir, "index.html"));
    // SPA: Unbekannte Pfade außerhalb von /api liefern index.html
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api/")) {
        const file = req.url.split("?")[0]!;
        const candidate = path.join(config.webDir!, path.normalize(file).replace(/^(\.\.[/\\])+/, ""));
        if (file !== "/" && candidate.startsWith(config.webDir!) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return reply.sendFile(path.relative(config.webDir!, candidate));
        }
        return reply.header("Cache-Control", "no-cache").type("text/html").send(indexHtml);
      }
      return reply.code(404).send({ error: "not_found", message: "Nicht gefunden." });
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "not_found", message: "Nicht gefunden." }));
  }

  return Object.assign(app, { repo, push, sessions });
}

export type App = Awaited<ReturnType<typeof buildApp>>;

