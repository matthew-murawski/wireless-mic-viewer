/** Loads the recording catalog from its folder, which is remembered between launches. */
import { useCallback, useEffect, useState } from "react";

import { buildCatalog, type Catalog, type CatalogDay, type CatalogIndex, type CatalogSession } from "../domain/catalog";
import { joinPath, type Source } from "../storage/source";

const CATALOG_KEY = "wmv.catalogFolder";
/** Where the catalog lives on the recording PC; used until another folder is chosen. */
const DEFAULT_FOLDER = "D:/mic-catalog";

async function readJson<T>(source: Source, path: string): Promise<T | null> {
  const text = await source.readText(path);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    throw new Error(`${path} is not valid JSON: ${e instanceof Error ? e.message : e}`);
  }
}

export async function readCatalog(source: Source, folder: string): Promise<Catalog | null> {
  const index = await readJson<CatalogIndex>(source, joinPath(folder, "datasets.json"));
  if (!index) return null;
  const files = new Map<string, { days: CatalogDay[]; sessions: CatalogSession[] }>();
  await Promise.all(
    index.datasets.map(async (d) => {
      const file = await readJson<{ days: CatalogDay[]; sessions: CatalogSession[] }>(source, joinPath(folder, d.sessions));
      if (file) files.set(d.id, file);
    })
  );
  return buildCatalog(folder, index, files);
}

export function useCatalog(source: Source | null) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (folder: string, chosen: boolean) => {
      if (!source) return;
      setLoading(true);
      setError(null);
      try {
        const next = await readCatalog(source, folder);
        if (next) {
          setCatalog(next);
          if (chosen) localStorage.setItem(CATALOG_KEY, folder);
        } else if (chosen) setError(`No datasets.json in ${folder}`);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [source]
  );

  useEffect(() => {
    if (!source) return;
    const saved = localStorage.getItem(CATALOG_KEY);
    void load(saved ?? DEFAULT_FOLDER, !!saved);
  }, [source, load]);

  const chooseFolder = useCallback(async () => {
    const folder = await source?.pickFolder("Choose the recording catalog folder (the one with datasets.json)");
    if (folder) await load(folder, true);
  }, [source, load]);

  return { catalog, loading, error, setError, chooseFolder };
}
