import { isIsoDate, LIGHT_LEVELS, TASK_TYPES } from "@plant-care/shared";
import { z } from "zod";

export const IsoDate = z
  .string()
  .refine(isIsoDate, { message: "Datum im Format JJJJ-MM-TT erwartet" })
  .meta({ example: "2026-12-05", description: "Kalenderdatum (Europe/Berlin)" });

export const TaskType = z.enum(TASK_TYPES).meta({ description: "water = Gießen, fertilize = Düngen, repot = Umtopfen" });
export const Light = z.enum(LIGHT_LEVELS);
export const IdParam = z.object({ id: z.coerce.number().int().positive() });

export const ErrorResponse = z
  .object({ error: z.string(), message: z.string() })
  .meta({ id: "Error" });

export const Ok = z.object({ ok: z.literal(true) });

// ---------- Auth ----------

export const LoginBody = z
  .object({
    password: z.string().min(1).max(500),
    deviceName: z.string().trim().min(1).max(60).default("Unbekanntes Gerät"),
  })
  .meta({ id: "LoginRequest" });

export const SessionInfo = z
  .object({
    id: z.number(),
    deviceName: z.string(),
    createdAt: z.string(),
    lastSeenAt: z.string(),
    expiresAt: z.string(),
    current: z.boolean(),
  })
  .meta({ id: "Session" });

export const LoginResponse = z
  .object({
    session: SessionInfo,
    token: z.string().meta({
      description:
        "Sitzungs-Token. Browser nutzen das Cookie; native Apps senden ihn als Header `Authorization: Bearer <token>`.",
    }),
  })
  .meta({ id: "LoginResponse" });

// ---------- Arten ----------

export const SpeciesSchema = z
  .object({
    id: z.string(),
    name_de: z.string(),
    name_bot: z.string(),
    water_summer_days: z.number(),
    water_winter_days: z.number(),
    fertilize_days: z.number().nullable(),
    fertilize_months: z.array(z.number()),
    repot_months: z.number().nullable(),
    hint: z.string(),
    uncertain: z.array(z.string()),
  })
  .meta({ id: "Species" });

// ---------- Zimmer ----------

export const RoomSchema = z
  .object({ id: z.number(), name: z.string(), sortOrder: z.number(), plantCount: z.number() })
  .meta({ id: "Room" });
export const RoomCreate = z.object({ name: z.string().trim().min(1).max(60) });
export const RoomPatch = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  sortOrder: z.number().int().min(0).optional(),
});

// ---------- Pflanzen ----------

const days = z.number().int().min(1).max(365);
const months = z.number().int().min(1).max(120);

export const Overrides = z
  .object({
    waterSummerDays: days.nullable().default(null),
    waterWinterDays: days.nullable().default(null),
    fertilizeDays: days.nullable().default(null),
    repotMonths: months.nullable().default(null),
  })
  .meta({
    id: "IntervalOverrides",
    description: "Manuelle Intervalle. null = Wert der Art verwenden. Bei Art \"Sonstige\" (speciesId null) sind Gießintervalle Pflicht.",
  });

export const LastDates = z
  .object({
    water: IsoDate.nullable().optional(),
    fertilize: IsoDate.nullable().optional(),
    repot: IsoDate.nullable().optional(),
  })
  .meta({ id: "LastDates", description: "Datum der letzten Erledigung je Aufgabe" });

const plantFields = {
  name: z.string().trim().min(1).max(80),
  speciesId: z.string().nullable().meta({ description: "id aus /species; null = Sonstige" }),
  roomId: z.number().int().positive(),
  light: Light,
  potSizeCm: z.number().int().min(1).max(200).nullable(),
  notes: z.string().max(5000),
  overrides: Overrides,
  last: LastDates,
};

export const PlantCreate = z
  .object({
    ...plantFields,
    potSizeCm: plantFields.potSizeCm.default(null),
    notes: plantFields.notes.default(""),
    overrides: Overrides.default({ waterSummerDays: null, waterWinterDays: null, fertilizeDays: null, repotMonths: null }),
    last: LastDates.default({}),
  })
  .meta({ id: "PlantCreate" });

export const PlantPatch = z
  .object({
    name: plantFields.name.optional(),
    speciesId: plantFields.speciesId.optional(),
    roomId: plantFields.roomId.optional(),
    light: Light.optional(),
    potSizeCm: plantFields.potSizeCm.optional(),
    notes: plantFields.notes.optional(),
    overrides: Overrides.optional(),
    last: LastDates.optional(),
  })
  .meta({ id: "PlantPatch", description: "Nur übergebene Felder werden geändert. overrides wird als Ganzes ersetzt." });

export const TaskDueSchema = z
  .object({
    type: TaskType,
    due: z.string().nullable(),
    status: z.enum(["overdue", "due", "upcoming"]).nullable(),
    daysOverdue: z.number().nullable(),
    interval: z.number().nullable(),
    snoozedUntil: z.string().nullable(),
  })
  .meta({ id: "TaskDue" });

export const PlantSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    speciesId: z.string().nullable(),
    speciesName: z.string().nullable(),
    speciesBotanical: z.string().nullable(),
    roomId: z.number(),
    roomName: z.string(),
    light: Light,
    potSizeCm: z.number().nullable(),
    notes: z.string(),
    photoUrl: z.string().nullable(),
    thumbUrl: z.string().nullable(),
    overrides: z.object({
      waterSummerDays: z.number().nullable(),
      waterWinterDays: z.number().nullable(),
      fertilizeDays: z.number().nullable(),
      repotMonths: z.number().nullable(),
    }),
    last: z.object({ water: z.string().nullable(), fertilize: z.string().nullable(), repot: z.string().nullable() }),
    tasks: z.array(TaskDueSchema),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: "Plant" });

export const EventSchema = z
  .object({
    id: z.number(),
    type: TaskType,
    date: z.string(),
    source: z.enum(["task", "edit"]),
    createdAt: z.string(),
    deviceName: z.string().nullable(),
  })
  .meta({ id: "CareEvent" });

// ---------- Heute ----------

export const TaskItemSchema = z
  .object({
    plantId: z.number(),
    plantName: z.string(),
    roomId: z.number(),
    roomName: z.string(),
    thumbUrl: z.string().nullable(),
    type: TaskType,
    due: z.string(),
    status: z.enum(["overdue", "due", "upcoming"]),
    daysOverdue: z.number(),
    snoozedUntil: z.string().nullable(),
    doneEventId: z.number().nullable().meta({ description: "Gesetzt, wenn heute schon erledigt (zum Rückgängigmachen)" }),
  })
  .meta({ id: "TaskItem" });

export const TodaySchema = z
  .object({
    date: z.string(),
    counts: z.object({ open: z.number(), overdue: z.number(), done: z.number() }),
    groups: z.array(z.object({ roomId: z.number(), roomName: z.string(), tasks: z.array(TaskItemSchema) })),
    upcoming: z.array(z.object({ date: z.string(), tasks: z.array(TaskItemSchema) })),
  })
  .meta({ id: "Today" });

export const CompleteBody = z.object({
  plantId: z.number().int().positive(),
  type: TaskType,
  date: IsoDate.optional().meta({ description: "Standard: heute" }),
});
export const CompleteResponse = z.object({ eventId: z.number(), task: TaskDueSchema });
export const SnoozeBody = z.object({
  plantId: z.number().int().positive(),
  type: TaskType,
  days: z.number().int().min(1).max(3),
});
export const SnoozeResponse = z.object({ until: z.string(), task: TaskDueSchema });

// ---------- Einstellungen und Push ----------

export const SettingsSchema = z
  .object({
    reminderTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Uhrzeit im Format HH:MM")
      .meta({ description: "Uhrzeit der täglichen Sammelnachricht (Europe/Berlin)" }),
  })
  .meta({ id: "Settings" });

export const PushSubscriptionBody = z
  .object({
    endpoint: z.url().max(2000),
    keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  })
  .meta({ id: "PushSubscription", description: "PushSubscription.toJSON() aus dem Browser" });

export const PushSubscriptionInfo = z
  .object({
    id: z.number(),
    createdAt: z.string(),
    lastOkAt: z.string().nullable(),
    lastError: z.string().nullable(),
    deviceName: z.string().nullable(),
    current: z.boolean(),
  })
  .meta({ id: "PushSubscriptionInfo" });
