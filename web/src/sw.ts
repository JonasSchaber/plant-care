/// <reference lib="webworker" />
import { clientsClaim } from "workbox-core";
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision: string | null })[] };

// App-Oberfläche vorab speichern, damit sie offline startet.
// Daten (/api) werden hier bewusst nicht zwischengespeichert: Die zuletzt
// geladene Heute-Liste hält die App selbst im localStorage.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL("/index.html"), { denylist: [/^\/api\//] }));

self.skipWaiting();
clientsClaim();

interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  count?: number;
}

self.addEventListener("push", (event) => {
  let data: PushPayload = { title: "Pflanzenpflege", body: "" };
  try {
    data = event.data?.json() as PushPayload;
  } catch {
    data.body = event.data?.text() ?? "";
  }
  const nav = self.navigator as Navigator & { setAppBadge?: (n: number) => Promise<void> };
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(data.title, {
        body: data.body,
        tag: data.tag ?? "daily",
        icon: "/icons/icon-192.png",
        badge: "/icons/badge-96.png",
        data: { url: data.url ?? "/" },
      }),
      data.count != null && nav.setAppBadge ? nav.setAppBadge(data.count).catch(() => undefined) : Promise.resolve(),
    ]),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data as { url?: string })?.url ?? "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of all) {
        if (new URL(c.url).origin === self.location.origin) {
          await c.focus();
          if ("navigate" in c) await (c as WindowClient).navigate(url).catch(() => undefined);
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
