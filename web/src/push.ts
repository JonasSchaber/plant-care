import { api } from "./api.ts";

export type PushSupport =
  | { kind: "supported" }
  | { kind: "ios-needs-install" }
  | { kind: "ios-too-old" }
  | { kind: "unsupported" };

export function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * Keine Versionsprüfung über den User-Agent: Safari meldet dort seit iOS 26
 * eine eingefrorene Version. Stattdessen zählt, was der Browser kann.
 */
export function pushSupport(): PushSupport {
  const hasApi = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (isIos()) {
    if (!isStandalone()) return { kind: "ios-needs-install" };
    return hasApi ? { kind: "supported" } : { kind: "ios-too-old" };
  }
  return hasApi ? { kind: "supported" } : { kind: "unsupported" };
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Muss direkt aus einem Tipp heraus aufgerufen werden (Pflicht unter iOS). */
export async function enablePush(): Promise<"granted" | "denied" | "default"> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission;
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await api.pushKey();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  await api.pushSubscribe(sub.toJSON());
  return "granted";
}

export async function disablePush(serverId: number | null): Promise<void> {
  const sub = await currentSubscription();
  await sub?.unsubscribe().catch(() => undefined);
  if (serverId != null) await api.pushUnsubscribe(serverId).catch(() => undefined);
}

/** Nach dem Start: Abo erneut melden, falls der Browser es erneuert hat. */
export async function resyncPush(): Promise<void> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const sub = await currentSubscription();
  if (sub) await api.pushSubscribe(sub.toJSON()).catch(() => undefined);
}

export function setBadge(count: number) {
  const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  if (count > 0) nav.setAppBadge?.(count).catch(() => undefined);
  else nav.clearAppBadge?.().catch(() => undefined);
}
