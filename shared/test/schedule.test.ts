import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  computeTask,
  computeTasks,
  dateInZone,
  diffDays,
  isIsoDate,
  nextDateInMonths,
  timeInZone,
  todayInBerlin,
  waterIntervalAt,
  type IntervalOverrides,
  type ScheduleInput,
  type SpeciesIntervals,
} from "../src/index.ts";

const NO_OVERRIDES: IntervalOverrides = {
  waterSummerDays: null,
  waterWinterDays: null,
  fertilizeDays: null,
  repotMonths: null,
};

const MONSTERA: SpeciesIntervals = {
  water_summer_days: 7,
  water_winter_days: 14,
  fertilize_days: 14,
  fertilize_months: [3, 4, 5, 6, 7, 8, 9],
  repot_months: 24,
};

function input(partial: Partial<ScheduleInput>): ScheduleInput {
  return {
    species: MONSTERA,
    light: "hell",
    overrides: NO_OVERRIDES,
    last: {},
    snoozes: {},
    today: "2026-06-15",
    ...partial,
  };
}

describe("Datumsfunktionen", () => {
  it("addiert Tage über Monats- und Jahresgrenzen", () => {
    expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    expect(addDays("2027-01-03", -7)).toBe("2026-12-27");
  });

  it("kennt Schaltjahre", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });

  it("kappt Monatsenden beim Addieren von Monaten", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonths("2028-02-29", 12)).toBe("2029-02-28");
  });

  it("zählt Tagesdifferenzen unabhängig von der Zeitumstellung", () => {
    expect(diffDays("2026-03-28", "2026-03-30")).toBe(2); // Umstellung 29.03.
    expect(diffDays("2026-10-24", "2026-10-26")).toBe(2); // Umstellung 25.10.
    expect(diffDays("2026-12-31", "2027-01-01")).toBe(1);
  });

  it("prüft das Datumsformat", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("26-2-3")).toBe(false);
  });
});

describe("Zeitzone Europe/Berlin", () => {
  it("rechnet späte UTC-Zeiten dem nächsten Berliner Tag zu (Winterzeit, UTC+1)", () => {
    expect(todayInBerlin(new Date("2026-01-14T23:30:00Z"))).toBe("2026-01-15");
    expect(todayInBerlin(new Date("2026-01-14T22:59:00Z"))).toBe("2026-01-14");
  });

  it("berücksichtigt die Sommerzeit (UTC+2)", () => {
    expect(todayInBerlin(new Date("2026-07-14T22:30:00Z"))).toBe("2026-07-15");
    expect(todayInBerlin(new Date("2026-07-14T21:59:00Z"))).toBe("2026-07-14");
  });

  it("stimmt an den Tagen der Zeitumstellung", () => {
    // 29.03.2026, 01:00 UTC = 03:00 Sommerzeit
    expect(dateInZone(new Date("2026-03-29T01:00:00Z"))).toBe("2026-03-29");
    expect(timeInZone(new Date("2026-03-29T01:00:00Z"))).toBe("03:00");
    // 25.10.2026, 01:30 UTC = 02:30 Winterzeit
    expect(timeInZone(new Date("2026-10-25T01:30:00Z"))).toBe("02:30");
    expect(dateInZone(new Date("2026-10-25T22:30:00Z"))).toBe("2026-10-25");
  });

  it("Silvester: 23:30 UTC ist in Berlin schon Neujahr", () => {
    expect(todayInBerlin(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
  });
});

describe("Gießen", () => {
  it("Fälligkeit = letztes Gießen + Sommerintervall", () => {
    const t = computeTask(input({ last: { water: "2026-06-10" }, today: "2026-06-15" }), "water");
    expect(t.due).toBe("2026-06-17");
    expect(t.status).toBe("upcoming");
    expect(t.daysOverdue).toBe(-2);
    expect(t.interval).toBe(7);
  });

  it("ist heute fällig, wenn noch nie gegossen wurde", () => {
    const t = computeTask(input({ last: {} }), "water");
    expect(t.due).toBe("2026-06-15");
    expect(t.status).toBe("due");
  });

  it("markiert Überfälliges mit Anzahl Tagen", () => {
    const t = computeTask(input({ last: { water: "2026-06-01" }, today: "2026-06-15" }), "water");
    expect(t.due).toBe("2026-06-08");
    expect(t.status).toBe("overdue");
    expect(t.daysOverdue).toBe(7);
  });

  it("über den Jahreswechsel", () => {
    const t = computeTask(input({ last: { water: "2026-12-25" }, today: "2027-01-02" }), "water");
    expect(t.due).toBe("2027-01-08"); // Winter: 14 Tage
    expect(t.status).toBe("upcoming");
  });

  it("Saisonwechsel Sommer → Winter: Intervall vom Tag der letzten Erledigung", () => {
    // 28.09. ist noch Sommer (7 Tage), fällig am 05.10.
    const t1 = computeTask(input({ last: { water: "2026-09-28" }, today: "2026-10-01" }), "water");
    expect(t1.due).toBe("2026-10-05");
    // Am 05.10. gegossen gilt das Winterintervall
    const t2 = computeTask(input({ last: { water: "2026-10-05" }, today: "2026-10-05" }), "water");
    expect(t2.due).toBe("2026-10-19");
  });

  it("Saisonwechsel Winter → Sommer", () => {
    const t1 = computeTask(input({ last: { water: "2026-03-31" }, today: "2026-04-01" }), "water");
    expect(t1.due).toBe("2026-04-14"); // 31.03. ist Winter
    const t2 = computeTask(input({ last: { water: "2026-04-01" }, today: "2026-04-01" }), "water");
    expect(t2.due).toBe("2026-04-08");
  });

  it("verlängert das Intervall bei weniger Licht", () => {
    const base = { species: MONSTERA, overrides: NO_OVERRIDES };
    expect(waterIntervalAt({ ...base, light: "hell" }, "2026-07-01")).toBe(7);
    expect(waterIntervalAt({ ...base, light: "halbschattig" }, "2026-07-01")).toBe(8); // 8,4
    expect(waterIntervalAt({ ...base, light: "schattig" }, "2026-07-01")).toBe(10); // 9,8
    expect(waterIntervalAt({ ...base, light: "schattig" }, "2026-01-01")).toBe(20); // 19,6
  });

  it("Überschreibung gilt unverändert, ohne Lichtfaktor", () => {
    const overrides = { ...NO_OVERRIDES, waterSummerDays: 3 };
    const t = computeTask(
      input({ overrides, light: "schattig", last: { water: "2026-06-10" } }),
      "water",
    );
    expect(t.due).toBe("2026-06-13");
    // Winter nicht überschrieben: Wert der Art mit Lichtfaktor
    const w = computeTask(
      input({ overrides, light: "schattig", last: { water: "2026-11-01" }, today: "2026-11-02" }),
      "water",
    );
    expect(w.interval).toBe(20);
  });

  it("Sonstige ohne Art nutzt nur die eigenen Intervalle", () => {
    const t = computeTask(
      input({
        species: null,
        overrides: { waterSummerDays: 4, waterWinterDays: 9, fertilizeDays: null, repotMonths: null },
        last: { water: "2026-12-01" },
        today: "2026-12-05",
      }),
      "water",
    );
    expect(t.due).toBe("2026-12-10");
  });
});

describe("Verschieben (Erde noch feucht)", () => {
  it("verschiebt eine heute fällige Aufgabe", () => {
    const t = computeTask(
      input({ last: { water: "2026-06-08" }, snoozes: { water: "2026-06-17" } }),
      "water",
    );
    expect(t.due).toBe("2026-06-17");
    expect(t.status).toBe("upcoming");
    expect(t.snoozedUntil).toBe("2026-06-17");
  });

  it("ein abgelaufener Aufschub hat keine Wirkung, wenn der reguläre Termin später liegt", () => {
    const t = computeTask(
      input({ last: { water: "2026-06-14" }, snoozes: { water: "2026-06-10" } }),
      "water",
    );
    expect(t.due).toBe("2026-06-21");
  });
});

describe("Düngen", () => {
  it("innerhalb der Saison: letztes Düngen + Intervall", () => {
    const t = computeTask(input({ last: { fertilize: "2026-06-01" } }), "fertilize");
    expect(t.due).toBe("2026-06-15");
    expect(t.status).toBe("due");
  });

  it("Termin außerhalb der Saison rückt auf den Saisonbeginn im nächsten Jahr", () => {
    const t = computeTask(
      input({ last: { fertilize: "2026-09-25" }, today: "2026-10-01" }),
      "fertilize",
    );
    expect(t.due).toBe("2027-03-01");
    expect(t.status).toBe("upcoming");
  });

  it("noch nie gedüngt, außerhalb der Saison: erst zum Saisonbeginn", () => {
    const t = computeTask(input({ last: {}, today: "2026-12-05" }), "fertilize");
    expect(t.due).toBe("2027-03-01");
  });

  it("noch nie gedüngt, in der Saison: heute", () => {
    const t = computeTask(input({ last: {}, today: "2026-05-02" }), "fertilize");
    expect(t.due).toBe("2026-05-02");
  });

  it("überfällig über den Saisonwechsel hinaus bleibt überfällig", () => {
    // Fällig am 15.09., heute ist der 10.10.: weiterhin überfällig
    const t = computeTask(
      input({ last: { fertilize: "2026-09-01" }, today: "2026-10-10" }),
      "fertilize",
    );
    expect(t.due).toBe("2026-09-15");
    expect(t.status).toBe("overdue");
    expect(t.daysOverdue).toBe(25);
  });

  it("keine Düngung, wenn die Art kein Intervall hat", () => {
    const t = computeTask(
      input({ species: { ...MONSTERA, fertilize_days: null }, last: {} }),
      "fertilize",
    );
    expect(t.due).toBeNull();
    expect(t.status).toBeNull();
  });

  it("Saison über den Jahreswechsel (z. B. Oktober bis Februar)", () => {
    expect(nextDateInMonths("2026-07-10", [10, 11, 12, 1, 2])).toBe("2026-10-01");
    expect(nextDateInMonths("2026-12-10", [10, 11, 12, 1, 2])).toBe("2026-12-10");
    expect(nextDateInMonths("2027-03-10", [10, 11, 12, 1, 2])).toBe("2027-10-01");
    expect(nextDateInMonths("2026-03-10", [])).toBeNull();
  });
});

describe("Umtopfen", () => {
  it("letztes Umtopfen + Monate", () => {
    const t = computeTask(input({ last: { repot: "2024-06-20" }, today: "2026-06-15" }), "repot");
    expect(t.due).toBe("2026-06-20");
    expect(t.status).toBe("upcoming");
  });

  it("ohne bekanntes Datum nicht geplant", () => {
    const t = computeTask(input({ last: {} }), "repot");
    expect(t.due).toBeNull();
  });

  it("Überschreibung in Monaten", () => {
    const t = computeTask(
      input({
        overrides: { ...NO_OVERRIDES, repotMonths: 12 },
        last: { repot: "2025-01-31" },
        today: "2026-02-01",
      }),
      "repot",
    );
    expect(t.due).toBe("2026-01-31");
    expect(t.status).toBe("overdue");
    expect(t.daysOverdue).toBe(1);
  });
});

it("computeTasks liefert alle drei Aufgaben", () => {
  expect(computeTasks(input({})).map((t) => t.type)).toEqual(["water", "fertilize", "repot"]);
});
