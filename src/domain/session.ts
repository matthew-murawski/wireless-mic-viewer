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
  /** Channel within the file, from 0: always 0 for one-mic files; the mic's place in a combined file. */
  fileChannel: number;
}

export interface Label {
  id: string;
  /** Track number of the channel the detector put it on (in this session's channel list). */
  track: number;
  onset: number;
  offset: number;
  /** The call type: the label text before any key=value details. */
  text: string;
  /** Details the detector wrote, such as call=0.934, conf=0.975, dish_margin_db=+11.0dB. */
  fields: Record<string, string>;
  /** For labels of a combined recording: the 1-based channel of the combined file (the ch=N detail). */
  combinedChannel?: number;
  fmin?: number;
  fmax?: number;
}

export interface LabelFile {
  file: string;
  prefix: string;
  tag: string;
  track: number;
}

/**
 * One run of the detector. `per-channel`: one `_chNN.txt` per track. `combined`: one Audacity file
 * for a combined recording, each label naming its channel as ch=N. `predictions`: the detector's
 * predictions.json for a combined recording, which carries the same calls with their scores.
 * `catalog`: a catalog session's focal and background labels, or one of the two.
 */
export interface LabelSet {
  /** Unique within a folder; the session's sets get the folder in front (folder|key). */
  key: string;
  /** The folder the set's files are in. */
  folder?: string;
  kind: "per-channel" | "combined" | "predictions" | "catalog";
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
  return withTracks.map((p, index) => ({ index, fileChannel: 0, ...p }));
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
    if (!sets.has(key)) sets.set(key, { key, kind: "per-channel", prefix, tag, files: [] });
    sets.get(key)!.files.push({ file, prefix, tag, track: Number(m.groups.track) });
  }
  const perChannel = [...sets.values()].sort((a, b) => b.files.length - a.files.length || a.key.localeCompare(b.key));
  // A combined recording's labels: its single label .txt first (it carries every detail, including
  // trill_contour_db), then predictions.json, which holds the same calls.
  const combined: LabelSet[] = [];
  for (const file of fileNames) {
    if (file.toLowerCase() === "predictions.json") combined.push({ key: file, kind: "predictions", prefix: "", tag: "predictions.json", files: [{ file, prefix: "", tag: "", track: 0 }] });
    else if (/\.txt$/i.test(file) && !LABEL_PATTERN.test(file) && !/readme|notes?\b|log\b/i.test(file)) {
      const prefix = file.replace(/\.txt$/i, "");
      combined.unshift({ key: file, kind: "combined", prefix, tag: prefix.replace(/^\d+_/, "").replace(/_labels$/i, ""), files: [{ file, prefix, tag: "", track: 0 }] });
    }
  }
  return [...combined, ...perChannel];
}

/**
 * Label sets, best first: sets whose prefix starts with the session name, then everything else.
 * Nothing is dropped: a label folder often mixes the detector's files with later runs named otherwise.
 */
export function rankLabelSets(sets: LabelSet[], session: string): LabelSet[] {
  const mine = sets.filter((s) => s.prefix.startsWith(session));
  return [...mine, ...sets.filter((s) => !mine.includes(s))];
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
    const { text: type, fields } = splitLabelText(parts.slice(2).join("\t"));
    const ch = Number(fields.ch);
    out.push({
      id: `${idPrefix}-${out.length}`,
      track,
      onset: Math.min(onset, offset),
      offset: Math.max(onset, offset),
      text: type,
      fields,
      combinedChannel: Number.isInteger(ch) && ch > 0 ? ch : undefined
    });
  }
  return out;
}

/** "trill call=0.934 conf=0.975 ch=7" → text "trill", fields {call, conf, ch}. */
export function splitLabelText(raw: string): { text: string; fields: Record<string, string> } {
  const words: string[] = [];
  const fields: Record<string, string> = {};
  for (const token of raw.trim().split(/\s+/).filter(Boolean)) {
    const m = /^([A-Za-z_][\w-]*)=(.*)$/.exec(token);
    if (m) fields[m[1]] = m[2];
    else if (!Object.keys(fields).length) words.push(token);
  }
  return { text: words.join(" "), fields };
}

interface Prediction {
  call_type?: string;
  channel?: number;
  start_time_s?: number;
  end_time_s?: number;
  [key: string]: unknown;
}

/** The detector's predictions.json: each detection with its channel, type and scores. */
export function parsePredictions(text: string): Label[] {
  const data = JSON.parse(text) as { files?: { detections?: Prediction[] }[] };
  const dets = (data.files ?? []).flatMap((f) => f.detections ?? []);
  const round = (v: unknown) => (typeof v === "number" ? (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3)) : String(v));
  return dets
    .filter((d) => typeof d.start_time_s === "number" && typeof d.end_time_s === "number")
    .map((d, i) => {
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(d)) {
        if (["call_type", "start_time_s", "end_time_s"].includes(k) || v === null || typeof v === "object") continue;
        fields[k === "channel" ? "ch" : k] = round(v);
      }
      if (typeof d.channel === "number") fields.ch = String(d.channel);
      return {
        id: `pred-${i}`,
        track: 0,
        onset: d.start_time_s!,
        offset: d.end_time_s!,
        text: d.call_type ?? "",
        fields,
        combinedChannel: typeof d.channel === "number" ? d.channel : undefined
      };
    });
}

/**
 * The mic in each channel of a combined recording, in order: mic names sorted as plain text
 * (LK-10A, LK-10B, LK-11A, LK-1A, … LK-9B), with the reference mic moved to the end.
 */
export function combinedOrder(mics: string[], reference: string | null): string[] {
  const sorted = [...mics].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (!reference) return sorted;
  const ref = sorted.find((m) => m.toUpperCase() === reference.toUpperCase());
  return ref ? [...sorted.filter((m) => m !== ref), ref] : sorted;
}

/** The folder of denoised copies that goes with a recording folder: S1_denoised beside S1_drift_corrected. */
export function denoisedFolderName(siblings: string[], folder: string): string | null {
  const head = (name: string) => (name.split(/[_ ]/)[0] ?? "").toLowerCase();
  if (/denoised/i.test(folder)) return null;
  return siblings.find((n) => n !== folder && /denoised/i.test(n) && head(n) === head(folder)) ?? null;
}
