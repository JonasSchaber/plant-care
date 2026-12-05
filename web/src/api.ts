import type { IntervalOverrides, IsoDate, Light, Species, TaskDue, TaskType } from "@plant-care/shared";

export interface Room {
  id: number;
  name: string;
  sortOrder: number;
  plantCount: number;
}

export interface Plant {
  id: number;
  name: string;
  speciesId: string | null;
  speciesName: string | null;
  speciesBotanical: string | null;
  roomId: number;
  roomName: string;
  light: Light;
  potSizeCm: number | null;
  notes: string;
  photoUrl: string | null;
  thumbUrl: string | null;
  overrides: IntervalOverrides;
  last: Record<TaskType, IsoDate | null>;
  tasks: TaskDue[];
  createdAt: string;
  updatedAt: string;
}

export interface PlantPayload {
  name: string;
  speciesId: string | null;
  roomId: number;
  light: Light;
  potSizeCm: number | null;
  notes: string;
  overrides: IntervalOverrides;
  last: Partial<Record<TaskType, IsoDate | null>>;
}

export interface TaskItem {
  plantId: number;
  plantName: string;
  roomId: number;
  roomName: string;
  thumbUrl: string | null;
  type: TaskType;
  due: IsoDate;
  status: "overdue" | "due" | "upcoming";
  daysOverdue: number;
  snoozedUntil: IsoDate | null;
  doneEventId: number | null;
}

export interface Today {
  date: IsoDate;
  counts: { open: number; overdue: number; done: number };
  groups: { roomId: number; roomName: string; tasks: TaskItem[] }[];
  upcoming: { date: IsoDate; tasks: TaskItem[] }[];
}

export interface SessionInfo {
  id: number;
  deviceName: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

export interface PushSubscriptionInfo {
  id: number;
  createdAt: string;
  lastOkAt: string | null;
  lastError: string | null;
  deviceName: string | null;
  current: boolean;
}

export interface CareEvent {
  id: number;
  type: TaskType;
  date: IsoDate;
  source: "task" | "edit";
  createdAt: string;
  deviceName: string | null;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Ohne Netz (fetch wirft) statt einer Antwort vom Server. */
export class OfflineError extends Error {}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();
export function onUnauthorized(fn: Listener) {
  unauthorizedListeners.add(fn);
  return () => {
    unauthorizedListeners.delete(fn);
  };
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      credentials: "same-origin",
      headers: body !== undefined && !(body instanceof FormData) ? { "content-type": "application/json" } : {},
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
  } catch {
    throw new OfflineError("Keine Verbindung zum Server.");
  }
  if (res.status === 401 && path !== "/auth/login") {
    unauthorizedListeners.forEach((fn) => fn());
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.message ?? `Fehler ${res.status}`);
  return data as T;
}

export const api = {
  login: (password: string, deviceName: string) =>
    request<{ token: string; session: SessionInfo }>("POST", "/auth/login", { password, deviceName }),
  logout: () => request("POST", "/auth/logout", {}),
  session: () => request<SessionInfo>("GET", "/auth/session"),
  sessions: () => request<SessionInfo[]>("GET", "/auth/sessions"),
  deleteSession: (id: number) => request("DELETE", `/auth/sessions/${id}`),

  species: () => request<Species[]>("GET", "/species"),

  rooms: () => request<Room[]>("GET", "/rooms"),
  createRoom: (name: string) => request<Room>("POST", "/rooms", { name }),
  updateRoom: (id: number, patch: { name?: string; sortOrder?: number }) => request<Room>("PATCH", `/rooms/${id}`, patch),
  deleteRoom: (id: number) => request("DELETE", `/rooms/${id}`),

  plants: () => request<Plant[]>("GET", "/plants"),
  plant: (id: number) => request<Plant>("GET", `/plants/${id}`),
  createPlant: (p: PlantPayload) => request<Plant>("POST", "/plants", p),
  updatePlant: (id: number, p: Partial<PlantPayload>) => request<Plant>("PATCH", `/plants/${id}`, p),
  deletePlant: (id: number) => request("DELETE", `/plants/${id}`),
  events: (id: number) => request<CareEvent[]>("GET", `/plants/${id}/events`),
  uploadPhoto: (id: number, blob: Blob) => {
    const fd = new FormData();
    fd.append("photo", blob, "foto.jpg");
    return request<Plant>("PUT", `/plants/${id}/photo`, fd);
  },
  deletePhoto: (id: number) => request<Plant>("DELETE", `/plants/${id}/photo`),

  today: () => request<Today>("GET", "/today"),
  complete: (plantId: number, type: TaskType) =>
    request<{ eventId: number; task: TaskDue }>("POST", "/tasks/complete", { plantId, type }),
  undo: (eventId: number) => request<{ task: TaskDue }>("DELETE", `/events/${eventId}`),
  snooze: (plantId: number, type: TaskType, days: number) =>
    request<{ until: IsoDate; task: TaskDue }>("POST", "/tasks/snooze", { plantId, type, days }),
  clearSnooze: (plantId: number, type: TaskType) =>
    request<{ task: TaskDue }>("DELETE", `/tasks/snooze?plantId=${plantId}&type=${type}`),

  settings: () => request<{ reminderTime: string }>("GET", "/settings"),
  updateSettings: (s: { reminderTime: string }) => request<{ reminderTime: string }>("PATCH", "/settings", s),

  pushKey: () => request<{ publicKey: string }>("GET", "/push/public-key"),
  pushSubscriptions: () => request<PushSubscriptionInfo[]>("GET", "/push/subscriptions"),
  pushSubscribe: (sub: PushSubscriptionJSON) => request<PushSubscriptionInfo>("POST", "/push/subscriptions", sub),
  pushUnsubscribe: (id: number) => request("DELETE", `/push/subscriptions/${id}`),
  pushTest: () => request<{ ok: number; failed: number }>("POST", "/push/test", {}),
};

// ---------- Offline-Kopie der Heute-Liste ----------

const TODAY_KEY = "plant-care:today";

export function saveTodayCache(t: Today) {
  try {
    localStorage.setItem(TODAY_KEY, JSON.stringify({ savedAt: new Date().toISOString(), data: t }));
  } catch {
    /* Speicher voll oder privat: ignorieren */
  }
}

export function loadTodayCache(): { savedAt: string; data: Today } | null {
  try {
    const raw = localStorage.getItem(TODAY_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearTodayCache() {
  localStorage.removeItem(TODAY_KEY);
}
