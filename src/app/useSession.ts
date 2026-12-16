/**
 * Opening a session: the WAV folder, its detector labels, and the mic map for its date.
 * Choices are remembered per WAV folder, so reopening a session restores its labels.
 */
import { useCallback, useEffect, useState } from "react";

import { parseMicMapCsv, type MicPlace } from "../domain/micmap";
import { dateFromName, findLabelSets, parseAudacityLabels, parseChannels, rankLabelSets, sessionName, type Channel, type Label, type LabelSet } from "../domain/session";
import { baseName, createSource, joinPath, type Source, type WavInfo } from "../storage/source";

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
  labelFolder: string | null;
  labelSets: LabelSet[];
  labelSetKey: string | null;
  labels: Label[];
}

interface Remembered {
  folder: string;
  name: string;
  labelFolder?: string | null;
  labelSetKey?: string | null;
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
  list.unshift({ folder: s.folder, name: s.name, labelFolder: s.labelFolder, labelSetKey: s.labelSetKey, opened: new Date().toISOString() });
  localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 10)));
}

async function readLabels(source: Source, folder: string, set: LabelSet): Promise<Label[]> {
  const all = await Promise.all(
    set.files.map(async (f) => {
      const text = await source.readText(joinPath(folder, f.file));
      return text ? parseAudacityLabels(text, f.track, `${set.tag}-${f.track}`) : [];
    })
  );
  return all.flat().sort((a, b) => a.onset - b.onset);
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

  const loadLabelSet = useCallback(
    async (s: Session, folder: string, key: string | null): Promise<Session> => {
      if (!source) return s;
      const names = (await source.listDir(folder)).filter((e) => !e.isDir).map((e) => e.name);
      const sets = rankLabelSets(findLabelSets(names), s.name);
      const set = sets.find((x) => x.key === key) ?? sets[0];
      if (!set) return { ...s, labelFolder: folder, labelSets: [], labelSetKey: null, labels: [] };
      const labels = await readLabels(source, folder, set);
      return { ...s, labelFolder: folder, labelSets: sets, labelSetKey: set.key, labels };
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
        const channels = parseChannels(names);
        if (!channels.length) throw new Error(`No .wav files in ${folder}`);
        const withInfo: SessionChannel[] = await Promise.all(
          channels.map(async (c) => {
            const path = joinPath(folder, c.file);
            try {
              return { ...c, path, info: await source.wavInfo(path) };
            } catch (e) {
              return { ...c, path, info: null, error: String(e) };
            }
          })
        );
        const name = sessionName(names, folder);
        let s: Session = {
          folder,
          name,
          date: dateFromName(name) ?? dateFromName(baseName(folder)),
          channels: withInfo,
          duration: Math.max(0, ...withInfo.map((c) => c.info?.duration ?? 0)),
          sampleRate: withInfo.find((c) => c.info)?.info?.sampleRate ?? 48000,
          labelFolder: null,
          labelSets: [],
          labelSetKey: null,
          labels: []
        };
        setBusy("Reading labels…");
        const saved = loadRecent().find((r) => r.folder === folder);
        // Labels: the folder used last time, else the recording folder, else a "labels" folder inside it.
        const tries = [saved?.labelFolder, folder, ...entries.filter((e) => e.isDir && /label/i.test(e.name)).map((e) => joinPath(folder, e.name))].filter(Boolean) as string[];
        for (const t of tries) {
          const next = await loadLabelSet(s, t, saved?.labelSetKey ?? null);
          if (next.labelSets.length) {
            s = next;
            break;
          }
        }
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
    [source, loadLabelSet]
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
      const next = await loadLabelSet(session, folder, null);
      if (!next.labelSets.length) setError(`No label files (…_chNN.txt) in ${folder}`);
      setSession(next);
      remember(next);
    } finally {
      setBusy(null);
    }
  }, [source, session, loadLabelSet]);

  const chooseLabelSet = useCallback(
    async (key: string) => {
      if (!session?.labelFolder) return;
      const next = await loadLabelSet(session, session.labelFolder, key);
      setSession(next);
      remember(next);
    },
    [session, loadLabelSet]
  );

  // The mic map for the session's date, whenever the folder, date or session changes.
  useEffect(() => {
    let cancelled = false;
    setMicMap(null);
    if (!source || !session) return;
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
    pickAndOpen,
    closeSession: () => setSession(null),
    chooseLabelFolder,
    chooseLabelSet,
    micMap,
    micMapNote,
    micMapFolder,
    micMapDate,
    setMicMapDate,
    chooseMicMapFolder
  };
}
