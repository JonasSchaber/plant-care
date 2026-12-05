import { describe, expect, it } from "vitest";
import { SPECIES, searchSpecies } from "../src/index.ts";

const FIELDS = [
  "water_summer_days",
  "water_winter_days",
  "fertilize_days",
  "fertilize_months",
  "repot_months",
];

describe("Pflanzenliste", () => {
  it("enthält mindestens 40 Arten mit eindeutiger id", () => {
    expect(SPECIES.length).toBeGreaterThanOrEqual(40);
    expect(new Set(SPECIES.map((s) => s.id)).size).toBe(SPECIES.length);
  });

  it.each(SPECIES.map((s) => [s.id, s] as const))("%s hat plausible Werte", (_id, s) => {
    expect(s.id).toMatch(/^[a-z0-9-]+$/);
    expect(s.name_de.length).toBeGreaterThan(1);
    expect(s.name_bot.length).toBeGreaterThan(1);
    expect(s.water_summer_days).toBeGreaterThanOrEqual(1);
    expect(s.water_winter_days).toBeGreaterThanOrEqual(s.water_summer_days);
    expect(s.water_winter_days).toBeLessThanOrEqual(60);
    if (s.fertilize_days !== null) expect(s.fertilize_days).toBeGreaterThanOrEqual(7);
    for (const m of s.fertilize_months) expect(m >= 1 && m <= 12).toBe(true);
    if (s.repot_months !== null) expect(s.repot_months).toBeGreaterThanOrEqual(6);
    expect(s.hint.length).toBeGreaterThan(10);
    for (const f of s.uncertain) expect(FIELDS).toContain(f);
  });
});

describe("Artsuche", () => {
  it("findet deutsche Namen am Wortanfang zuerst", () => {
    expect(searchSpecies("mons")[0]?.id).toBe("monstera");
  });

  it("findet botanische Namen", () => {
    expect(searchSpecies("zamio")[0]?.id).toBe("gluecksfeder");
  });

  it("ignoriert Umlaute und Groß-/Kleinschreibung", () => {
    expect(searchSpecies("gluecks").map((s) => s.id)).toContain("gluecksfeder");
    expect(searchSpecies("GLÜCK").map((s) => s.id)).toContain("glueckskastanie");
  });

  it("findet Teilwörter in Klammern", () => {
    expect(searchSpecies("sansevieria")[0]?.id).toBe("bogenhanf");
  });

  it("leere Suche liefert alle alphabetisch", () => {
    const all = searchSpecies("");
    expect(all.length).toBe(SPECIES.length);
    expect(all[0]!.name_de.localeCompare(all[1]!.name_de, "de")).toBeLessThanOrEqual(0);
  });
});
