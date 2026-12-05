import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { TASK_LABELS, todayInBerlin, type TaskDue } from "@plant-care/shared";
import { api, ApiError, OfflineError, type Plant } from "../api.ts";
import { relativeDay, TASK_ICONS } from "../format.ts";
import { Thumb } from "./Today.tsx";

function nextTask(p: Plant): TaskDue | null {
  return (
    p.tasks.filter((t) => t.due).sort((a, b) => (a.due! < b.due! ? -1 : a.due! > b.due! ? 1 : 0))[0] ?? null
  );
}

export function PlantsPage() {
  const [plants, setPlants] = useState<Plant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    api
      .plants()
      .then(setPlants)
      .catch((e) => setError(e instanceof OfflineError ? "Offline. Die Pflanzenliste braucht eine Verbindung." : e instanceof ApiError ? e.message : "Fehler"));
  }, []);

  const groups = useMemo(() => {
    const list = (plants ?? []).filter((p) => {
      const s = q.trim().toLowerCase();
      return !s || p.name.toLowerCase().includes(s) || (p.speciesName ?? "").toLowerCase().includes(s) || p.roomName.toLowerCase().includes(s);
    });
    const map = new Map<string, Plant[]>();
    for (const p of list) map.set(p.roomName, [...(map.get(p.roomName) ?? []), p]);
    return [...map.entries()];
  }, [plants, q]);

  const today = todayInBerlin();

  return (
    <div className="page">
      <header className="page-head">
        <h1>Pflanzen</h1>
        {plants && <p className="muted">{plants.length} {plants.length === 1 ? "Pflanze" : "Pflanzen"}</p>}
      </header>
      {error && <p className="error">{error}</p>}
      {plants && plants.length > 5 && (
        <input className="search" type="search" placeholder="Suchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Pflanzen suchen" />
      )}
      {plants && plants.length === 0 && (
        <div className="empty">
          <div className="empty-icon" aria-hidden>🪴</div>
          <p>Noch keine Pflanzen. Leg deine erste an.</p>
        </div>
      )}
      {groups.map(([room, list]) => (
        <section key={room} className="group">
          <h2 className="group-title">{room}</h2>
          <ul className="plant-list">
            {list.map((p) => {
              const n = nextTask(p);
              return (
                <li key={p.id}>
                  <Link href={`/pflanzen/${p.id}`} className="plant-row">
                    <Thumb url={p.thumbUrl} size={56} />
                    <span className="plant-text">
                      <span className="plant-name">{p.name}</span>
                      <span className="muted small">{p.speciesName ?? "Sonstige"}</span>
                    </span>
                    {n && (
                      <span className={`next${n.status === "overdue" ? " overdue" : ""}`}>
                        {TASK_ICONS[n.type]} {n.status === "upcoming" ? relativeDay(n.due!, today) : n.status === "overdue" ? "überfällig" : "heute"}
                        <span className="sr-only"> {TASK_LABELS[n.type]}</span>
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <Link href="/pflanzen/neu" className="fab" aria-label="Pflanze hinzufügen">
        +
      </Link>
    </div>
  );
}
