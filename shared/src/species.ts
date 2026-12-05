import speciesData from "../data/species.json" with { type: "json" };
import type { Species } from "./types.ts";

export const SPECIES: Species[] = (speciesData as { species: Species[] }).species;

const byId = new Map(SPECIES.map((s) => [s.id, s]));

export function getSpecies(id: string | null | undefined): Species | null {
  if (!id) return null;
  return byId.get(id) ?? null;
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

/** Suche nach deutschem oder botanischem Namen; Treffer am Wortanfang zuerst. */
export function searchSpecies(query: string, list: Species[] = SPECIES): Species[] {
  const q = normalize(query.trim());
  if (!q) return [...list].sort((a, b) => a.name_de.localeCompare(b.name_de, "de"));
  const scored: { s: Species; score: number }[] = [];
  for (const s of list) {
    const de = normalize(s.name_de);
    const bot = normalize(s.name_bot);
    let score = -1;
    if (de.startsWith(q)) score = 0;
    else if (de.split(/[\s(-]+/).some((w) => w.startsWith(q))) score = 1;
    else if (bot.startsWith(q)) score = 2;
    else if (de.includes(q) || bot.includes(q)) score = 3;
    if (score >= 0) scored.push({ s, score });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.s.name_de.localeCompare(b.s.name_de, "de"))
    .map((x) => x.s);
}
