import { useEffect, useState } from "react";
import { api, ApiError, clearTodayCache, type PushSubscriptionInfo, type Room, type SessionInfo } from "../api.ts";
import { fmtDateTime } from "../format.ts";
import { currentSubscription, disablePush, enablePush, pushSupport } from "../push.ts";
import { useToast } from "../toast.tsx";

export function SettingsPage() {
  return (
    <div className="page">
      <header className="page-head">
        <h1>Einstellungen</h1>
      </header>
      <PushSection />
      <RoomsSection />
      <DevicesSection />
      <section className="card">
        <h2 className="group-title">Über</h2>
        <p className="small">
          Die Intervalle der Pflanzenliste sind Richtwerte. Wie oft eine Pflanze wirklich Wasser braucht, hängt von Topf, Erde und Heizungsluft ab.
          Prüfe vor dem Gießen mit dem Finger, ob die Erde trocken ist, und passe die Intervalle bei Bedarf an.
        </p>
        <p className="small"><a href="/api/docs" target="_blank" rel="noreferrer">API-Dokumentation</a></p>
      </section>
      <LogoutButton />
    </div>
  );
}

function PushSection() {
  const support = pushSupport();
  const [time, setTime] = useState<string>("");
  const [subs, setSubs] = useState<PushSubscriptionInfo[] | null>(null);
  const [hasLocal, setHasLocal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const toast = useToast();

  const load = async () => {
    const [s, list, local] = await Promise.all([api.settings(), api.pushSubscriptions(), currentSubscription()]);
    setTime(s.reminderTime);
    setSubs(list);
    setHasLocal(local !== null);
  };
  useEffect(() => {
    void load().catch(() => setMsg("Keine Verbindung zum Server."));
  }, []);

  const mine = subs?.find((s) => s.current) ?? null;
  const active = hasLocal && mine !== null;
  const permission = typeof Notification !== "undefined" ? Notification.permission : "default";

  const saveTime = async (v: string) => {
    setTime(v);
    if (!/^\d{2}:\d{2}$/.test(v)) return;
    await api.updateSettings({ reminderTime: v });
    toast({ text: `Erinnerung täglich um ${v} Uhr` }, 3000);
  };

  const enable = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await enablePush();
      if (r === "denied") setMsg("Benachrichtigungen sind blockiert. Erlaube sie in den Einstellungen des Handys für diese App.");
      else if (r === "default") setMsg("Keine Entscheidung getroffen. Tippe erneut, um zu fragen.");
      await load();
    } catch (e) {
      setMsg(`Aktivieren fehlgeschlagen: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    await disablePush(mine?.id ?? null);
    await load();
    setBusy(false);
  };

  const test = async () => {
    setBusy(true);
    try {
      const r = await api.pushTest();
      toast({ text: r.ok > 0 ? "Test-Nachricht gesendet. Sie sollte gleich erscheinen." : "Senden fehlgeschlagen." });
      await load();
    } catch (e) {
      toast({ text: e instanceof ApiError ? e.message : "Fehler" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2 className="group-title">Tägliche Erinnerung</h2>
      <label className="field inline">
        <span>Uhrzeit</span>
        <input type="time" value={time} onChange={(e) => void saveTime(e.target.value)} step={300} />
      </label>
      <p className="muted small">Eine Sammelnachricht pro Tag, nur wenn etwas fällig ist.</p>

      {support.kind === "ios-needs-install" && (
        <div className="howto">
          <p><strong>Auf dem iPhone geht Push nur aus der installierten App.</strong></p>
          <ol>
            <li>Tippe in Safari unten auf <span aria-label="Teilen">Teilen</span> (Quadrat mit Pfeil).</li>
            <li>Wähle „Zum Home-Bildschirm“.</li>
            <li>Öffne die App über das neue Symbol und komm hierher zurück.</li>
          </ol>
          <p className="muted small">Das funktioniert ab iOS 16.4.</p>
        </div>
      )}
      {support.kind === "ios-too-old" && <p className="warn">Für Push-Nachrichten wird mindestens iOS 16.4 gebraucht.</p>}
      {support.kind === "unsupported" && <p className="warn">Dieser Browser unterstützt keine Push-Nachrichten.</p>}

      {support.kind === "supported" && (
        <>
          {active ? (
            <p className="ok">✓ Auf diesem Gerät aktiv{mine?.lastOkAt ? `, zuletzt zugestellt ${fmtDateTime(mine.lastOkAt)}` : ""}.</p>
          ) : permission === "denied" ? (
            <p className="warn">Benachrichtigungen sind für diese App blockiert. Erlaube sie in den System-Einstellungen und lade die App neu.</p>
          ) : (
            <p className="small">Wir fragen erst nach der Erlaubnis, wenn du auf den Knopf tippst.</p>
          )}
          {mine?.lastError && <p className="warn small">Letzter Fehler: {mine.lastError}</p>}
          <div className="row">
            {!active ? (
              <button className="btn primary" onClick={() => void enable()} disabled={busy || permission === "denied"}>
                Erinnerungen aktivieren
              </button>
            ) : (
              <>
                <button className="btn" onClick={() => void test()} disabled={busy}>Test senden</button>
                <button className="btn ghost" onClick={() => void disable()} disabled={busy}>Deaktivieren</button>
              </>
            )}
          </div>
        </>
      )}
      {msg && <p className="warn small">{msg}</p>}
      {subs && subs.length > 0 && (
        <p className="muted small">Push aktiv auf: {subs.map((s) => s.deviceName ?? "unbekannt").join(", ")}</p>
      )}
    </section>
  );
}

function RoomsSection() {
  const [rooms, setRooms] = useState<Room[]>([]);
  const toast = useToast();
  const load = () => api.rooms().then(setRooms).catch(() => undefined);
  useEffect(() => void load(), []);

  const rename = async (r: Room) => {
    const name = prompt("Neuer Name", r.name)?.trim();
    if (!name || name === r.name) return;
    try {
      await api.updateRoom(r.id, { name });
      clearTodayCache();
      await load();
    } catch (e) {
      toast({ text: (e as Error).message });
    }
  };
  const remove = async (r: Room) => {
    if (!confirm(`Zimmer „${r.name}“ löschen?`)) return;
    try {
      await api.deleteRoom(r.id);
      await load();
    } catch (e) {
      toast({ text: (e as Error).message });
    }
  };
  const move = async (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= rooms.length) return;
    const order = [...rooms];
    [order[i], order[j]] = [order[j]!, order[i]!];
    await Promise.all(order.map((r, idx) => (r.sortOrder !== idx ? api.updateRoom(r.id, { sortOrder: idx }) : null)));
    await load();
  };

  if (rooms.length === 0) return null;
  return (
    <section className="card">
      <h2 className="group-title">Zimmer</h2>
      <p className="muted small">Die Reihenfolge gilt auch für die Heute-Liste.</p>
      <ul className="rooms">
        {rooms.map((r, i) => (
          <li key={r.id}>
            <button className="room-name" onClick={() => void rename(r)}>
              {r.name} <span className="muted small">{r.plantCount}</span>
            </button>
            <button className="icon-btn" onClick={() => void move(i, -1)} disabled={i === 0} aria-label={`${r.name} nach oben`}>↑</button>
            <button className="icon-btn" onClick={() => void move(i, 1)} disabled={i === rooms.length - 1} aria-label={`${r.name} nach unten`}>↓</button>
            <button className="icon-btn" onClick={() => void remove(r)} disabled={r.plantCount > 0} aria-label={`${r.name} löschen`}>✕</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DevicesSection() {
  const [list, setList] = useState<SessionInfo[]>([]);
  const load = () => api.sessions().then(setList).catch(() => undefined);
  useEffect(() => void load(), []);
  const remove = async (s: SessionInfo) => {
    if (!confirm(`${s.deviceName} abmelden?`)) return;
    await api.deleteSession(s.id);
    await load();
  };
  return (
    <section className="card">
      <h2 className="group-title">Angemeldete Geräte</h2>
      <ul className="rooms">
        {list.map((s) => (
          <li key={s.id}>
            <span className="room-name">
              {s.deviceName} {s.current && <span className="muted small">(dieses Gerät)</span>}
              <br />
              <span className="muted small">zuletzt aktiv {fmtDateTime(s.lastSeenAt)}</span>
            </span>
            {!s.current && (
              <button className="btn small ghost" onClick={() => void remove(s)}>Abmelden</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function LogoutButton() {
  return (
    <button
      className="btn ghost"
      onClick={async () => {
        await disablePush(null).catch(() => undefined);
        await api.logout().catch(() => undefined);
        clearTodayCache();
        location.href = "/";
      }}
    >
      Abmelden
    </button>
  );
}
