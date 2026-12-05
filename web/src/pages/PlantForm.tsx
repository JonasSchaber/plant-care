import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import {
  LIGHT_LABELS,
  LIGHT_LEVELS,
  searchSpecies,
  todayInBerlin,
  waterIntervalAt,
  type IntervalOverrides,
  type Light,
  type Species,
  type TaskType,
} from "@plant-care/shared";
import { api, ApiError, OfflineError, type Plant, type PlantPayload, type Room } from "../api.ts";
import { prepareImage } from "../image.ts";
import { useSpecies } from "../useSpecies.ts";
import { useToast } from "../toast.tsx";

const ROOM_SUGGESTIONS = ["Wohnzimmer", "Schlafzimmer", "Küche", "Bad", "Arbeitszimmer", "Flur"];
const OTHER = "__other__";

type OverrideKey = keyof IntervalOverrides;
const OVERRIDE_FIELDS: { key: OverrideKey; label: string; unit: string }[] = [
  { key: "waterSummerDays", label: "Gießen Sommer (Apr bis Sep)", unit: "Tage" },
  { key: "waterWinterDays", label: "Gießen Winter (Okt bis Mär)", unit: "Tage" },
  { key: "fertilizeDays", label: "Düngen (in der Saison)", unit: "Tage" },
  { key: "repotMonths", label: "Umtopfen", unit: "Monate" },
];

function shortName(s: Species) {
  return s.name_de.replace(/\s*\(.*\)\s*$/, "");
}

export function PlantFormPage({ id }: { id?: number }) {
  const editing = id !== undefined;
  const today = todayInBerlin();
  const species = useSpecies();
  const [, navigate] = useLocation();
  const toast = useToast();

  const [original, setOriginal] = useState<Plant | null>(null);
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [name, setName] = useState("");
  const [speciesId, setSpeciesId] = useState<string | null>(null); // null = noch nicht gewählt, OTHER = Sonstige
  const [query, setQuery] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [roomId, setRoomId] = useState<number | null>(null);
  const [newRoom, setNewRoom] = useState<string | null>(null);
  const [light, setLight] = useState<Light>("hell");
  const [potSize, setPotSize] = useState("");
  const [notes, setNotes] = useState("");
  const [last, setLast] = useState<Record<TaskType, string>>({ water: today, fertilize: today, repot: "" });
  const [overrides, setOverrides] = useState<Record<OverrideKey, string>>({
    waterSummerDays: "",
    waterWinterDays: "",
    fertilizeDays: "",
    repotMonths: "",
  });
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.rooms().then((r) => {
      setRooms(r);
      if (!editing && r.length > 0) {
        const lastRoom = Number(localStorage.getItem("plant-care:last-room"));
        setRoomId(r.find((x) => x.id === lastRoom)?.id ?? r[0]!.id);
      }
      if (r.length === 0) setNewRoom("");
    }).catch(() => setError("Keine Verbindung zum Server."));
    if (editing) {
      api.plant(id).then((p) => {
        setOriginal(p);
        setName(p.name);
        setSpeciesId(p.speciesId ?? OTHER);
        setRoomId(p.roomId);
        setLight(p.light);
        setPotSize(p.potSizeCm ? String(p.potSizeCm) : "");
        setNotes(p.notes);
        setLast({ water: p.last.water ?? "", fertilize: p.last.fertilize ?? "", repot: p.last.repot ?? "" });
        const o = p.overrides;
        setOverrides({
          waterSummerDays: o.waterSummerDays?.toString() ?? "",
          waterWinterDays: o.waterWinterDays?.toString() ?? "",
          fertilizeDays: o.fertilizeDays?.toString() ?? "",
          repotMonths: o.repotMonths?.toString() ?? "",
        });
        if (Object.values(o).some((v) => v != null) || p.notes || p.potSizeCm) setMore(true);
      }).catch((e) => setError(e instanceof ApiError ? e.message : "Keine Verbindung."));
    }
  }, [id]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const selected = speciesId && speciesId !== OTHER ? species?.find((s) => s.id === speciesId) ?? null : null;
  const isOther = speciesId === OTHER;
  const matches = useMemo(() => (species ? searchSpecies(query, species).slice(0, 8) : []), [species, query]);

  const defaults = useMemo(() => {
    const none = { waterSummerDays: null, waterWinterDays: null, fertilizeDays: null, repotMonths: null };
    if (!selected) return null;
    return {
      waterSummerDays: waterIntervalAt({ species: selected, light, overrides: none }, "2026-07-01"),
      waterWinterDays: waterIntervalAt({ species: selected, light, overrides: none }, "2026-01-01"),
      fertilizeDays: selected.fertilize_days,
      repotMonths: selected.repot_months,
    };
  }, [selected, light]);

  const pickSpecies = (s: Species | null) => {
    setSpeciesId(s ? s.id : OTHER);
    setPickerOpen(false);
    setQuery("");
    if (!s) setMore(true);
    if (s && (!name.trim() || species?.some((x) => shortName(x) === name.trim()))) setName(shortName(s));
  };

  const onPhoto = (f: File | undefined) => {
    if (!f) return;
    setPhoto(f);
    setPreview(URL.createObjectURL(f));
  };

  const num = (v: string) => (v.trim() === "" ? null : Math.max(1, Math.round(Number(v))));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!speciesId) return setError("Bitte eine Art wählen oder „Sonstige“.");
    if (!name.trim()) return setError("Bitte einen Namen eingeben.");
    if (roomId == null && !newRoom?.trim()) return setError("Bitte ein Zimmer wählen.");
    const o: IntervalOverrides = {
      waterSummerDays: num(overrides.waterSummerDays),
      waterWinterDays: num(overrides.waterWinterDays),
      fertilizeDays: num(overrides.fertilizeDays),
      repotMonths: num(overrides.repotMonths),
    };
    if (isOther && (o.waterSummerDays == null || o.waterWinterDays == null)) {
      setMore(true);
      return setError("Bei „Sonstige“ bitte das Gießintervall für Sommer und Winter eintragen.");
    }
    try {
      setBusy("Speichern …");
      let rid = roomId;
      if (newRoom?.trim()) {
        const existing = rooms?.find((r) => r.name.toLowerCase() === newRoom.trim().toLowerCase());
        rid = existing ? existing.id : (await api.createRoom(newRoom.trim())).id;
      }
      localStorage.setItem("plant-care:last-room", String(rid));
      const changedLast: PlantPayload["last"] = {};
      for (const t of ["water", "fertilize", "repot"] as TaskType[]) {
        if (last[t] && last[t] !== (original?.last[t] ?? "")) changedLast[t] = last[t];
      }
      const payload: PlantPayload = {
        name: name.trim(),
        speciesId: isOther ? null : speciesId,
        roomId: rid!,
        light,
        potSizeCm: num(potSize),
        notes: notes.trim(),
        overrides: o,
        last: changedLast,
      };
      const plant = editing ? await api.updatePlant(id, payload) : await api.createPlant(payload);
      if (photo) {
        setBusy("Foto wird hochgeladen …");
        try {
          await api.uploadPhoto(plant.id, await prepareImage(photo));
        } catch (err) {
          toast({ text: `Pflanze gespeichert, aber das Foto ging nicht: ${(err as Error).message}` }, 8000);
        }
      }
      navigate(editing ? `/pflanzen/${plant.id}` : "/pflanzen", { replace: editing });
      if (!editing) toast({ text: `${plant.name} angelegt` });
    } catch (err) {
      setError(err instanceof OfflineError ? "Keine Verbindung zum Server." : (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const removePhoto = async () => {
    if (!original) return;
    await api.deletePhoto(original.id);
    setOriginal({ ...original, photoUrl: null, thumbUrl: null });
  };

  const currentPhoto = preview ?? original?.photoUrl ?? null;

  return (
    <form className="page form" onSubmit={submit}>
      <div className="detail-top">
        <button type="button" className="back" onClick={() => history.back()} aria-label="Abbrechen">‹</button>
        <h1 className="form-title">{editing ? "Bearbeiten" : "Neue Pflanze"}</h1>
        <span />
      </div>

      <button type="button" className={`photo-pick${currentPhoto ? " has" : ""}`} onClick={() => fileRef.current?.click()}>
        {currentPhoto ? <img src={currentPhoto} alt="Foto" /> : <span><span className="photo-icon" aria-hidden>📷</span>Foto aufnehmen oder wählen</span>}
      </button>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
      {editing && original?.photoUrl && !preview && (
        <button type="button" className="link small" onClick={() => void removePhoto()}>Foto entfernen</button>
      )}

      <div className="field">
        <span>Art</span>
        {speciesId && !pickerOpen ? (
          <button type="button" className="picked" onClick={() => setPickerOpen(true)}>
            <span>
              {selected ? <>{selected.name_de} <span className="muted small">{selected.name_bot}</span></> : "Sonstige (eigene Intervalle)"}
            </span>
            <span className="muted small">ändern</span>
          </button>
        ) : (
          <div className="picker">
            <input
              type="search"
              placeholder="Suchen, z. B. Monstera"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setPickerOpen(true)}
              autoComplete="off"
              aria-label="Art suchen"
            />
            {(pickerOpen || !speciesId) && (
              <ul className="picker-list" role="listbox">
                {matches.map((s) => (
                  <li key={s.id}>
                    <button type="button" role="option" aria-selected={s.id === speciesId} onClick={() => pickSpecies(s)}>
                      {s.name_de} <span className="muted small">{s.name_bot}</span>
                    </button>
                  </li>
                ))}
                <li>
                  <button type="button" role="option" aria-selected={isOther} onClick={() => pickSpecies(null)}>
                    Sonstige <span className="muted small">eigene Intervalle</span>
                  </button>
                </li>
              </ul>
            )}
          </div>
        )}
      </div>

      <label className="field">
        <span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="z. B. Monstera am Fenster" required />
      </label>

      <div className="field">
        <span>Zimmer</span>
        <div className="chips wrap">
          {rooms?.map((r) => (
            <button type="button" key={r.id} className={`chip${roomId === r.id && newRoom === null ? " on" : ""}`} onClick={() => { setRoomId(r.id); setNewRoom(null); }}>
              {r.name}
            </button>
          ))}
          {newRoom === null && (
            <button type="button" className="chip ghost" onClick={() => setNewRoom("")}>+ Neu</button>
          )}
        </div>
        {newRoom !== null && (
          <>
            <input value={newRoom} onChange={(e) => setNewRoom(e.target.value)} placeholder="Name des Zimmers" maxLength={60} aria-label="Neues Zimmer" />
            <div className="chips wrap">
              {ROOM_SUGGESTIONS.filter((s) => !rooms?.some((r) => r.name === s)).map((s) => (
                <button type="button" key={s} className={`chip small${newRoom === s ? " on" : ""}`} onClick={() => setNewRoom(s)}>{s}</button>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="field">
        <span>Licht</span>
        <div className="segmented" role="radiogroup" aria-label="Licht">
          {LIGHT_LEVELS.map((l) => (
            <button type="button" key={l} role="radio" aria-checked={light === l} className={light === l ? "on" : ""} onClick={() => setLight(l)}>
              {LIGHT_LABELS[l]}
            </button>
          ))}
        </div>
      </div>

      <div className="grid-2">
        <label className="field">
          <span>Zuletzt gegossen</span>
          <input type="date" max={today} value={last.water} onChange={(e) => setLast({ ...last, water: e.target.value })} />
        </label>
        <label className="field">
          <span>Zuletzt gedüngt</span>
          <input type="date" max={today} value={last.fertilize} onChange={(e) => setLast({ ...last, fertilize: e.target.value })} />
        </label>
      </div>

      <button type="button" className="disclosure" onClick={() => setMore(!more)} aria-expanded={more}>
        {more ? "▾" : "▸"} Weitere Angaben
      </button>

      {more && (
        <div className="more">
          <label className="field">
            <span>Zuletzt umgetopft</span>
            <input type="date" max={today} value={last.repot} onChange={(e) => setLast({ ...last, repot: e.target.value })} />
          </label>
          <label className="field">
            <span>Topfgröße (cm, optional)</span>
            <input type="number" inputMode="numeric" min={1} max={200} value={potSize} onChange={(e) => setPotSize(e.target.value)} />
          </label>
          <fieldset className="field">
            <legend>{isOther ? "Intervalle" : "Eigene Intervalle (leer = Richtwert der Art)"}</legend>
            {OVERRIDE_FIELDS.map((f) => (
              <label key={f.key} className="interval">
                <span>{f.label}{isOther && f.key.startsWith("water") ? " *" : ""}</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={f.unit === "Tage" ? 365 : 120}
                  value={overrides[f.key]}
                  placeholder={defaults?.[f.key] != null ? String(defaults[f.key]) : isOther ? "" : "nie"}
                  onChange={(e) => setOverrides({ ...overrides, [f.key]: e.target.value })}
                />
                <span className="muted small">{f.unit}</span>
              </label>
            ))}
            {selected && light !== "hell" && <p className="muted small">Die Richtwerte zum Gießen sind wegen des Lichts schon verlängert.</p>}
          </fieldset>
          <label className="field">
            <span>Notizen</span>
            <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} />
          </label>
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-actions">
        <button className="btn primary big" disabled={!!busy}>{busy ?? (editing ? "Speichern" : "Pflanze anlegen")}</button>
      </div>
    </form>
  );
}
