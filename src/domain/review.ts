/**
 * A session's review: the notes people leave on it and the label tracks they edit by hand.
 *
 * The detector's labels are never changed. Editing a label set starts an edited copy of it, and every
 * change to that copy is written to its history (who, when, what it was before and after), so an
 * edited track can always be traced back to the automatic labels it started from.
 *
 * Everything here is a plain function from one review to the next, so undo and redo are a stack of
 * reviews, and a change that is undone leaves no trace in the history.
 */
import type { Label } from "./session";

export const REVIEW_FORMAT = 1;

/** The part of a label that edits change. */
export interface LabelShape {
  track: number;
  onset: number;
  offset: number;
  text: string;
}

/** Where a note sits: in a spot on a mic's track, on one label, or on the whole session. */
export type NoteTarget =
  | { kind: "spot"; track: number; time: number; /** Height on the track, 0 at the top, 1 at the bottom. */ y: number }
  | { kind: "label"; labelId: string; /** Which labels the note is about: automatic or an edited track's key. */ labels: string; label: LabelShape }
  | { kind: "session" };

export interface Note {
  id: string;
  target: NoteTarget;
  text: string;
  author: string;
  created: string;
  updated: string;
}

/** A label of an edited track, and the automatic label it came from (none for one drawn by hand). */
export interface EditedLabel extends LabelShape {
  id: string;
  fields: Record<string, string>;
  from: ({ id: string } & LabelShape) | null;
}

export type ChangeAction = "start" | "add" | "delete" | "retime" | "retype";

export interface Change {
  at: string;
  author: string;
  action: ChangeAction;
  /** The label changed; none for "start". */
  labelId?: string;
  before?: LabelShape;
  after?: LabelShape;
  /** For "start": how many automatic labels the edited track began with. */
  count?: number;
}

export interface EditedTrack {
  /** The automatic label set it started from (the set's key, without its folder). */
  base: string;
  /** A name for people: the set's tag or file name. */
  baseName: string;
  created: string;
  author: string;
  labels: EditedLabel[];
  history: Change[];
  /** The next number for a label drawn by hand. */
  nextId: number;
}

export interface Review {
  format: number;
  session: string;
  notes: Note[];
  /** Edited tracks by the key of the automatic set they started from. */
  tracks: Record<string, EditedTrack>;
  nextNote: number;
}

export function emptyReview(session: string): Review {
  return { format: REVIEW_FORMAT, session, notes: [], tracks: {}, nextNote: 1 };
}

/** Who and when, for every change. */
export interface Stamp {
  author: string;
  at: string;
}

const shape = (l: LabelShape): LabelShape => ({ track: l.track, onset: l.onset, offset: l.offset, text: l.text });
const sortLabels = (ls: EditedLabel[]) => [...ls].sort((a, b) => a.onset - b.onset || a.track - b.track);

/** The key an edited track is filed under: the set's key without the folder in front, so it survives moving the data. */
export function trackKey(labelSetKey: string, folder?: string): string {
  return folder && labelSetKey.startsWith(folder + "|") ? labelSetKey.slice(folder.length + 1) : labelSetKey;
}

/** Starts an edited copy of an automatic label set. Does nothing if one exists. */
export function startTrack(r: Review, key: string, baseName: string, auto: Label[], s: Stamp): Review {
  if (r.tracks[key]) return r;
  const labels: EditedLabel[] = auto.map((l) => ({ ...shape(l), id: l.id, fields: { ...l.fields }, from: { id: l.id, ...shape(l) } }));
  const track: EditedTrack = { base: key, baseName, created: s.at, author: s.author, labels: sortLabels(labels), history: [{ at: s.at, author: s.author, action: "start", count: labels.length }], nextId: 1 };
  return { ...r, tracks: { ...r.tracks, [key]: track } };
}

function withTrack(r: Review, key: string, f: (t: EditedTrack) => EditedTrack | null): Review {
  const t = r.tracks[key];
  if (!t) return r;
  const next = f(t);
  return next ? { ...r, tracks: { ...r.tracks, [key]: next } } : r;
}

/** Adds a label drawn by hand. Returns the review and the new label's id. */
export function addLabel(r: Review, key: string, l: LabelShape, s: Stamp): { review: Review; id: string | null } {
  const t = r.tracks[key];
  if (!t) return { review: r, id: null };
  const id = `m${t.nextId}`;
  const label: EditedLabel = { ...shape(l), onset: Math.min(l.onset, l.offset), offset: Math.max(l.onset, l.offset), id, fields: {}, from: null };
  const review = withTrack(r, key, (t) => ({
    ...t,
    nextId: t.nextId + 1,
    labels: sortLabels([...t.labels, label]),
    history: [...t.history, { at: s.at, author: s.author, action: "add", labelId: id, after: shape(label) }]
  }));
  return { review, id };
}

export function deleteLabel(r: Review, key: string, id: string, s: Stamp): Review {
  return withTrack(r, key, (t) => {
    const l = t.labels.find((x) => x.id === id);
    if (!l) return null;
    return { ...t, labels: t.labels.filter((x) => x !== l), history: [...t.history, { at: s.at, author: s.author, action: "delete", labelId: id, before: shape(l) }] };
  });
}

/** Changes a label's times or type. A change that leaves it as it was is not recorded. */
export function updateLabel(r: Review, key: string, id: string, patch: Partial<Pick<LabelShape, "onset" | "offset" | "text">>, s: Stamp): Review {
  return withTrack(r, key, (t) => {
    const l = t.labels.find((x) => x.id === id);
    if (!l) return null;
    const onset = patch.onset ?? l.onset;
    const offset = patch.offset ?? l.offset;
    const next: EditedLabel = { ...l, onset: Math.min(onset, offset), offset: Math.max(onset, offset), text: patch.text ?? l.text };
    const retimed = Math.abs(next.onset - l.onset) > 1e-6 || Math.abs(next.offset - l.offset) > 1e-6;
    const retyped = next.text !== l.text;
    if (!retimed && !retyped) return null;
    const history = [...t.history];
    if (retimed) history.push({ at: s.at, author: s.author, action: "retime", labelId: id, before: shape(l), after: shape({ ...l, onset: next.onset, offset: next.offset }) });
    if (retyped) history.push({ at: s.at, author: s.author, action: "retype", labelId: id, before: shape({ ...l, onset: next.onset, offset: next.offset }), after: shape(next) });
    return { ...t, labels: sortLabels(t.labels.map((x) => (x === l ? next : x))), history };
  });
}

/** Removes an edited track, back to the automatic labels alone. */
export function discardTrack(r: Review, key: string): Review {
  if (!r.tracks[key]) return r;
  const tracks = { ...r.tracks };
  delete tracks[key];
  return { ...r, tracks };
}

export function addNote(r: Review, target: NoteTarget, text: string, s: Stamp): { review: Review; id: string } {
  const id = `n${r.nextNote}`;
  const note: Note = { id, target, text, author: s.author, created: s.at, updated: s.at };
  return { review: { ...r, nextNote: r.nextNote + 1, notes: [...r.notes, note] }, id };
}

export function updateNote(r: Review, id: string, patch: { text?: string; target?: NoteTarget }, s: Stamp): Review {
  const n = r.notes.find((x) => x.id === id);
  if (!n || ((patch.text === undefined || patch.text === n.text) && !patch.target)) return r;
  return { ...r, notes: r.notes.map((x) => (x === n ? { ...x, ...patch, updated: s.at } : x)) };
}

export function deleteNote(r: Review, id: string): Review {
  return r.notes.some((x) => x.id === id) ? { ...r, notes: r.notes.filter((x) => x.id !== id) } : r;
}

/** The edited labels as viewer labels. */
export function editedLabels(t: EditedTrack): Label[] {
  return t.labels.map((l) => ({ id: l.id, track: l.track, onset: l.onset, offset: l.offset, text: l.text, fields: l.fields }));
}

/** One label's own history, oldest first. */
export function labelHistory(t: EditedTrack, id: string): Change[] {
  return t.history.filter((c) => c.labelId === id);
}

/** How an edited label differs from the automatic one it came from, in a few words. */
export function labelProvenance(l: EditedLabel): string {
  if (!l.from) return "Drawn by hand";
  const parts: string[] = [];
  if (l.from.text !== l.text) parts.push(`type was ${l.from.text || "untyped"}`);
  const d0 = Math.round((l.onset - l.from.onset) * 1000);
  const d1 = Math.round((l.offset - l.from.offset) * 1000);
  if (d0) parts.push(`onset ${d0 > 0 ? "+" : ""}${d0} ms`);
  if (d1) parts.push(`offset ${d1 > 0 ? "+" : ""}${d1} ms`);
  return parts.length ? `Automatic label, ${parts.join(", ")}` : "Automatic label, unchanged";
}

/** Counts of what an edited track changed, against the labels it started from. */
export function summarize(t: EditedTrack): { added: number; deleted: number; retimed: number; retyped: number } {
  const kept = new Set(t.labels.map((l) => l.from?.id).filter(Boolean));
  const start = t.history.find((c) => c.action === "start")?.count ?? 0;
  let retimed = 0;
  let retyped = 0;
  for (const l of t.labels) {
    if (!l.from) continue;
    if (l.from.text !== l.text) retyped++;
    if (Math.abs(l.from.onset - l.onset) > 1e-6 || Math.abs(l.from.offset - l.offset) > 1e-6) retimed++;
  }
  return { added: t.labels.filter((l) => !l.from).length, deleted: start - kept.size, retimed, retyped };
}

/**
 * The edited track as one Audacity label file for all mics: each label names its mic (mic=LK-2B),
 * which the viewer and call-detector's tools already read, and whether it was drawn by hand.
 */
export function toAudacity(t: EditedTrack, micOfTrack: (track: number) => string | undefined): string {
  const rows = t.labels.map((l) => {
    const fields: Record<string, string> = { ...l.fields };
    delete fields.ch;
    const mic = micOfTrack(l.track);
    if (mic) fields.mic = mic;
    fields.edit = !l.from ? "added" : l.from.text !== l.text || l.from.onset !== l.onset || l.from.offset !== l.offset ? "changed" : "kept";
    const details = Object.entries(fields).map(([k, v]) => `${k}=${String(v).replace(/\s+/g, "_")}`);
    return `${l.onset.toFixed(6)}\t${l.offset.toFixed(6)}\t${[l.text || "untyped", ...details].join(" ")}`;
  });
  return rows.join("\n") + (rows.length ? "\n" : "");
}

/** Reads a saved review, or starts an empty one when the text is missing or not a review. */
export function parseReview(text: string | null, session: string): Review {
  if (!text) return emptyReview(session);
  try {
    const r = JSON.parse(text) as Partial<Review>;
    if (typeof r !== "object" || !r || !Array.isArray(r.notes) || typeof r.tracks !== "object") return emptyReview(session);
    return { format: r.format ?? REVIEW_FORMAT, session: r.session ?? session, notes: r.notes, tracks: r.tracks ?? {}, nextNote: r.nextNote ?? r.notes.length + 1 };
  } catch {
    return emptyReview(session);
  }
}

/** A file-name-safe version of a label set's name. */
export function safeName(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "labels";
}

/** Undo and redo: the reviews before and after the current one. */
export interface History<T> {
  past: T[];
  present: T;
  future: T[];
}

const DEPTH = 200;

export function record<T>(h: History<T>, next: T): History<T> {
  if (next === h.present) return h;
  return { past: [...h.past, h.present].slice(-DEPTH), present: next, future: [] };
}

export function undo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}

/** Call types and their keys. P and T are the perceived call annotator's; the rest follow the names. */
export const TYPE_KEYS: { key: string; type: string }[] = [
  { key: "p", type: "phee" },
  { key: "t", type: "trill" },
  { key: "h", type: "trillphee" },
  { key: "w", type: "twitter" },
  { key: "k", type: "tsik" },
  { key: "s", type: "sd" },
  { key: "c", type: "cry" },
  { key: "o", type: "other" },
  { key: "u", type: "unknown" },
  { key: "x", type: "rejected" }
];
