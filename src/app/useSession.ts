/**
 * Opening a session: the WAV folder, its detector labels, and the mic map for its date.
 * Choices are remembered per WAV folder, so reopening a session restores its labels.
 */
import { useCallback, useEffect, useState } from "react";

import { audioPaths, formatDay, type Catalog, type CatalogSession } from "../domain/catalog";
import { parseMicMapCsv, type MicPlace } from "../domain/micmap";
import { combinedOrder, dateFromName, denoisedFolderName, findLabelSets, parseAudacityLabels, parseChannels, parsePredictions, rankLabelSets, sessionName, type Channel, type Label, type LabelSet } from "../domain/session";
import { baseName, createSource, joinPath, parentPath, type Source, type WavInfo } from "../storage/source";

export interface SessionChannel extends Channel {
  path: string;
  info: WavInfo | null;
  error?: string;
}

export interface MicMap {
  folder: string;
  room: string;
  date: string;
  places: Map<string, MicPlace>;
}

export interface Session {
  folder: string;
  name: string;
  date: string | null;
  channels: SessionChannel[];
  duration: number;
  sampleRate: number;
  /** A label folder the user chose; it is searched first. */
  labelFolder: string | null;
  /** Every folder the label sets come from. */
  labelFolders: string[];
  labelSets: LabelSet[];
  labelSetKey: string | null;
  labels: Label[];
  /** Labels whose channel could not be matched to a mic. */
  unmatchedLabels: number;
  /** The combined recording in the folder, if any (all mics in one multi-channel file). */
  combinedFile: string | null;
  /** The mic in each channel of the combined recording, in order. */
  combinedMics: string[];
  /** Set when the session was opened from the catalog. */
  catalog: { title: string; labels: Label[]; warnings: string[] } | null;
  /** Denoised copies from a folder beside the recording (S1_denoised), by track. For looking and listening. */
  denoised: Map<number, string> | null;
  /** Where notes and edited labels are saved: a folder beside the recording, or in the catalog. */
  reviewFolder: string | null;
}

/** S1_drift_corrected_review beside S1_drift_corrected; a "review" folder inside one at a drive's root. */
export function reviewFolderFor(folder: string): string {
  const parent = parentPath(folder);
  return parent ? joinPath(parent, `${baseName(folder)}_review`) : joinPath(folder, "review");
}

/** Catalog sessions are remembered by id in place of a folder. */
export const CATALOG_PREFIX = "catalog:";

export interface Remembered {
  folder: string;
  name: string;
  labelFolder?: string | null;
  labelSetKey?: string | null;
  combinedMics?: string[];
  opened: string;
}

const RECENT_KEY = "wmv.recent";
const MICMAP_KEY = "wmv.micMapFolder";

function loadRecent(): Remembered[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
  } catch {
    return [];
  }
}

function remember(s: Session) {
  const list = loadRecent().filter((r) => r.folder !== s.folder);
  list.unshift({ folder: s.folder, name: s.name, labelFolder: s.labelFolder, labelSetKey: s.labelSetKey, combinedMics: s.combinedMics, opened: new Date().toISOString() });
  localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 10)));
}

/** Reads a label set and puts each label on its channel's track. */
async function readLabels(source: Source, folder: string, set: LabelSet, s: Session): Promise<{ labels: Label[]; unmatched: number }> {
  let labels: Label[];
  if (set.kind === "per-channel") {
    const all = await Promise.all(
      set.files.map(async (f) => {
        const text = await source.readText(joinPath(folder, f.file));
        return text ? parseAudacityLabels(text, f.track, `${set.tag}-${f.track}`) : [];
      })
    );
    labels = all.flat();
  } else {
    const text = (await source.readText(joinPath(folder, set.files[0].file))) ?? "";
    labels = set.kind === "predictions" ? parsePredictions(text) : parseAudacityLabels(text, 0, "c");
  }
  // Labels of a combined recording name a channel of that file (ch=N, from 1): find that mic's track.
  // A label that names its source mic (mic=LK-2B) goes on that mic's track, whatever its ch says.
  const trackOfMic = new Map(s.channels.map((c) => [c.mic.toUpperCase(), c.track]));
  let unmatched = 0;
  const placed = labels.filter((l) => {
    const named = l.fields.mic?.trim();
    if (l.combinedChannel === undefined && !named) return set.kind === "per-channel";
    const mic = named || s.combinedMics[l.combinedChannel! - 1];
    const track = mic ? trackOfMic.get(mic.toUpperCase()) : undefined;
    if (track === undefined) {
      unmatched++;
      return false;
    }
    l.track = track;
    return true;
  });
  return { labels: placed.sort((a, b) => a.onset - b.onset), unmatched };
}

/** The denoised copy of each mic's file, where there is one of the same length (the same stretch of time). */
async function findDenoised(source: Source, folder: string, siblings: { name: string; isDir: boolean }[], channels: SessionChannel[]): Promise<Map<number, string> | null> {
  const name = denoisedFolderName(siblings.filter((e) => e.isDir).map((e) => e.name), baseName(folder));
  const parent = parentPath(folder);
  if (!name || !parent) return null;
  const dir = joinPath(parent, name);
  const files = new Set((await source.listDir(dir).catch(() => [])).map((e) => e.name));
  const found = new Map<number, string>();
  await Promise.all(
    channels.map(async (c) => {
      if (!c.info || c.info.channels !== 1 || !files.has(c.file)) return;
      const path = joinPath(dir, c.file);
      const info = await source.wavInfo(path).catch(() => null);
      if (info && info.sampleRate === c.info.sampleRate && Math.abs(info.duration - c.info.duration) < 0.05) found.set(c.track, path);
    })
  );
  return found.size ? found : null;
}

/** Finds the room whose map for `date` names the most of these mics. */
export async function findMicMap(source: Source, folder: string, date: string, mics: string[]): Promise<MicMap | null> {
  const rooms = (await source.listDir(folder)).filter((e) => e.isDir);
  let best: MicMap | null = null;
  let bestHits = 0;
  for (const room of rooms) {
    const text = await source.readText(joinPath(folder, room.name, date, "mic_map.csv"));
    if (!text) continue;
    const places = parseMicMapCsv(text);
    const hits = mics.filter((m) => places.has(m)).length;
    if (hits > bestHits) {
      best = { folder, room: room.name, date, places };
      bestHits = hits;
    }
  }
  return best;
}

export function useSession() {
  const [source, setSource] = useState<Source | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<Remembered[]>(loadRecent);
  const [micMapFolder, setMicMapFolder] = useState<string | null>(() => localStorage.getItem(MICMAP_KEY));
  const [micMapDate, setMicMapDate] = useState<string | null>(null);
  const [micMap, setMicMap] = useState<MicMap | null>(null);
  const [micMapNote, setMicMapNote] = useState<string | null>(null);

  useEffect(() => {
    createSource().then(setSource).catch((e) => setError(String(e)));
  }, []);

  /** Gathers the label sets of all these folders, and reads the one named `key` (else the first). */
  const loadLabelSets = useCallback(
    async (s: Session, folders: string[], key: string | null): Promise<Session> => {
      if (!source) return s;
      const sets: LabelSet[] = [];
      for (const folder of folders) {
        const names = (await source.listDir(folder).catch(() => [])).filter((e) => !e.isDir).map((e) => e.name);
        for (const set of rankLabelSets(findLabelSets(names), s.name)) sets.push({ ...set, key: `${folder}|${set.key}`, folder });
      }
      const set = sets.find((x) => x.key === key) ?? sets.find((x) => key && x.key.endsWith(`|${key}`)) ?? sets[0];
      const used = [...new Set(sets.map((x) => x.folder!))];
      if (!set) return { ...s, labelFolders: used, labelSets: [], labelSetKey: null, labels: [], unmatchedLabels: 0 };
      const { labels, unmatched } = await readLabels(source, set.folder!, set, s);
      return { ...s, labelFolders: used, labelSets: sets, labelSetKey: set.key, labels, unmatchedLabels: unmatched };
    },
    [source]
  );

  const openFolder = useCallback(
    async (folder: string) => {
      if (!source) return;
      setError(null);
      setBusy("Reading the recordings…");
      try {
        const entries = await source.listDir(folder);
        const names = entries.filter((e) => !e.isDir).map((e) => e.name);
        const found = await Promise.all(
          parseChannels(names).map(async (c) => {
            const path = joinPath(folder, c.file);
            try {
              return { ...c, path, info: await source.wavInfo(path) } as SessionChannel;
            } catch (e) {
              return { ...c, path, info: null, error: String(e) } as SessionChannel;
            }
          })
        );
        // A multi-channel file holds every mic (a combined recording). Show the one-mic files when the
        // folder has them, which is much faster; otherwise show each channel of the combined file.
        const combined = found.find((c) => (c.info?.channels ?? 1) > 1) ?? null;
        let singles = found.filter((c) => c !== combined && (c.info?.channels ?? 1) === 1);
        const saved = loadRecent().find((r) => r.folder === folder);
        let combinedMics: string[] = [];
        if (combined) {
          const n = combined.info!.channels;
          const defaultMics = singles.length === n ? combinedOrder(singles.map((c) => c.mic), "LK-11B") : Array.from({ length: n }, (_, i) => `Ch ${i + 1}`);
          combinedMics = saved?.combinedMics?.length === n ? saved.combinedMics : defaultMics;
          if (!singles.length) {
            singles = combinedMics.map((mic, i) => ({ index: i, track: i + 1, mic, file: combined.file, fileChannel: i, path: combined.path, info: combined.info }));
          }
        }
        const channels = singles.map((c, index) => ({ ...c, index }));
        if (!channels.length) throw new Error(`No .wav files in ${folder}`);
        const name = combined ? combined.file.replace(/\.wav$/i, "").replace(/_combined(_audio)?$/i, "") : sessionName(names, folder);
        let s: Session = {
          folder,
          name,
          date: dateFromName(name) ?? dateFromName(folder),
          channels,
          duration: Math.max(0, ...channels.map((c) => c.info?.duration ?? 0)),
          sampleRate: channels.find((c) => c.info)?.info?.sampleRate ?? 48000,
          labelFolder: saved?.labelFolder ?? null,
          labelFolders: [],
          labelSets: [],
          labelSetKey: null,
          labels: [],
          unmatchedLabels: 0,
          combinedFile: combined?.file ?? null,
          combinedMics,
          catalog: null,
          denoised: null,
          reviewFolder: reviewFolderFor(folder)
        };
        setBusy("Reading labels…");
        // Labels: a folder chosen earlier, the recording folder, "labels" folders inside it, and
        // "labels" folders beside it for the same recording (S1_new_labels next to S1_drift_corrected).
        const tries = [saved?.labelFolder, folder, ...entries.filter((e) => e.isDir && /label/i.test(e.name)).map((e) => joinPath(folder, e.name))];
        const parent = parentPath(folder);
        if (parent) {
          const head = (baseName(folder).split(/[_ ]/)[0] ?? "").toLowerCase();
          const siblings = await source.listDir(parent).catch(() => []);
          for (const e of siblings) if (e.isDir && /label/i.test(e.name) && head && e.name.toLowerCase().startsWith(head) && joinPath(parent, e.name) !== folder) tries.push(joinPath(parent, e.name));
          s.denoised = await findDenoised(source, folder, siblings, channels);
        }
        s = await loadLabelSets(s, [...new Set(tries.filter(Boolean) as string[])], saved?.labelSetKey ?? null);
        setSession(s);
        setMicMapDate(s.date);
        remember(s);
        setRecent(loadRecent());
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(null);
      }
    },
    [source, loadLabelSets]
  );

  /** Opens a session of the catalog: the first copy of its audio that can be read, and its labels. */
  const openCatalogSession = useCallback(
    async (catalog: Catalog, c: CatalogSession) => {
      const dataset = catalog.datasets.find((d) => d.id === c.dataset);
      if (!source || !dataset) return;
      setError(null);
      setBusy(`Opening S${c.session}…`);
      try {
        const paths = audioPaths(dataset, c);
        let path: string | null = null;
        let info: WavInfo | null = null;
        for (const p of paths) {
          info = await source.wavInfo(p).catch(() => null);
          if (info) {
            path = p;
            break;
          }
        }
        if (!path || !info) throw new Error(`Can't read the audio for S${c.session}. Looked in: ${paths.join(", ")}`);
        const names = catalog.channel_maps[c.channel_map] ?? [];
        const channels: SessionChannel[] = Array.from({ length: info.channels }, (_, i) => ({ track: i + 1, mic: names[i] ?? `Channel ${i + 1}`, file: c.audio_file, fileChannel: i, path: path!, info }))
          .filter((ch) => ch.mic !== "sync") // a timing pulse, not sound
          .map((ch, index) => ({ ...ch, index }));
        setBusy("Reading labels…");
        const missing: string[] = [];
        const labels = (
          await Promise.all(
            c.labels.map(async (l, i) => {
              const text = await source.readText(joinPath(catalog.folder, l.file));
              if (text === null) missing.push(`Missing label file: ${l.file}`);
              return parseAudacityLabels(text ?? "", l.channel, `${l.layer}${i}`).map((x) => ({ ...x, fields: { ...x.fields, layer: l.layer, ...(l.animal ? { animal: l.animal } : {}) } }));
            })
          )
        )
          .flat()
          .sort((a, b) => a.onset - b.onset);
        const layers = [...new Set(c.labels.map((l) => l.layer))];
        const labelSets: LabelSet[] = [
          ...(layers.length > 1 ? [{ key: "all", tag: "Focal and background" }] : []),
          ...layers.map((l) => ({ key: l, tag: l === "focal" ? "Focal" : "Background" }))
        ].map((x) => ({ ...x, kind: "catalog" as const, prefix: "", files: [] }));
        const s: Session = {
          folder: CATALOG_PREFIX + c.id,
          name: `${c.animals.length > 1 ? dataset.label : c.animals[0]} S${c.session}`,
          date: c.date,
          channels,
          duration: info.duration,
          sampleRate: info.sampleRate,
          labelFolder: null,
          labelFolders: [],
          labelSets,
          labelSetKey: labelSets[0]?.key ?? null,
          labels,
          unmatchedLabels: 0,
          combinedFile: null,
          combinedMics: [],
          catalog: { title: formatDay(c.date), labels, warnings: [...new Set([...c.labels.flatMap((l) => l.warning ?? []), ...missing])] },
          denoised: null,
          reviewFolder: joinPath(catalog.folder, "reviews", c.id)
        };
        setSession(s);
        setMicMapDate(null);
        remember(s);
        setRecent(loadRecent());
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(null);
      }
    },
    [source]
  );

  const pickAndOpen = useCallback(async () => {
    if (!source) return;
    const folder = await source.pickFolder("Choose the folder with the session's .wav files");
    if (folder) await openFolder(folder);
  }, [source, openFolder]);

  const chooseLabelFolder = useCallback(async () => {
    if (!source || !session) return;
    const folder = await source.pickFolder("Choose the folder with the detector's label .txt files");
    if (!folder) return;
    setBusy("Reading labels…");
    try {
      const next = await loadLabelSets({ ...session, labelFolder: folder }, [folder, ...session.labelFolders.filter((f) => f !== folder)], null);
      if (!next.labelSets.some((x) => x.folder === folder)) setError(`No label files in ${folder}`);
      setSession(next);
      remember(next);
    } finally {
      setBusy(null);
    }
  }, [source, session, loadLabelSets]);

  const chooseLabelSet = useCallback(
    async (key: string) => {
      if (session?.catalog) {
        const all = session.catalog.labels;
        setSession({ ...session, labelSetKey: key, labels: key === "all" ? all : all.filter((l) => l.fields.layer === key) });
        return;
      }
      if (!session?.labelFolders.length) return;
      const next = await loadLabelSets(session, session.labelFolders, key);
      setSession(next);
      remember(next);
    },
    [session, loadLabelSets]
  );

  /** Changes which mic is in each channel of the combined recording, and re-places its labels. */
  const setCombinedMics = useCallback(
    async (mics: string[]) => {
      if (!session) return;
      const fromCombined = !!session.combinedFile && session.channels.every((c) => c.file === session.combinedFile);
      const channels = fromCombined ? session.channels.map((c) => ({ ...c, mic: mics[c.fileChannel] ?? c.mic })) : session.channels;
      let next: Session = { ...session, channels, combinedMics: mics };
      if (session.labelFolders.length) next = await loadLabelSets(next, session.labelFolders, session.labelSetKey);
      setSession(next);
      remember(next);
    },
    [session, loadLabelSets]
  );

  // The mic map for the session's date, whenever the folder, date or session changes.
  useEffect(() => {
    let cancelled = false;
    setMicMap(null);
    if (!source || !session || session.catalog) return;
    if (!micMapFolder) {
      setMicMapNote("Choose the mic map's data folder to sort mics by distance.");
      return;
    }
    if (!micMapDate) {
      setMicMapNote("No date in the session name; pick the mic map date in Settings.");
      return;
    }
    findMicMap(source, micMapFolder, micMapDate, session.channels.map((c) => c.mic))
      .then((m) => {
        if (cancelled) return;
        setMicMap(m);
        setMicMapNote(m ? null : `No mic map for ${micMapDate} in ${micMapFolder}.`);
      })
      .catch((e) => !cancelled && setMicMapNote(String(e)));
    return () => {
      cancelled = true;
    };
  }, [source, session, micMapFolder, micMapDate]);

  const chooseMicMapFolder = useCallback(async () => {
    if (!source) return;
    const folder = await source.pickFolder("Choose the mic map's data folder (the one with master_mic_map.csv)");
    if (!folder) return;
    localStorage.setItem(MICMAP_KEY, folder);
    setMicMapFolder(folder);
  }, [source]);

  return {
    source,
    session,
    busy,
    error,
    setError,
    recent,
    openFolder,
    openCatalogSession,
    pickAndOpen,
    closeSession: () => setSession(null),
    chooseLabelFolder,
    chooseLabelSet,
    setCombinedMics,
    micMap,
    micMapNote,
    micMapFolder,
    micMapDate,
    setMicMapDate,
    chooseMicMapFolder
  };
}
