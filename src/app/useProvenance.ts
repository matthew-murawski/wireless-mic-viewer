/**
 * Reads the provenance sheets (algorithms.csv, label_sets.csv). They live in `provenance` inside the
 * catalog folder unless another folder is chosen, which is remembered between launches.
 */
import { useCallback, useEffect, useState } from "react";

import { buildProvenance, type Provenance } from "../domain/provenance";
import { joinPath, type Source } from "../storage/source";

const FOLDER_KEY = "wmv.provenanceFolder";

export function defaultProvenanceFolder(source: Source | null, catalogFolder: string | null): string | null {
  if (catalogFolder) return joinPath(catalogFolder, "provenance");
  return source?.kind === "demo" ? "demo/provenance" : null;
}

export function useProvenance(source: Source | null, catalogFolder: string | null) {
  const [chosen, setChosen] = useState<string | null>(() => localStorage.getItem(FOLDER_KEY));
  const folder = chosen ?? defaultProvenanceFolder(source, catalogFolder);
  const [provenance, setProvenance] = useState<Provenance | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!source || !folder) return setProvenance(null);
    setLoading(true);
    setError(null);
    try {
      const [algorithms, labelSets] = await Promise.all([source.readText(joinPath(folder, "algorithms.csv")), source.readText(joinPath(folder, "label_sets.csv"))]);
      setProvenance(buildProvenance(folder, algorithms, labelSets));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [source, folder]);

  useEffect(() => void load(), [load]);

  const chooseFolder = useCallback(async () => {
    const next = await source?.pickFolder("Choose the provenance folder (the one with algorithms.csv and label_sets.csv)");
    if (!next) return;
    localStorage.setItem(FOLDER_KEY, next);
    setChosen(next);
  }, [source]);

  const useDefault = useCallback(() => {
    localStorage.removeItem(FOLDER_KEY);
    setChosen(null);
  }, []);

  return { provenance, folder, isDefault: chosen === null, loading, error, reload: load, chooseFolder, useDefault };
}
