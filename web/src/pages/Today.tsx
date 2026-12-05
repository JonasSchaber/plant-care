import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { TASK_DONE_LABELS, TASK_LABELS, type TaskType } from "@plant-care/shared";
import { api, ApiError, loadTodayCache, OfflineError, saveTodayCache, type TaskItem, type Today } from "../api.ts";
import { fmtLong, fmtTime, fmtWeekday, overdueText, TASK_ICONS } from "../format.ts";
import { setBadge } from "../push.ts";
import { useToast } from "../toast.tsx";

export function TodayPage() {
  const [data, setData] = useState<Today | null>(() => loadTodayCache()?.data ?? null);
  const [offlineSince, setOfflineSince] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const t = await api.today();
      setData(t);
      saveTodayCache(t);
      setOfflineSince(null);
      setError(null);
      setBadge(t.counts.open);
    } catch (e) {
      if (e instanceof OfflineError) {
        const cached = loadTodayCache();
        setOfflineSince(cached?.savedAt ?? new Date().toISOString());
        if (cached) setData(cached.data);
      } else {
        setError(e instanceof ApiError ? e.message : "Fehler beim Laden.");
      }
    }
  }, []);

  useEffect(() => {
    void load();
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", load);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", load);
    };
  }, [load]);

  const key = (t: TaskItem) => `${t.plantId}:${t.type}`;
  const offline = offlineSince !== null;

  const run = async (t: TaskItem, fn: () => Promise<unknown>) => {
    setBusy(key(t));
    try {
      await fn();
      await load();
    } catch (e) {
      toast({ text: e instanceof OfflineError ? "Offline: Änderung nicht möglich." : (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const complete = (t: TaskItem) =>
    run(t, async () => {
      const r = await api.complete(t.plantId, t.type);
      setOpen(null);
      toast({
        text: `${TASK_DONE_LABELS[t.type]}: ${t.plantName}`,
        action: { label: "Rückgängig", run: () => void run(t, () => api.undo(r.eventId)) },
      });
    });

  const undo = (t: TaskItem) => run(t, () => api.undo(t.doneEventId!));

  const snooze = (t: TaskItem, days: number) =>
    run(t, async () => {
      await api.snooze(t.plantId, t.type, days);
      setOpen(null);
      toast({
        text: `${t.plantName}: ${TASK_LABELS[t.type]} ${days === 1 ? "morgen" : `in ${days} Tagen`}`,
        action: { label: "Rückgängig", run: () => void run(t, () => api.clearSnooze(t.plantId, t.type)) },
      });
    });

  if (!data) {
    return (
      <div className="page">
        <h1>Heute</h1>
        {error ? <p className="error">{error}</p> : offline ? <p className="muted">Offline und noch keine Daten gespeichert.</p> : <Skeleton />}
      </div>
    );
  }

  const allTasks = data.groups.flatMap((g) => g.tasks);
  const openCount = allTasks.filter((t) => t.doneEventId == null).length;

  return (
    <div className="page">
      <header className="page-head">
        <h1>Heute</h1>
        <p className="muted">{fmtLong(data.date)}</p>
      </header>

      {offline && (
        <div className="banner" role="status">
          Offline. Stand von {fmtTime(offlineSince!)} Uhr. Abhaken ist erst wieder mit Verbindung möglich.
        </div>
      )}
      {error && <p className="error">{error}</p>}

      {allTasks.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden>
            🌿
          </div>
          <p>Heute ist nichts zu tun.</p>
          <Link href="/pflanzen" className="muted">
            Zu deinen Pflanzen
          </Link>
        </div>
      ) : (
        <>
          <p className="summary">
            {openCount === 0
              ? "Alles erledigt. Schön!"
              : `${openCount} ${openCount === 1 ? "Aufgabe" : "Aufgaben"} offen${data.counts.overdue ? `, ${data.counts.overdue} überfällig` : ""}`}
          </p>
          {data.groups.map((g) => (
            <section key={g.roomId} className="group">
              <h2 className="group-title">{g.roomName}</h2>
              <ul className="tasks">
                {g.tasks.map((t) => (
                  <TaskRow
                    key={key(t)}
                    t={t}
                    busy={busy === key(t)}
                    disabled={offline}
                    expanded={open === key(t)}
                    onToggle={() => setOpen(open === key(t) ? null : key(t))}
                    onComplete={() => (t.doneEventId ? undo(t) : complete(t))}
                    onSnooze={(d) => snooze(t, d)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}

      <Preview data={data} />
    </div>
  );
}

function TaskRow(props: {
  t: TaskItem;
  busy: boolean;
  disabled: boolean;
  expanded: boolean;
  onToggle: () => void;
  onComplete: () => void;
  onSnooze: (days: number) => void;
}) {
  const { t } = props;
  const done = t.doneEventId != null;
  const overdue = !done && t.status === "overdue";
  return (
    <li className={`task${done ? " done" : ""}${overdue ? " overdue" : ""}`}>
      <div className="task-main">
        <button className="task-body" onClick={props.onToggle} aria-expanded={props.expanded} disabled={done}>
          <Thumb url={t.thumbUrl} />
          <span className="task-text">
            <span className="task-plant">{t.plantName}</span>
            <span className="task-type">
              {TASK_ICONS[t.type]} {TASK_LABELS[t.type]}
              {overdue && <span className="badge-overdue">{overdueText(t.daysOverdue)}</span>}
            </span>
          </span>
        </button>
        <button
          className={`check${done ? " checked" : ""}`}
          onClick={props.onComplete}
          disabled={props.busy || props.disabled}
          aria-label={done ? `${TASK_LABELS[t.type]} bei ${t.plantName} rückgängig machen` : `${t.plantName}: ${TASK_LABELS[t.type]} erledigt`}
          aria-pressed={done}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </button>
      </div>
      {props.expanded && !done && (
        <div className="task-actions">
          <span className="muted small">{t.type === "water" ? "Erde noch feucht?" : "Verschieben"}</span>
          <div className="chips">
            {[1, 2, 3].map((d) => (
              <button key={d} className="chip" disabled={props.busy || props.disabled} onClick={() => props.onSnooze(d)}>
                +{d} {d === 1 ? "Tag" : "Tage"}
              </button>
            ))}
          </div>
          <Link href={`/pflanzen/${t.plantId}`} className="small">
            Zur Pflanze
          </Link>
        </div>
      )}
    </li>
  );
}

export function Thumb({ url, size = 44 }: { url: string | null; size?: number }) {
  return url ? (
    <img className="thumb" src={url} alt="" width={size} height={size} loading="lazy" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
  ) : (
    <span className="thumb placeholder" style={{ width: size, height: size }} aria-hidden>
      🪴
    </span>
  );
}

function Preview({ data }: { data: Today }) {
  const total = data.upcoming.reduce((n, d) => n + d.tasks.length, 0);
  return (
    <section className="preview">
      <h2 className="group-title">Nächste 7 Tage</h2>
      {total === 0 ? (
        <p className="muted small">In den nächsten 7 Tagen steht nichts an.</p>
      ) : (
        <ul className="preview-list">
          {data.upcoming
            .filter((d) => d.tasks.length > 0)
            .map((d) => (
              <li key={d.date} className="preview-day">
                <span className="preview-date">{fmtWeekday(d.date)}</span>
                <span className="preview-items">
                  {d.tasks.map((t) => (
                    <span key={`${t.plantId}:${t.type}`} className="preview-item">
                      {TASK_ICONS[t.type as TaskType]} {t.plantName}
                    </span>
                  ))}
                </span>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}

function Skeleton() {
  return (
    <div aria-busy="true" aria-label="Lädt">
      {[0, 1, 2].map((i) => (
        <div key={i} className="skeleton" />
      ))}
    </div>
  );
}
