/**
 * What a recording session is made of: one WAV per wireless mic, and optionally one Audacity label
 * file per channel from the detector.
 *
 * WAV names look like `HomeCage_2026.07.13_S6_01-LK-8A.wav`: a prefix, the track number, the mic.
 * Label names look like `HomeCage_2026.07.13_S6_wireless_labels_eisafpot_ch18.txt`, where `ch18`
 * is the track number and `eisafpot` tells label sets apart. The track number is read from the
 * name, never from sorted order, except in old folders where every track is numbered `01`.
 */

export interface Channel {
  /** Position in the session's own order (by track number), from 0. */
  index: number;
  track: number;
  /** Mic label such as LK-8A, or the file name without .wav when none is found. */
  mic: string;
  file: string;
}

export interface Label {
  id: string;
  /** Track number of the channel the detector put it on. */
  track: number;
  onset: number;
  offset: number;
  text: string;
  fmin?: number;
  fmax?: number;
}

export interface LabelFile {
  file: string;
  prefix: string;
  tag: string;
  track: number;
}

export interface LabelSet {
  /** prefix|tag, unique within a folder. */
  key: string;
  prefix: string;
  tag: string;
  files: LabelFile[];
}

const WAV_PATTERN = /^(?<prefix>.*?)_(?<track>\d+)-(?<mic>[A-Za-z]+-?\d+[A-Za-z]?)\.wav$/i;
const MIC_ANYWHERE = /(LK-\d+[AB])/i;
const LABEL_PATTERN = /^(?<prefix>.+)_(?<tag>[A-Za-z0-9]+)_ch(?<track>\d+)\.txt$/i;

export function parseChannels(fileNames: string[]): Channel[] {
  const wavs = fileNames.filter((n) => n.toLowerCase().endsWith(".wav")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const parsed = wavs.map((file) => {
    const m = WAV_PATTERN.exec(file);
    if (m?.groups) return { file, track: Number(m.groups.track), mic: m.groups.mic.toUpperCase() };
    const loose = MIC_ANYWHERE.exec(file);
    return { file, track: NaN, mic: loose ? loose[1].toUpperCase() : file.replace(/\.wav$/i, "") };
  });
  const tracks = parsed.map((p) => p.track);
  const unique = tracks.every((t) => Number.isFinite(t)) && new Set(tracks).size === tracks.length;
  const withTracks = parsed.map((p, i) => ({ ...p, track: unique ? p.track : i + 1 }));
  withTracks.sort((a, b) => a.track - b.track);
  return withTracks.map((p, index) => ({ index, ...p }));
}

/** The session's name, taken from the WAV names (folder names can disagree with them). */
export function sessionName(fileNames: string[], folder: string): string {
  for (const n of fileNames) {
    const m = WAV_PATTERN.exec(n);
    if (m?.groups) return m.groups.prefix;
  }
  return folder.split(/[\\/]/).filter(Boolean).pop() ?? "Session";
}

/** ISO date found in a name such as HomeCage_2026.07.13_S6, or null. */
export function dateFromName(name: string): string | null {
  const m = /(20\d{2})[._-](\d{2})[._-](\d{2})/.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function findLabelSets(fileNames: string[]): LabelSet[] {
  const sets = new Map<string, LabelSet>();
  for (const file of fileNames) {
    const m = LABEL_PATTERN.exec(file);
    if (!m?.groups) continue;
    const { prefix, tag } = m.groups;
    const key = `${prefix}|${tag}`;
    if (!sets.has(key)) sets.set(key, { key, prefix, tag, files: [] });
    sets.get(key)!.files.push({ file, prefix, tag, track: Number(m.groups.track) });
  }
  return [...sets.values()].sort((a, b) => b.files.length - a.files.length || a.key.localeCompare(b.key));
}

/**
 * The label sets that belong to this session, best first: sets whose prefix starts with the
 * session name, then everything else (a folder of labels for one session often has a different prefix).
 */
export function rankLabelSets(sets: LabelSet[], session: string): LabelSet[] {
  const mine = sets.filter((s) => s.prefix.startsWith(session));
  return mine.length ? mine : sets;
}

/**
 * Parses an Audacity label track export: `onset<TAB>offset<TAB>text` per line, optionally followed
 * by a `\<TAB>fmin<TAB>fmax` line for a spectral selection.
 */
export function parseAudacityLabels(text: string, track: number, idPrefix = `t${track}`): Label[] {
  const out: Label[] = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const parts = raw.split("\t");
    if (parts[0].trim() === "\\") {
      const last = out[out.length - 1];
      const fmin = Number(parts[1]);
      const fmax = Number(parts[2]);
      if (last && Number.isFinite(fmin) && Number.isFinite(fmax)) {
        last.fmin = fmin;
        last.fmax = fmax;
      }
      continue;
    }
    const onset = Number(parts[0]);
    const offset = parts.length > 1 ? Number(parts[1]) : onset;
    if (!Number.isFinite(onset) || !Number.isFinite(offset)) continue;
    out.push({ id: `${idPrefix}-${out.length}`, track, onset: Math.min(onset, offset), offset: Math.max(onset, offset), text: (parts.slice(2).join("\t") || "").trim() });
  }
  return out;
}
