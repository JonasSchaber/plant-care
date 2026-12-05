import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { LIGHT_LABELS, TASK_LABELS, todayInBerlin, type Species } from "@plant-care/shared";
import { api, ApiError, type CareEvent, type Plant } from "../api.ts";
import { fmtShort, relativeDay, TASK_ICONS } from "../format.ts";
import { useSpecies } from "../useSpecies.ts";
import { useToast } from "../toast.tsx";

const FIELD_LABELS: Record<string, string> = {
  water_summer_days: "Gießen im Sommer",
  water_winter_days: "Gießen im Winter",
  fertilize_days: "Düngeintervall",
  fertilize_months: "Düngesaison",
  repot_months: "Umtopfintervall",
};

export function PlantDetailPage({ id }: { id: number }) {
  const [plant, setPlant] = useState<Plant | null>(null);
  const [events, setEvents] = useState<CareEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const species = useSpecies();
  const [, navigate] = useLocation();
  const toast = useToast();
  const today = todayInBerlin();

  const load = () =>
    Promise.all([api.plant(id), api.events(id)])
      .then(([p, e]) => {
        setPlant(p);
        setEvents(e);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Keine Verbindung."));

  useEffect(() => {
    void load();
  }, [id]);

  if (error) return <div className="page"><p className="error">{error}</p></div>;
  if (!plant) return <div className="page"><div className="skeleton tall" /></div>;

  const sp: Species | undefined = species?.find((s) => s.id === plant.speciesId);

  const remove = async () => {
    if (!confirm(`„${plant.name}“ wirklich löschen? Der Verlauf geht dabei verloren.`)) return;
    await api.deletePlant(plant.id);
    toast({ text: `${plant.name} gelöscht` });
    navigate("/pflanzen");
  };

  const doNow = async (type: "water" | "fertilize" | "repot") => {
    const r = await api.complete(plant.id, type);
    toast({ text: `${TASK_LABELS[type]} eingetragen`, action: { label: "Rückgängig", run: () => void api.undo(r.eventId).then(load) } });
    await load();
  };

  return (
    <div className="page">
      <div className="detail-top">
        <button className="back" onClick={() => history.length > 1 ? history.back() : navigate("/pflanzen")} aria-label="Zurück">‹</button>
        <Link href={`/pflanzen/${plant.id}/bearbeiten`} className="btn small">Bearbeiten</Link>
      </div>
      {plant.photoUrl ? (
        <img className="hero" src={plant.photoUrl} alt={plant.name} />
      ) : (
        <div className="hero placeholder" aria-hidden>🪴</div>
      )}
      <h1>{plant.name}</h1>
      <p className="muted">
        {plant.speciesName ? `${plant.speciesName} · ${plant.speciesBotanical}` : "Sonstige"}
        <br />
        {plant.roomName} · {LIGHT_LABELS[plant.light]}
        {plant.potSizeCm ? ` · Topf ${plant.potSizeCm} cm` : ""}
      </p>

      <ul className="due-list">
        {plant.tasks.map((t) => (
          <li key={t.type} className={t.status === "overdue" ? "overdue" : ""}>
            <span className="due-label">{TASK_ICONS[t.type]} {TASK_LABELS[t.type]}</span>
            <span className="due-when">
              {t.due ? (t.status === "overdue" ? `überfällig seit ${fmtShort(t.due)}` : relativeDay(t.due, today)) : t.type === "repot" ? "Datum unbekannt" : "nicht geplant"}
              {t.snoozedUntil && t.due === t.snoozedUntil && <span className="muted small"> (verschoben)</span>}
              <span className="muted small">
                {" "}
                · zuletzt {plant.last[t.type] ? relativeDay(plant.last[t.type]!, today) : "unbekannt"}
              </span>
            </span>
            <button className="btn small" onClick={() => void doNow(t.type)}>Jetzt erledigt</button>
          </li>
        ))}
      </ul>

      {sp && (
        <section className="card">
          <h2 className="group-title">Pflegehinweis</h2>
          <p>{sp.hint}</p>
          {sp.uncertain.length > 0 && (
            <p className="warn small">
              Richtwert prüfen: {sp.uncertain.map((f) => FIELD_LABELS[f] ?? f).join(", ")}
            </p>
          )}
        </section>
      )}

      {plant.notes && (
        <section className="card">
          <h2 className="group-title">Notizen</h2>
          <p className="pre">{plant.notes}</p>
        </section>
      )}

      <section className="card">
        <h2 className="group-title">Verlauf</h2>
        {events.length === 0 ? (
          <p className="muted small">Noch keine Einträge.</p>
        ) : (
          <ul className="history">
            {events.slice(0, 30).map((e) => (
              <li key={e.id}>
                <span>{TASK_ICONS[e.type]} {TASK_LABELS[e.type]}</span>
                <span className="muted small">
                  {fmtShort(e.date)}
                  {e.deviceName ? ` · ${e.deviceName}` : ""}
                  {e.source === "edit" ? " · eingetragen" : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <button className="btn danger" onClick={() => void remove()}>Pflanze löschen</button>
    </div>
  );
}
