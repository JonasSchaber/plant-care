import { useEffect, useState } from "react";
import type { Species } from "@plant-care/shared";
import { api } from "./api.ts";

let cache: Species[] | null = null;
let pending: Promise<Species[]> | null = null;

/** Pflanzenliste vom Server, einmal pro Sitzung geladen. */
export function useSpecies(): Species[] | null {
  const [list, setList] = useState<Species[] | null>(cache);
  useEffect(() => {
    if (cache) return;
    pending ??= api.species().then((s) => (cache = s));
    pending.then(setList).catch(() => (pending = null));
  }, []);
  return list;
}
